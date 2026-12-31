// Loads the viewer in headless Chrome, prints console errors, and saves screenshots of each preset view.
// Usage: node scripts/screenshot.mjs [view ...]   (server must be running on :8080)
import puppeteer from "puppeteer-core";
import path from "node:path";
import { ROOT } from "./config.mjs";

const views = process.argv.slice(2).length ? process.argv.slice(2) : ["island", "overview", "top"];
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: "new",
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 850 });
page.on("console", (m) => { if (["error", "warning"].includes(m.type())) console.log(`[${m.type()}] ${m.text()}`); });
page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
await page.goto("http://localhost:8080/", { waitUntil: "networkidle0", timeout: 180000 });
await page.waitForFunction(() => document.getElementById("loading").style.display === "none", { timeout: 180000 });

for (const v of views) {
  if (v === "close") {
    // Low, close view of houses near the island centre.
    await page.evaluate(() => {
      // Aim at the house nearest the island centre that has a pitched roof.
      const { camera, controls, islandCentre, buildingData, toX, toZ } = window.viewer;
      let best = null, bd = Infinity;
      for (const b of buildingData) {
        if (b.type === "flat") continue;
        const [u, v] = b.center ?? b.ring[0];
        const d = Math.hypot(toX(u) - islandCentre.x, toZ(v) - islandCentre.z);
        if (d < bd) { bd = d; best = { x: toX(u), y: b.ground, z: toZ(v) }; }
      }
      controls.target.set(best.x, best.y, best.z);
      camera.position.set(best.x + 70, best.y + 55, best.z + 90);
      controls.update();
    });
  } else if (v.startsWith("pid:")) {
    // Search for a parcel by PID, e.g. pid:00198796
    await page.click("#pid-search", { clickCount: 3 });
    await page.type("#pid-search", v.slice(4));
    await page.click("#pid-go");
  } else {
    await page.click(`[data-view="${v}"]`);
  }
  // Let LOD and photos load; SwiftShader renders slowly.
  await new Promise((r) => setTimeout(r, 15000));
  const file = path.join(ROOT, "cache", `shot-${v.replace(/[^\w-]/g, "_")}.png`);
  await page.screenshot({ path: file });
  console.log(`saved ${file}`);
}
// Hover readout check at the screen centre.
await page.mouse.move(700, 425);
await new Promise((r) => setTimeout(r, 300));
await page.mouse.move(702, 427);
await new Promise((r) => setTimeout(r, 1500));
console.log("hover:", await page.$eval("#hover", (e) => e.innerText.replace(/\n/g, " | ")));
await browser.close();
