// Downloads the CC0 ground and road textures (ambientCG, https://ambientcg.com, CC0 1.0) used for
// close-up detail, and the three.js water normal map (MIT). Keeps only the colour and normal maps at
// 1K. Output: public/textures/<name>_color.jpg, <name>_normal.jpg, waternormals.jpg.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { ROOT } from "./config.mjs";

export const TEXTURES = {
  grass:   "Grass004",
  meadow:  "Ground037",
  forest:  "Ground078",
  dirt:    "Ground054",
  gravel:  "Gravel022",
  rock:    "Rock030",
  asphalt: "Asphalt031",
};
const out = path.join(ROOT, "public", "textures");
const tmp = path.join(ROOT, "cache", "textures");
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(tmp, { recursive: true });

for (const [name, id] of Object.entries(TEXTURES)) {
  if (fs.existsSync(path.join(out, `${name}_color.jpg`))) continue;
  const zip = path.join(tmp, `${id}.zip`);
  if (!fs.existsSync(zip)) {
    const res = await fetch(`https://ambientcg.com/get?file=${id}_1K-JPG.zip`);
    if (!res.ok) throw new Error(`${id}: HTTP ${res.status}`);
    fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  }
  const dir = path.join(tmp, id);
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("tar", ["-xf", zip, "-C", dir]);
  const files = fs.readdirSync(dir);
  const pick = (suffix) => files.find((f) => f.endsWith(`_${suffix}.jpg`));
  fs.copyFileSync(path.join(dir, pick("Color")), path.join(out, `${name}_color.jpg`));
  fs.copyFileSync(path.join(dir, pick("NormalGL")), path.join(out, `${name}_normal.jpg`));
  console.log(`${name}: ${id}`);
}
const wn = path.join(out, "waternormals.jpg");
if (!fs.existsSync(wn)) {
  const res = await fetch("https://raw.githubusercontent.com/mrdoob/three.js/r170/examples/textures/waternormals.jpg");
  if (!res.ok) throw new Error(`waternormals: HTTP ${res.status}`);
  fs.writeFileSync(wn, Buffer.from(await res.arrayBuffer()));
  console.log("waternormals.jpg (three.js examples, MIT)");
}
