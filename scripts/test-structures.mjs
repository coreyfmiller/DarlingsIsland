// Checks structure placement in headless Chrome (server must be running on :8080): wheel rotation
// while placing and on a selected building, Ctrl+wheel zoom, angle slider / number box / Q and E,
// size, roof styles, windows and doors, chimney, names, the site check (overlap, slope, setback),
// drag-to-move, the buildings list, solar, duplicate and undo. Saves cache/structures*.png.
import puppeteer from "puppeteer-core";
import path from "node:path";
import { ROOT } from "./config.mjs";
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: "new",
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900 });
const errors = [];
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("404")) errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(e.message));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const val = (sel) => page.$eval(sel, (e) => e.value);
const text = (sel) => page.$eval(sel, (e) => e.innerText.replace(/\n/g, " | "));
const items = () => page.evaluate(() => JSON.parse(localStorage.getItem("darlings-plan-v1") ?? '{"items":[]}').items);
const shot = (name) => page.screenshot({ path: path.join(ROOT, "cache", `${name}.png`) });
const ready = () => page.waitForFunction(() => document.getElementById("loading").style.display === "none", { timeout: 180000 });
const camDist = () => page.evaluate(() => window.viewer.camera.position.distanceTo(window.viewer.controls.target));
async function setNum(sel, v) {
  await page.$eval(sel, (e, v) => { e.focus(); e.value = v; e.dispatchEvent(new Event("input")); e.dispatchEvent(new Event("change")); e.blur(); }, String(v));
  await wait(800);
}
async function wheel(x, y, dy, opts = {}) {
  await page.mouse.move(x, y);
  if (opts.shift) await page.keyboard.down("Shift");
  if (opts.ctrl) await page.keyboard.down("Control");
  await page.mouse.wheel({ deltaY: dy });
  if (opts.shift) await page.keyboard.up("Shift");
  if (opts.ctrl) await page.keyboard.up("Control");
  await wait(900);
}
// Screen position of a map point (u, v).
const screenOf = (u, v) => page.evaluate((u, v) => {
  const { camera, THREE } = window.viewer;
  const W = 6500, H = 7000;
  const p = new THREE.Vector3(u - W / 2, window.viewer.controls.target.y, v - H / 2).project(camera);
  return [Math.round((p.x + 1) / 2 * innerWidth), Math.round((1 - p.y) / 2 * innerHeight)];
}, u, v);

await page.goto("http://localhost:8080/", { waitUntil: "networkidle0", timeout: 180000 });
await ready();
await page.evaluate(() => localStorage.removeItem("darlings-plan-v1"));
await page.reload({ waitUntil: "networkidle0", timeout: 180000 });
await ready();
await page.type("#pid-search", "00198796");
await page.click("#pid-go");
await wait(8000);
await page.click("#edit-lot");
await wait(500);
await page.click('[data-tool="structure"]');
await wait(300);
await page.select("#pl-structure", "manor");
await wait(300);
console.log("manor defaults:", await val("#pl-len"), "x", await val("#pl-wid"), "walls", await val("#pl-eave"),
  "roof", await val("#pl-roof"), "openings", await val("#pl-openings"), "chimney", await page.$eval("#pl-chimney", (e) => e.checked));

// Wheel rotation of the building being placed; the map must not zoom.
const d0 = await camDist();
await wheel(700, 420, 100);
await wheel(700, 420, 100);
console.log("wheel x2 while placing:", await val("#pl-angle-num"), "deg; zoom unchanged:", Math.abs((await camDist()) - d0) < 0.5);
await wheel(700, 420, -100, { shift: true });
console.log("Shift+wheel back 1 deg:", await val("#pl-angle-num"));
await wheel(700, 420, 100, { ctrl: true });
await wait(1500);
console.log("Ctrl+wheel zooms instead:", Math.abs((await camDist()) - d0) > 0.5, "angle still", await val("#pl-angle-num"));
await page.evaluate((d) => { const { camera, controls } = window.viewer; const dir = camera.position.clone().sub(controls.target).setLength(d); camera.position.copy(controls.target).add(dir); controls.update(); }, d0);
await wait(1500);

// Slider and Q / E still work.
const box = await (await page.$("#pl-angle")).boundingBox();
await page.mouse.move(box.x + 4, box.y + box.height / 2);
await page.mouse.down();
await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2, { steps: 6 });
await page.mouse.up();
const afterDrag = +(await val("#pl-angle"));
await page.keyboard.press("e"); await page.keyboard.press("e"); await wait(300);
console.log("slider then E E:", afterDrag, "->", await val("#pl-angle"));

// Name, size, rooftop solar; site check text for the ghost.
await page.type("#pl-label", "Main house");
await page.$eval("#pl-label", (e) => { e.onchange(); e.blur(); });
await setNum("#pl-len", 30);
await setNum("#pl-wid", 17);
await page.$eval("#pl-solar-roof", (e) => { e.checked = true; e.onchange(); });
await page.$eval("#pl-angle-num", (e) => { e.focus(); e.value = "35"; e.dispatchEvent(new Event("input")); e.blur(); });
await page.mouse.move(700, 420); await wait(2000);
console.log("site check while placing:", await text("#pl-check"));
await page.mouse.click(700, 420); await wait(1500);
let list = await items();
console.log("placed:", JSON.stringify((({ type, angle, len, wid, style, label, openings, chimney }) => ({ type, angle, len, wid, style, label, openings, chimney }))(list[0])));
console.log("name box cleared after placing:", (await val("#pl-label")) === "");

