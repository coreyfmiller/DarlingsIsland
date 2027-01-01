// Renders the pickup from fixed views with public/truck-preview.html.
// Usage: node scripts/truck-shots.mjs <label> [view ...]  -> cache/truck-<label>-<view>.png
import puppeteer from "puppeteer-core";
import path from "node:path";
import { ROOT } from "./config.mjs";
const label = process.argv[2] ?? "now";
const model = process.env.MODEL ?? "truck"; // MODEL=boat for the boat
const views = process.argv.length > 3 ? process.argv.slice(3) : ["side", "front34", "rear34", "front"];
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: "new",
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-watchdog"],
  protocolTimeout: 300000,
});
const errors = [];
for (const v of views) {
  const page = await browser.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.setViewport({ width: 1000, height: 560 });
  await page.goto(`http://localhost:8080/truck-preview.html?view=${v}&model=${model}`, { waitUntil: "networkidle0", timeout: 120000 });
  await page.waitForFunction(() => window.ready === true, { timeout: 120000 });
  await page.screenshot({ path: path.join(ROOT, "cache", `${model}-${label}-${v}.png`) });
  console.log("saved", v);
  await page.close();
}
console.log("errors:", errors.length ? errors : "none");
await browser.close();