// A barn with a gambrel roof right on top of the house: must be flagged.
await page.select("#pl-structure", "barn");
await wait(300);
console.log("barn roof default:", await val("#pl-roof"), "openings", await val("#pl-openings"));
await page.mouse.move(705, 425); await wait(2000);
console.log("overlap flagged:", (await text("#pl-check")).includes("Overlaps"), "|", await text("#pl-check"));
// Place it clear of the house instead.
const m = list[0];
const barnXY = await screenOf(m.u + 45, m.v + 10);
await page.mouse.move(...barnXY); await wait(2000);
await page.mouse.click(...barnXY); await wait(1500);
// Other roof styles for coverage.
await page.select("#pl-structure", "goatShelter"); await wait(300);
console.log("goat shelter roof default:", await val("#pl-roof"));
const goatXY = await screenOf(m.u - 35, m.v + 25);
await page.mouse.move(...goatXY); await wait(1500);
await page.mouse.click(...goatXY); await wait(1500);
await page.select("#pl-structure", "silo"); await wait(300);
console.log("silo hides roof / openings:", await page.$eval("#pl-roof-wrap", (e) => e.hidden), await page.$eval("#pl-openings-wrap", (e) => e.hidden));
const siloXY = await screenOf(m.u + 45, m.v + 35);
await page.mouse.move(...siloXY); await wait(1500);
await page.mouse.click(...siloXY); await wait(1500);
await page.select("#pl-structure", "solarArray"); await wait(300);
await page.$eval("#pl-angle-num", (e) => { e.focus(); e.value = "0"; e.dispatchEvent(new Event("input")); e.blur(); });
const solXY = await screenOf(m.u - 10, m.v + 70);
await page.mouse.move(...solXY); await wait(1500);
await page.mouse.click(...solXY); await wait(1500);
list = await items();
console.log("placed types:", list.map((i) => i.type).join(", "));
console.log("buildings list:", await text("#pl-struct-list"));

// Select mode: click the house, wheel over it rotates it, drag moves it.
await page.click('[data-tool="select"]'); await wait(300);
const houseXY = await screenOf(m.u, m.v);
await page.mouse.click(...houseXY); await wait(1500);
console.log("selected:", await text("#pl-sel-text"));
console.log("selected site check:", await text("#pl-check"));
const z0 = await camDist();
await wheel(...houseXY, 100);
await wheel(...houseXY, 100);
await wait(1000);
list = await items();
console.log("wheel over selected house: angle", m.angle, "->", list[0].angle, "; zoom unchanged:", Math.abs((await camDist()) - z0) < 0.5);
await wheel(200 + 300, 850, 100); // wheel away from it zooms the map
await wait(1500);
console.log("wheel elsewhere zooms:", Math.abs((await camDist()) - z0) > 0.5);
await page.evaluate((d) => { const { camera, controls } = window.viewer; const dir = camera.position.clone().sub(controls.target).setLength(d); camera.position.copy(controls.target).add(dir); controls.update(); }, z0);
await wait(1500);
const camBefore = await page.evaluate(() => window.viewer.camera.position.toArray());
const hx = await screenOf(m.u, m.v);
await page.mouse.move(...hx); await wait(300);
await page.mouse.down();
for (let k = 1; k <= 5; k++) { await page.mouse.move(hx[0] - 12 * k, hx[1] + 6 * k); await wait(700); }
await page.mouse.up(); await wait(2000);
list = await items();
const camAfter = await page.evaluate(() => window.viewer.camera.position.toArray());
console.log(`drag moved the house ${Math.hypot(list[0].u - m.u, list[0].v - m.v).toFixed(1)} m; map stayed still:`, camBefore.every((v, i) => Math.abs(v - camAfter[i]) < 0.01));
await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control"); await wait(1500);
list = await items();
console.log("undo puts it back:", Math.hypot(list[0].u - m.u, list[0].v - m.v).toFixed(1), "m off");
await page.mouse.click(...(await screenOf(m.u, m.v))); await wait(1500); // undo clears the selection
await page.click("#pl-match"); await wait(1200);
console.log("match nearest building, angle:", (await items())[0].angle);

// Buildings list: click the silo.
await page.evaluate(() => [...document.querySelectorAll("#pl-struct-list button")].find((b) => b.innerText.startsWith("Grain silo")).click());
await wait(1500);
console.log("list click selects:", await text("#pl-sel-text"));
await page.click("#pl-duplicate"); await wait(1500);
console.log("duplicate: items", (await items()).length);
await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control"); await wait(1500);
console.log("undo: items", (await items()).length);
console.log("plan stats:", await text("#pl-plan-stats"));
await shot("structures");

// Close-ups.
async function look(u, v, dx, dy, dz, name) {
  await page.evaluate((u, v, dx, dy, dz) => {
    const { camera, controls } = window.viewer;
    const W = 6500, H = 7000;
    controls.target.set(u - W / 2, controls.target.y, v - H / 2);
    camera.position.set(u - W / 2 + dx, controls.target.y + dy, v - H / 2 + dz);
    controls.update();
  }, u, v, dx, dy, dz);
  await wait(5000);
  await shot(name);
}
await page.click("#pl-done"); await wait(500);
await look(m.u + 15, m.v + 15, 30, 40, 95, "structures-close");
await look(m.u + 15, m.v + 15, -70, 35, -60, "structures-back");
console.log("errors:", errors.length ? errors : "none");
await browser.close();
