// Darlings Island 3D viewer.
// World axes: x = east, y = up (metres above sea level), z = south. The data files use u (east) and
// v (south) measured from the extent's north-west corner; world x = u - W/2, z = v - H/2.
import * as THREE from "three";
import { MapControls } from "three/addons/controls/MapControls.js";
import { initPlanner, AREA_TYPES } from "./planner.js";
import { initMeasure } from "./measure.js";
import { initDrive, VEHICLES } from "./drive.js";
import { QUALITY, pickQuality, loadDetailTextures, loadGroundInfo, makeTerrainPatcher, makeSky, horizonColour, makeWater } from "./gfx.js";
import { makeRoads } from "./roads.js";
import { makeGrass, groundClasses } from "./grass.js";
import { coniferGeometry, hardwoodGeometry, treeMaterial } from "./trees.js";
import { initBuildingInfo } from "./buildinginfo.js";
import { solarPosition, sunTimes, dayLabel, fmtHours } from "./sun.js";
import { initSightlines } from "./sightlines.js";
import { SUSTAINABLE_CORDS_PER_ACRE } from "./wood.js";

const QUALITY_KEY = pickQuality();
const Q = QUALITY[QUALITY_KEY];

const $ = (id) => document.getElementById(id);
const setStep = (text) => ($("loading-step").textContent = text);

// ------------------------------------------------------------------------------------------------
// Data

setStep("Reading map data");
const meta = await (await fetch("data/meta.json")).json();
const W = meta.extent.width, H = meta.extent.height;
const { cols: TC, rows: TR, step: TSTEP } = meta.terrain;
const CELLS = meta.chunk / TSTEP; // terrain cells per chunk side

setStep("Loading terrain");
const terrainCm = new Uint16Array(await (await fetch("data/terrain.bin")).arrayBuffer());
const gridH = (i, j) => terrainCm[Math.min(TR - 1, Math.max(0, j)) * TC + Math.min(TC - 1, Math.max(0, i))] / 100;

function heightAt(u, v) {
  const x = Math.min(Math.max(u / TSTEP, 0), TC - 1.001), y = Math.min(Math.max(v / TSTEP, 0), TR - 1.001);
  const i = Math.floor(x), j = Math.floor(y), tx = x - i, ty = y - j;
  return (gridH(i, j) * (1 - tx) + gridH(i + 1, j) * tx) * (1 - ty) + (gridH(i, j + 1) * (1 - tx) + gridH(i + 1, j + 1) * tx) * ty;
}
// Height of a coarser terrain level's mesh (level 1 or 2 of LODS below), matching its triangles,
// so road ribbons can sit exactly on the far terrain.
const LOD_STRIDES = [1, 5, 25];
function coarseHeightAt(u, v, level) {
  const st = LOD_STRIDES[level], n = (TC - 1) / st;
  const x = Math.min(Math.max(u / (TSTEP * st), 0), n - 0.001), y = Math.min(Math.max(v / (TSTEP * st), 0), (TR - 1) / st - 0.001);
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const g = (a, b) => gridH(a * st, b * st);
  // Each cell is split along the diagonal from (i+1, j) to (i, j+1), as in buildChunkGeometry.
  if (fx + fy <= 1) { const A = g(i, j); return A + fx * (g(i + 1, j) - A) + fy * (g(i, j + 1) - A); }
  const E = g(i + 1, j + 1);
  return E + (1 - fx) * (g(i, j + 1) - E) + (1 - fy) * (g(i + 1, j) - E);
}
const toX = (u) => u - W / 2;
const toZ = (v) => v - H / 2;

// Projection for the hover readout and for locating the island centre.
proj4.defs("EPSG:2953", "+proj=sterea +lat_0=46.5 +lon_0=-66.5 +k=0.999912 +x_0=2500000 +y_0=7500000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs");
const nb = proj4("EPSG:4326", "EPSG:2953");
const worldFromLonLat = (lon, lat) => {
  const [x, y] = nb.forward([lon, lat]);
  return new THREE.Vector3(toX(x - meta.extent.minX), 0, toZ(meta.extent.maxY - y));
};
const lonLatFromWorld = (x, z) => nb.inverse([x + W / 2 + meta.extent.minX, meta.extent.maxY - (z + H / 2)]);

// ------------------------------------------------------------------------------------------------
// Renderer, scene, camera

const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, Q.pixelRatio));
// Filmic tone mapping: bright skies and sunlit roofs roll off softly instead of clipping.
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.8;
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const HORIZON = new THREE.Color(0xc6d6e4);
// Distance haze; its colour follows the sky at the horizon (setTimeOfDay).
scene.fog = new THREE.FogExp2(HORIZON.clone(), 0.000105);

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 1, 200000);
const controls = new MapControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = 1.45;
controls.minDistance = 15;
controls.maxDistance = 14000;
controls.zoomToCursor = true;
controls.listenToKeyEvents(window);

// Physical sky; rendered into an environment map it also provides the soft sky light.
const skySys = makeSky({ renderer, scene });

// Lighting: sun with shadows, the sky's environment light, and a weak ground bounce.
const hemi = new THREE.HemisphereLight(0xdbe8f5, 0x4a4a38, 0.35);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff3e0, 3.2);
sun.castShadow = true;
sun.shadow.mapSize.set(Q.shadowMap, Q.shadowMap);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.6;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 6000;
scene.add(sun, sun.target);
const sunDir = new THREE.Vector3();

// Sun position at the island's latitude for the chosen date (day of the year) and local solar time.
let sunDay = 196; // July 15
let sunHours = 15;
function setTimeOfDay(hours) {
  sunHours = hours;
  const { el, az } = solarPosition(meta.center.lat, sunDay, hours);
  const e = Math.max(el, 0.03);
  sunDir.set(Math.sin(az) * Math.cos(e), Math.sin(e), -Math.cos(az) * Math.cos(e)).normalize();
  // Warmer, dimmer light near sunrise and sunset.
  const k = THREE.MathUtils.clamp(el / 0.5, 0, 1);
  sun.intensity = 0.4 + 2.6 * k;
  sun.color.setRGB(1, 0.72 + 0.24 * k, 0.5 + 0.4 * k);
  hemi.intensity = 0.15 + 0.25 * k;
  scene.environmentIntensity = 0.35 + 0.65 * k;
  skySys.update(sunDir);
  horizonColour(el, scene.fog.color);
  if (typeof water !== "undefined" && water.material.uniforms?.sunDirection) {
    water.material.uniforms.sunDirection.value.copy(sunDir);
    water.material.uniforms.sunColor.value.copy(sun.color).multiplyScalar(0.6 + 0.4 * k);
  }
  $("time-label").textContent = fmtHours(hours) + (el < 0 ? " (sun down)" : "");
  $("time-peek").textContent = `${fmtHours(hours)} \u00b7 ${dayLabel(sunDay)}`;
}
function setSunDay(day) {
  sunDay = day;
  const t = sunTimes(meta.center.lat, day);
  $("date-label").textContent = `${dayLabel(day)} · sun ${fmtHours(t.rise)} to ${fmtHours(t.set)}`;
  setTimeOfDay(sunHours);
}

// ------------------------------------------------------------------------------------------------
// Terrain chunks with three levels of detail. Near chunks use the full-resolution aerial photo;
// the rest share one overview photo so GPU memory stays small.

const LODS = [
  { stride: 1, maxDist: 1100 },   // 2 m vertices, full photo
  { stride: 5, maxDist: 3200 },   // 10 m vertices, overview photo
  { stride: 25, maxDist: Infinity }, // 50 m vertices
];
const SKIRT = 8;

const texLoader = new THREE.TextureLoader();
const maxAniso = renderer.capabilities.getMaxAnisotropy();
function prepTexture(t) {
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(maxAniso, Q.aniso);
  return t;
}
setStep("Loading ground textures");
const groundTex = await loadGroundInfo();
const detailTex = Q.detail ? await loadDetailTextures() : null;
setStep("Loading aerial photos");
const overviewTex = prepTexture(await texLoader.loadAsync("data/overview.jpg"));
// Plan overlay: a 2 m grid the planner's brush paints into. Each cell holds an area type index
// (0 = nothing); the terrain shader tints painted cells with that type's colour.
const OVERLAY_CELL = 2;
const overlayCols = Math.ceil(W / OVERLAY_CELL), overlayRows = Math.ceil(H / OVERLAY_CELL);
const overlayData = new Uint8Array(overlayCols * overlayRows);
const overlayTex = new THREE.DataTexture(overlayData, overlayCols, overlayRows, THREE.RedFormat, THREE.UnsignedByteType);
overlayTex.magFilter = overlayTex.minFilter = THREE.NearestFilter;
overlayTex.unpackAlignment = 1; // rows are not a multiple of 4 bytes
overlayTex.needsUpdate = true;
const areaKeys = Object.keys(AREA_TYPES);
const overlayUniforms = {
  planMask: { value: overlayTex },
  planSize: { value: new THREE.Vector2(W, H) },
  planColors: { value: [new THREE.Color(0, 0, 0), ...areaKeys.map((k) => new THREE.Color(AREA_TYPES[k].color))] },
  planOpacity: { value: [0, ...areaKeys.map((k) => Math.min(0.85, AREA_TYPES[k].opacity + 0.1))] },
};
const OVERLAY_N = areaKeys.length + 1;
// Terrain shader (photo, detail textures, ambient occlusion, plan paint): see gfx.js.
const patchTerrain = makeTerrainPatcher({
  planUniforms: overlayUniforms, planKeys: areaKeys, groundTex, detail: detailTex,
  size: new THREE.Vector2(W, H), waterLevel: meta.waterLevel, quality: Q,
});
const terrainMaterial = (map) => patchTerrain(new THREE.MeshStandardMaterial({ map, roughness: 0.95, metalness: 0, side: THREE.DoubleSide }));

const overviewMat = terrainMaterial(overviewTex);

function buildChunkGeometry(c, r, stride, chunkUV) {
  const n = CELLS / stride + 1;
  const count = n * n + 4 * n;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Float32Array(count * 2);
  const idx = [];
  const put = (k, i, j, drop) => {
    const gi = c * CELLS + i * stride, gj = r * CELLS + j * stride;
    const u = gi * TSTEP, v = gj * TSTEP;
    pos[k * 3] = toX(u); pos[k * 3 + 1] = gridH(gi, gj) - drop; pos[k * 3 + 2] = toZ(v);
    // Normal from central differences on the full grid so neighbouring chunks shade seamlessly.
    const dx = (gridH(gi + stride, gj) - gridH(gi - stride, gj)) / (2 * stride * TSTEP);
    const dz = (gridH(gi, gj + stride) - gridH(gi, gj - stride)) / (2 * stride * TSTEP);
    const len = Math.hypot(dx, 1, dz);
    nor[k * 3] = -dx / len; nor[k * 3 + 1] = 1 / len; nor[k * 3 + 2] = -dz / len;
    if (chunkUV) { uv[k * 2] = i / (n - 1); uv[k * 2 + 1] = 1 - j / (n - 1); }
    else { uv[k * 2] = u / W; uv[k * 2 + 1] = 1 - v / H; }
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) put(j * n + i, i, j, 0);
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, d = a + n, e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  const surfaceCount = idx.length;
  // Skirts hang below each edge to hide cracks where neighbours use a different level of detail.
  const edges = [
    (t) => [t, 0], (t) => [t, n - 1], (t) => [0, t], (t) => [n - 1, t],
  ];
  let k = n * n;
  for (const edge of edges) {
    const start = k;
    for (let t = 0; t < n; t++) { const [i, j] = edge(t); put(k++, i, j, SKIRT); }
    for (let t = 0; t < n - 1; t++) {
      const [i0, j0] = edge(t), [i1, j1] = edge(t + 1);
      const a = j0 * n + i0, b = j1 * n + i1, a2 = start + t, b2 = start + t + 1;
      idx.push(a, b, b2, a, b2, a2);
    }
  }
  // Surface and skirts share vertex buffers but are separate geometries, because skirts sit under the
  // terrain and would render as dark lines if they received shadows.
  const attrs = {
    position: new THREE.BufferAttribute(pos, 3),
    normal: new THREE.BufferAttribute(nor, 3),
    uv: new THREE.BufferAttribute(uv, 2),
  };
  const all = new Uint32Array(idx);
  const make = (indices) => {
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(attrs)) g.setAttribute(name, a);
    g.setIndex(new THREE.BufferAttribute(indices, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  };
  return { surface: make(all.subarray(0, surfaceCount)), skirt: make(all.subarray(surfaceCount)) };
}

// Terrain mesh for one chunk level: the surface receives (and optionally casts) shadows; its skirt
// child does neither.
function makeChunkMesh(c, r, stride, chunkUV, material, castShadow) {
  const { surface, skirt } = buildChunkGeometry(c, r, stride, chunkUV);
  const mesh = new THREE.Mesh(surface, material);
  mesh.receiveShadow = true;
  mesh.castShadow = castShadow;
  const s = new THREE.Mesh(skirt, material);
  s.raycast = () => {};
  mesh.add(s);
  return mesh;
}
function disposeMesh(mesh) {
  mesh.traverse((m) => m.geometry && m.geometry.dispose());
}

const terrainGroup = new THREE.Group();
scene.add(terrainGroup);
const chunks = [];
for (let r = 0; r < meta.chunkRows; r++) {
  for (let c = 0; c < meta.chunkCols; c++) {
    const ch = {
      c, r, meshes: [null, null, null], loading: false, current: -1,
      box: new THREE.Box3(
        new THREE.Vector3(toX(c * meta.chunk), -10, toZ(r * meta.chunk)),
        new THREE.Vector3(toX((c + 1) * meta.chunk), 0, toZ((r + 1) * meta.chunk))
      ),
    };
    // Coarsest level is built up front so the whole map is always visible.
    const far = makeChunkMesh(c, r, LODS[2].stride, false, overviewMat, false);
    ch.meshes[2] = far;
    ch.box.max.y = far.geometry.boundingBox.max.y + 10;
    terrainGroup.add(far);
    chunks.push(ch);
  }
}

function ensureLevel(ch, level) {
  if (ch.meshes[level]) return true;
  if (level === 1) {
    const m = makeChunkMesh(ch.c, ch.r, LODS[1].stride, false, overviewMat, true);
    m.visible = false;
    ch.meshes[1] = m; terrainGroup.add(m);
    return true;
  }
  // Level 0 needs its photo first. Keep showing the coarser level until it arrives.
  if (!ch.loading) loadNearPhoto(ch);
  return false;
}

// Photo for a near chunk: the 2048 px one (about 0.24 m per pixel) when the chunk is within the
// quality setting's HD distance, otherwise the 1024 px one. Also swaps an existing chunk's photo.
function loadNearPhoto(ch) {
  const hd = !!ch.wantHD;
  ch.loading = true;
  texLoader.load(`data/${hd ? "imagery-hd" : "imagery"}/${ch.c}_${ch.r}.jpg`, (tex) => {
    ch.loading = false;
    if (ch.wantNear === false) { tex.dispose(); return; }
    prepTexture(tex);
    if (ch.meshes[0]) {
      const mat = ch.meshes[0].material;
      mat.map.dispose();
      mat.map = tex;
      mat.needsUpdate = true;
    } else {
      const m = makeChunkMesh(ch.c, ch.r, 1, true, terrainMaterial(tex), true);
      m.visible = false;
      ch.meshes[0] = m; terrainGroup.add(m);
      ch.current = -1; // force a visibility refresh
    }
    ch.hd = hd;
  }, undefined, () => {
    ch.loading = false;
    if (hd) { ch.hdMissing = true; ch.wantHD = false; } // no HD photo for this chunk: use the normal one
  });
}

function disposeNear(ch) {
  const m = ch.meshes[0];
  if (!m) return;
  terrainGroup.remove(m);
  disposeMesh(m); m.material.map.dispose(); m.material.dispose();
  ch.meshes[0] = null;
  ch.hd = undefined;
}

let roadSys = null; // road surfaces (roads.js), one version per terrain level
function updateTerrainLOD() {
  for (const ch of chunks) {
    const d = ch.box.distanceToPoint(camera.position);
    let want = LODS.findIndex((l) => d < l.maxDist);
    ch.wantNear = want === 0;
    ch.wantHD = !ch.hdMissing && d < Q.hdDist;
    if (ch.meshes[0] && !ch.loading && ch.hd !== ch.wantHD) loadNearPhoto(ch);
    let show = want;
    while (show < 2 && !ensureLevel(ch, show)) show++;
    roadSys?.setChunkVisible(ch.c, ch.r, show);
    if (show !== ch.current) {
      ch.meshes.forEach((m, i) => m && (m.visible = i === show));
      ch.current = show;
    }
    if (d > LODS[0].maxDist * 1.6) disposeNear(ch);
  }
}

// Diorama base: earth-coloured walls around the edge of the map, and the river surface.
function buildBase() {
  const BASE = -40, s = 5;
  const pos = [];
  const wall = (pts) => {
    for (let t = 0; t < pts.length - 1; t++) {
      const [u0, v0] = pts[t], [u1, v1] = pts[t + 1];
      const h0 = Math.max(heightAt(u0, v0), meta.waterLevel), h1 = Math.max(heightAt(u1, v1), meta.waterLevel);
      const a = [toX(u0), h0, toZ(v0)], b = [toX(u1), h1, toZ(v1)], a2 = [toX(u0), BASE, toZ(v0)], b2 = [toX(u1), BASE, toZ(v1)];
      pos.push(...a, ...a2, ...b, ...b, ...a2, ...b2);
    }
  };
  const north = [], south = [], west = [], east = [];
  for (let u = 0; u <= W; u += s) { north.push([u, 0]); south.push([u, H]); }
  for (let v = 0; v <= H; v += s) { west.push([0, v]); east.push([W, v]); }
  [north, south, west, east].forEach(wall);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  scene.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0x6b5a45, side: THREE.DoubleSide })));
}
buildBase();

setStep("Filling the river");
const water = await makeWater({ W, H, waterLevel: meta.waterLevel, groundTex, sunDir, quality: Q, fog: true });
water.renderOrder = 2; // after the boat's water cover (boat.js)
scene.add(water);

// ------------------------------------------------------------------------------------------------
// Buildings: one merged mesh with per-vertex colours.

setStep("Building houses");
const buildingData = await (await fetch("data/buildings.json")).json();
// Road centrelines for drive mode (optional: older data folders don't have them).
const roadData = await fetch("data/roads.json").then((r) => (r.ok ? r.json() : [])).catch(() => []);
// Driveways and lanes mapped in OpenStreetMap: drawn as narrow gravel roads, kept clear of grass
// and trees, and drivable like roads.
for (const d of await fetch("data/driveways.json").then((r) => (r.ok ? r.json() : [])).catch(() => [])) {
  roadData.push({ name: d.kind, speed: null, lanes: 1, paved: d.paved, driveway: true, bridge: d.bridge, pts: d.pts });
}
setStep("Paving roads");
// The old covered bridge (fitted to the LiDAR by scripts/roads.mjs; optional).
const bridgeData = await fetch("data/bridges.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
roadSys = await makeRoads({
  roads: roadData, heightAt, coarseHeightAt, toX, toZ, chunkSize: meta.chunk, W, H, waterLevel: meta.waterLevel,
  covered: bridgeData.covered ?? [], maxAniso: Math.min(maxAniso, Q.aniso),
});
scene.add(roadSys.group);

function distToRing(u, v, ring) {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j], [bx, by] = ring[i];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(u - ax - t * dx, v - ay - t * dy));
  }
  return best;
}

// Splits a 2D triangle on its longest edge until every edge is at most maxEdge. Splitting always at
// edge midpoints keeps neighbouring triangles' shared edges identical, so the roof has no cracks.
function subdivide(a, b, c, maxEdge, emit) {
  const d2 = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
  const ab = d2(a, b), bc = d2(b, c), ca = d2(c, a);
  const m = Math.max(ab, bc, ca);
  if (m <= maxEdge * maxEdge) { emit(a, b, c); return; }
  const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  if (m === ab) { const x = mid(a, b); subdivide(a, x, c, maxEdge, emit); subdivide(x, b, c, maxEdge, emit); }
  else if (m === bc) { const x = mid(b, c); subdivide(a, b, x, maxEdge, emit); subdivide(a, x, c, maxEdge, emit); }
  else { const x = mid(c, a); subdivide(a, b, x, maxEdge, emit); subdivide(x, b, c, maxEdge, emit); }
}

// Building surfaces: procedural siding on walls, shingle courses on pitched roofs, a grid on solar
// panels, glossy glass. Colours come from the per-vertex colours; patterns are from world position.
function buildingMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.82, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = "attribute vec4 bwin;\nvarying vec4 vWin;\nvarying vec3 vBW;\nvarying vec3 vBN;\n" + shader.vertexShader.replace("#include <begin_vertex>",
      "#include <begin_vertex>\nvWin = bwin;\nvBW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvBN = normalize(mat3(modelMatrix) * objectNormal);");
    shader.fragmentShader = `varying vec4 vWin;\nvarying vec3 vBW;\nvarying vec3 vBN;\nfloat bGlass = 0.0;
      float bHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }\n` + shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
      {
        vec3 n = normalize(vBN) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 c = diffuseColor.rgb;
        float luma = dot(c, vec3(0.299, 0.587, 0.114));
        float dist = length(vBW - cameraPosition);
        float fade = 1.0 - smoothstep(150.0, 600.0, dist);
        bool panel = c.b > c.r + 0.06 && c.b > c.g && luma < 0.12;
        if (luma < 0.035 && !panel) bGlass = 1.0;
        if (fade > 0.0 && bGlass < 0.5) {
          if (abs(n.y) < 0.35) {
            // Wall: horizontal siding boards 0.2 m apart.
            // (Faded out where the boards are too small on screen, to avoid shimmering stripes.)
            float board = fract(vBW.y / 0.2);
            float fine = 1.0 - smoothstep(0.25, 0.6, fwidth(vBW.y / 0.2));
            float groove = smoothstep(0.0, 0.12, board) * (0.94 + 0.06 * board);
            c *= mix(1.0, groove, fade * fine);
            // Windows on existing buildings: one row per 2.8 m storey, about every 3.2 m along the
            // wall, centred on it, with white trim and a mullion.
            float len = vWin.y;
            if (len > 2.5) {
              float nW = max(1.0, floor((len - 0.8) / 3.2));
              float cellW = len / nW;
              float x = (fract(vWin.x / cellW) - 0.5) * cellW;
              float rel = vBW.y - vWin.z - 0.9;
              float storey = floor(rel / 2.8);
              float y = rel - storey * 2.8;
              bool fits = storey >= 0.0 && vWin.z + 0.9 + storey * 2.8 + 1.35 < vWin.w - 0.25 && len > 3.0;
              float hw = min(0.55, cellW * 0.3);
              if (fits && abs(x) < hw + 0.09 && y > -0.09 && y < 1.35 + 0.09) {
                bool glassHere = abs(x) < hw && y > 0.0 && y < 1.35 && abs(x) > 0.03;
                if (glassHere) {
                  float sky = clamp(0.35 + 0.5 * (y / 1.35), 0.0, 1.0);
                  c = mix(vec3(0.05, 0.065, 0.08), vec3(0.16, 0.2, 0.25), sky * 0.6);
                  bGlass = 1.0;
                } else {
                  c = vec3(0.82, 0.82, 0.8);
                }
              }
            }
          } else if (abs(n.y) < 0.985) {
            vec2 dir = normalize(n.xz + 1e-5);
            float along = dot(vBW.xz, vec2(-dir.y, dir.x));
            if (panel) {
              // Solar panels: 1 m x 1.7 m modules with light frames.
              float a = fract(along / 1.0), b = fract(vBW.y / (1.7 * sqrt(1.0 - n.y * n.y) + 0.001));
              float edge = max(1.0 - smoothstep(0.0, 0.03, a) * smoothstep(1.0, 0.97, a), 1.0 - smoothstep(0.0, 0.03, b) * smoothstep(1.0, 0.97, b));
              c = mix(c, vec3(0.55, 0.57, 0.6), edge * 0.8 * fade);
            } else {
              // Shingles: courses 0.14 m high, staggered joints every 0.33 m.
              float row = floor(vBW.y / 0.14);
              float course = fract(vBW.y / 0.14);
              float joint = fract(along / 0.33 + 0.5 * mod(row, 2.0));
              float shade = 0.86 + 0.14 * smoothstep(0.0, 0.5, course);
              shade *= 1.0 - 0.18 * (1.0 - smoothstep(0.0, 0.05, joint));
              shade *= 0.92 + 0.16 * bHash(vec2(row, floor(along / 0.33)));
              c *= mix(1.0, shade, fade * (1.0 - smoothstep(0.3, 0.7, fwidth(vBW.y / 0.14))));
            }
          }
        }
        diffuseColor.rgb = c;
      }`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, 0.08, bGlass);`);
  };
  m.customProgramCacheKey = () => "buildings";
  return m;
}

// Windows drawn on existing buildings. Off for now: every building got house windows, which made
// barns and sheds look like apartment blocks. Planned buildings keep their own windows and doors.
const EXISTING_WINDOWS = false;
function buildBuildings(list) {
  const pos = [], col = [], win = [], owner = [];
  let curOwner = -1; // index in the list of the building being built, per triangle (for clicks)
  const c = new THREE.Color();
  const tri = (a, b, d, colour, w) => {
    pos.push(...a, ...b, ...d);
    owner.push(curOwner);
    for (let i = 0; i < 3; i++) col.push(colour.r, colour.g, colour.b);
    if (w) win.push(...w); else win.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  };
  // Wall of an existing building (from the footprint data): carries the distance along the wall, the
  // wall's length and its bottom and top heights, from which the shader draws windows.
  const wallQuad = (a, b, d, e, colour, bottom, top) => {
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (!EXISTING_WINDOWS) { tri(a, b, d, colour); tri(a, d, e, colour); return; }
    const A = [0, len, bottom, top], B = [len, len, bottom, top];
    tri(a, b, d, colour, [...A, ...B, ...B]);
    tri(a, d, e, colour, [...A, ...B, ...A]);
  };
  const quad = (a, b, d, e, colour) => { tri(a, b, d, colour); tri(a, d, e, colour); };
  const P = (u, v, y) => [toX(u), y, toZ(v)];
  // Roof triangles. With rooftop solar (planned structures), the south-facing parts of a pitched
  // roof, or all of a flat roof, are drawn as panels. South is +z.
  const panel = new THREE.Color(0x1c2b52);
  let solarRoof = false, flatRoof = false;
  const roofTri = (a, b, d, colour) => {
    if (solarRoof) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
      if (flatRoof || nz > 0.25 * Math.hypot(nx, ny, nz)) colour = panel;
    }
    tri(a, b, d, colour);
  };
  const roofQuad = (a, b, d, e, colour) => { roofTri(a, b, d, colour); roofTri(a, d, e, colour); };

  // Planned buildings (from the planner): level floor on a concrete foundation, walls, a roof built
  // from a cross-section profile (gable, gambrel, single slope) or hip / flat / round, plus windows,
  // doors and a chimney.
  const concrete = new THREE.Color(0x9a958c), glass = new THREE.Color(0x26303a), doorWood = new THREE.Color(0x5a3b24);
  const bayDoor = new THREE.Color(0xc4c7c9), brick = new THREE.Color(0x8a4a3a);
  function buildPlanned(b, wall, roof) {
    const ring = b.ring, n = ring.length;
    flatRoof = b.shape === "flat" || b.shape === "round";
    // Foundation from below the lowest ground up to the floor.
    for (let i = 0; i < n; i++) {
      const [u0, v0] = ring[i], [u1, v1] = ring[(i + 1) % n];
      quad(P(u0, v0, b.base), P(u1, v1, b.base), P(u1, v1, b.floor), P(u0, v0, b.floor), concrete);
    }
    const [cu, cv] = b.center, [ax, ay] = b.axis, px = -ay, py = ax, L = b.halfLen;
    const at = (sa, sp, y) => P(cu + ax * sa + px * sp, cv + ay * sa + py * sp, y);
    if (b.shape === "box") {
      const pr = b.profile, Wd = b.halfWid;
      // Long walls up to the profile's outer heights; end walls follow the profile.
      quad(at(-L, -Wd, b.floor), at(L, -Wd, b.floor), at(L, -Wd, pr[0][1]), at(-L, -Wd, pr[0][1]), wall);
      quad(at(-L, Wd, b.floor), at(L, Wd, b.floor), at(L, Wd, pr.at(-1)[1]), at(-L, Wd, pr.at(-1)[1]), wall);
      for (const sa of [-L, L]) {
        for (let k = 1; k < pr.length; k++) {
          const [s0, h0] = pr[k - 1], [s1, h1] = pr[k];
          quad(at(sa, s0, b.floor), at(sa, s1, b.floor), at(sa, s1, h1), at(sa, s0, h0), wall);
        }
      }
      // Roof panels with a 0.35 m overhang at the ends and eaves.
      const o = 0.35;
      for (let k = 1; k < pr.length; k++) {
        let [s0, h0] = pr[k - 1], [s1, h1] = pr[k];
        const len = Math.hypot(s1 - s0, h1 - h0);
        if (k === 1) { s0 -= ((s1 - s0) / len) * o; h0 -= ((h1 - h0) / len) * o; }
        if (k === pr.length - 1) { s1 += ((s1 - s0) / len) * o; h1 += ((h1 - h0) / len) * o; }
        roofQuad(at(-L - o, s0, h0), at(L + o, s0, h0), at(L + o, s1, h1), at(-L - o, s1, h1), roof);
      }
    } else {
      for (let i = 0; i < n; i++) {
        const [u0, v0] = ring[i], [u1, v1] = ring[(i + 1) % n];
        quad(P(u0, v0, b.floor), P(u1, v1, b.floor), P(u1, v1, b.eave), P(u0, v0, b.eave), wall);
      }
      if (b.shape === "hip") {
        const roofH = (u, v) => Math.min(b.ridge, b.eave + b.slope * distToRing(u, v, ring));
        const contour = ring.map(([u, v]) => new THREE.Vector2(u, v));
        for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, [])) {
          subdivide(ring[i], ring[j], ring[k], 1.0, (a, d, e) => roofTri(P(...a, roofH(...a)), P(...d, roofH(...d)), P(...e, roofH(...e)), roof));
        }
      } else if (b.shape === "round") {
        // Shallow cone on silos and tanks.
        const peak = P(cu, cv, b.eave + b.halfWid * 0.25);
        for (let i = 0; i < n; i++) roofTri(P(...ring[i], b.eave), P(...ring[(i + 1) % n], b.eave), peak, roof);
      } else {
        const contour = ring.map(([u, v]) => new THREE.Vector2(u, v));
        for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, [])) {
          roofTri(P(...ring[i], b.eave), P(...ring[j], b.eave), P(...ring[k], b.eave), roof);
        }
      }
    }
    addOpenings(b);
    if (b.chimney) {
      const sp = b.shape === "box" && b.profile.length === 2 ? b.halfWid * 0.4 : 0;
      const top = b.ridge + 1.0, bottom = b.eave - 0.5, s = 0.45, sa = L * 0.55;
      const c4 = [[sa - s, sp - s], [sa + s, sp - s], [sa + s, sp + s], [sa - s, sp + s]];
      for (let i = 0; i < 4; i++) {
        const [a0, p0] = c4[i], [a1, p1] = c4[(i + 1) % 4];
        quad(at(a0, p0, bottom), at(a1, p1, bottom), at(a1, p1, top), at(a0, p0, top), brick);
      }
      quad(at(...c4[0], top), at(...c4[1], top), at(...c4[2], top), at(...c4[3], top), brick);
    }
  }
  // Windows and doors as thin panels just outside the walls. Front (doors) is the -width side.
  function addOpenings(b) {
    if (!b.openings || b.openings === "none") return;
    const [cu, cv] = b.center, [ax, ay] = b.axis, px = -ay, py = ax, L = b.halfLen, Wd = b.halfWid;
    const wallTop = b.shape === "box" ? Math.min(b.profile[0][1], b.profile.at(-1)[1]) : b.eave;
    const h = wallTop - b.floor;
    // A panel on a wall: wall given by its centre offset (sa, sp), direction along it, outward normal.
    const panelOn = (side, along, width, y0, y1, colour) => {
      const { c: [ca, cp], d: [da, dp], nrm: [na, np] } = side;
      const off = 0.05;
      const pt = (t, y) => {
        const sa = ca + da * t + na * off, sp = cp + dp * t + np * off;
        return P(cu + ax * sa + px * sp, cv + ay * sa + py * sp, y);
      };
      quad(pt(along - width / 2, y0), pt(along + width / 2, y0), pt(along + width / 2, y1), pt(along - width / 2, y1), colour);
    };
    const front = { c: [0, -Wd], d: [1, 0], nrm: [0, -1], len: 2 * L };
    const back = { c: [0, Wd], d: [1, 0], nrm: [0, 1], len: 2 * L };
    const ends = [{ c: [L, 0], d: [0, 1], nrm: [1, 0], len: 2 * Wd }, { c: [-L, 0], d: [0, 1], nrm: [-1, 0], len: 2 * Wd }];
    const windowRow = (side, y0, wW, wH, spacing, skipNear = null) => {
      const count = Math.floor((side.len - 1.2) / spacing);
      for (let k = 0; k < count; k++) {
        const t = -((count - 1) * spacing) / 2 + k * spacing;
        if (skipNear !== null && Math.abs(t - skipNear) < 1.4) continue;
        if (y0 + wH < wallTop - 0.25) panelOn(side, t, wW, y0, y0 + wH, glass);
      }
    };
    if (b.openings === "house") {
      const floors = Math.max(1, Math.round(h / 3));
      for (let f = 0; f < floors; f++) {
        const sill = b.floor + 0.9 + f * 3;
        for (const side of [front, back]) windowRow(side, sill, 1.1, 1.3, 3.2, side === front && f === 0 ? 0 : null);
        for (const side of ends) windowRow(side, sill, 1.1, 1.3, 3.2);
      }
      panelOn(front, 0, 1.0, b.floor, b.floor + Math.min(2.1, h - 0.2), doorWood);
    } else if (b.openings === "garage") {
      const bays = Math.max(1, Math.floor((2 * L) / 3.6));
      const w = Math.min(3, (2 * L) / bays - 0.6), dh = Math.min(h > 4.5 ? 4 : 2.6, h - 0.4);
      for (let k = 0; k < bays; k++) panelOn(front, -L + ((k + 0.5) * 2 * L) / bays, w, b.floor, b.floor + dh, bayDoor);
      windowRow(back, b.floor + 1.2, 1.0, 1.0, 4.5);
    } else if (b.openings === "barn") {
      for (const side of ends) panelOn(side, 0, Math.min(4, side.len * 0.4), b.floor, b.floor + Math.min(3.8, h - 0.3), doorWood);
      for (const side of [front, back]) windowRow(side, b.floor + Math.min(2, h - 1.2), 0.8, 0.8, 4);
    } else {
      panelOn(front, 0, 0.9, b.floor, b.floor + Math.max(0.6, Math.min(2.0, h - 0.2)), doorWood);
    }
  }

  for (const b of list) {
    curOwner++;
    const wall = new THREE.Color(b.wall);
    const roof = c.setRGB(b.roof[0] / 255, b.roof[1] / 255, b.roof[2] / 255, THREE.SRGBColorSpace).clone().multiplyScalar(0.85);
    const base = b.ground - 0.6;
    solarRoof = !!b.solar;
    flatRoof = b.type === "flat";

    if (b.type === "planned") {
      buildPlanned(b, wall, roof);
    } else if (b.type === "solar") {
      // Ground-mounted array: panel rows along the length, facing +p (south at angle 0), each
      // following the ground under its centre line, with a rack at the ends and every 8 m.
      const [cu, cv] = b.center, [ax, ay] = b.axis, px = -ay, py = ax;
      const L = b.halfLen, Wd = b.halfWid, r = b.row;
      const t = THREE.MathUtils.degToRad(r.tilt), depth = r.slope * Math.cos(t), rise = r.slope * Math.sin(t);
      const rows = Math.max(1, Math.floor((2 * Wd - r.slope) / r.spacing) + 1);
      const at = (sa, sp, y) => P(cu + ax * sa + px * sp, cv + ay * sa + py * sp, y);
      const g = (sa, sp) => heightAt(cu + ax * sa + px * sp, cv + ay * sa + py * sp);
      const segs = Math.max(1, Math.ceil((2 * L) / 4));
      for (let k = 0; k < rows; k++) {
        const mid = -((rows - 1) * r.spacing) / 2 + k * r.spacing;
        const lo = mid + depth / 2, hi = mid - depth / 2;
        for (let i = 0; i < segs; i++) {
          const s0 = -L + (2 * L * i) / segs, s1 = -L + (2 * L * (i + 1)) / segs;
          const g0 = g(s0, mid), g1 = g(s1, mid);
          quad(at(s0, lo, g0 + 0.6), at(s1, lo, g1 + 0.6), at(s1, hi, g1 + 0.6 + rise), at(s0, hi, g0 + 0.6 + rise), roof);
        }
        for (let sa = -L; sa <= L + 0.01; sa += Math.min(8, 2 * L)) {
          const gy = g(sa, mid);
          quad(at(sa, lo, gy - 0.3), at(sa, hi, gy - 0.3), at(sa, hi, gy + 0.55 + rise), at(sa, lo, gy + 0.55), wall);
        }
      }
    } else if (b.type === "gable") {
      const [cu, cv] = b.center, [ax, ay] = b.axis, px = -ay, py = ax;
      const L = b.halfLen, Wd = b.halfWid;
      const at = (sa, sp, y) => P(cu + ax * sa + px * sp, cv + ay * sa + py * sp, y);
      // Long walls.
      for (const sp of [-Wd, Wd]) wallQuad(at(-L, sp, base), at(L, sp, base), at(L, sp, b.eave), at(-L, sp, b.eave), wall, b.ground, b.eave);
      // End walls with the gable triangle.
      for (const sa of [-L, L]) {
        wallQuad(at(sa, -Wd, base), at(sa, Wd, base), at(sa, Wd, b.eave), at(sa, -Wd, b.eave), wall, b.ground, b.eave);
        tri(at(sa, -Wd, b.eave), at(sa, Wd, b.eave), at(sa, 0, b.ridge), wall);
      }
      // Roof slopes with a small overhang.
      const o = 0.35, slope = (b.ridge - b.eave) / Wd, low = b.eave - slope * o;
      for (const sgn of [-1, 1]) {
        roofQuad(at(-L - o, 0, b.ridge), at(L + o, 0, b.ridge), at(L + o, sgn * (Wd + o), low), at(-L - o, sgn * (Wd + o), low), roof);
      }
    } else if (b.type === "hip") {
      const ring = b.ring;
      for (let i = 0; i < ring.length; i++) {
        const [u0, v0] = ring[i], [u1, v1] = ring[(i + 1) % ring.length];
        wallQuad(P(u0, v0, base), P(u1, v1, base), P(u1, v1, b.eave), P(u0, v0, b.eave), wall, b.ground, b.eave);
      }
      // Roof height rises with distance from the nearest wall, capped at the ridge.
      const roofH = (u, v) => Math.min(b.ridge, b.eave + b.slope * distToRing(u, v, ring));
      const contour = ring.map(([u, v]) => new THREE.Vector2(u, v));
      for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, [])) {
        subdivide(ring[i], ring[j], ring[k], 1.0, (a, d, e) => roofTri(P(...a, roofH(...a)), P(...d, roofH(...d)), P(...e, roofH(...e)), roof));
      }
    } else {
      const ring = b.ring;
      for (let i = 0; i < ring.length; i++) {
        const [u0, v0] = ring[i], [u1, v1] = ring[(i + 1) % ring.length];
        wallQuad(P(u0, v0, base), P(u1, v1, base), P(u1, v1, b.ridge), P(u0, v0, b.ridge), wall, b.ground, b.ridge);
      }
      const contour = ring.map(([u, v]) => new THREE.Vector2(u, v));
      for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, [])) {
        roofTri(P(...ring[i], b.ridge), P(...ring[j], b.ridge), P(...ring[k], b.ridge), roof);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("bwin", new THREE.Float32BufferAttribute(win, 4));
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, buildingMaterial());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.owner = new Int32Array(owner); // triangle -> index in the list
  return mesh;
}
const buildings = buildBuildings(buildingData);
scene.add(buildings);

// ------------------------------------------------------------------------------------------------
// Trees: instanced low-poly conifers and hardwoods, grouped per chunk so distant groups can be hidden.

setStep("Planting trees");
const treeBytes = new DataView(await (await fetch("data/trees.bin")).arrayBuffer());
const TREE_SCALE = meta.treePosScale ?? 10; // stored units per metre

// Unit-sized tree models (trees.js): detailed ones near the camera, simple ones further out. The
// near meshes share the far meshes' instance buffers, so hiding a tree hides both.
const treeGeoms = [[coniferGeometry(false), coniferGeometry(true)], [hardwoodGeometry(false), hardwoodGeometry(true)]];
const windTime = { value: 0 };
const treeMat = treeMaterial(windTime);

const treeGroups = new Map();
// Per-tree bookkeeping so the planner can hide individual trees: position, height, and which
// instanced mesh and slot each tree lives in. treeMeshes keeps each mesh's original matrices.
const TREE_COUNT = treeBytes.byteLength / 8;
const treeU = new Float32Array(TREE_COUNT), treeV = new Float32Array(TREE_COUNT), treeH = new Float32Array(TREE_COUNT);
const treeG = new Float32Array(TREE_COUNT), treeCrown = new Float32Array(TREE_COUNT); // ground (m), crown radius (m)
const treeConifer = new Uint8Array(TREE_COUNT);
const treeMeshOf = new Int32Array(TREE_COUNT), treeSlotOf = new Int32Array(TREE_COUNT);
const treeMeshes = [];
{
  const perChunk = new Map();
  const n = TREE_COUNT;
  for (let t = 0; t < n; t++) {
    const o = t * 8;
    const u = treeBytes.getUint16(o, true) / TREE_SCALE, v = treeBytes.getUint16(o + 2, true) / TREE_SCALE;
    treeU[t] = u; treeV[t] = v; treeH[t] = treeBytes.getUint8(o + 6) / 4;
    treeG[t] = treeBytes.getUint16(o + 4, true) / 100; treeCrown[t] = (treeBytes.getUint8(o + 7) & 127) / 10;
    treeConifer[t] = treeBytes.getUint8(o + 7) >> 7;
    const key = `${Math.floor(u / meta.chunk)}_${Math.floor(v / meta.chunk)}`;
    if (!perChunk.has(key)) perChunk.set(key, []);
    perChunk.get(key).push(t);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const yAxis = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  let seed = 7;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

  for (const [key, ids] of perChunk) {
    const group = new THREE.Group();
    const kinds = [ids.filter((t) => treeBytes.getUint8(t * 8 + 7) & 128), ids.filter((t) => !(treeBytes.getUint8(t * 8 + 7) & 128))];
    kinds.forEach((list, kind) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(treeGeoms[kind][0], treeMat, list.length);
      const meshIndex = treeMeshes.length;
      list.forEach((t, i) => {
        treeMeshOf[t] = meshIndex; treeSlotOf[t] = i;
        const o = t * 8;
        const u = treeBytes.getUint16(o, true) / TREE_SCALE, v = treeBytes.getUint16(o + 2, true) / TREE_SCALE;
        const ground = treeBytes.getUint16(o + 4, true) / 100;
        const h = treeBytes.getUint8(o + 6) / 4;
        const crown = (treeBytes.getUint8(o + 7) & 127) / 10;
        p.set(toX(u), Math.min(ground, heightAt(u, v)) - 0.3, toZ(v));
        q.setFromAxisAngle(yAxis, rand() * Math.PI * 2);
        s.set(crown, h + 0.3, crown);
        mesh.setMatrixAt(i, m.compose(p, q, s));
        const shade = 0.8 + rand() * 0.35;
        mesh.setColorAt(i, col.setRGB(shade * (0.95 + rand() * 0.1), shade, shade * (0.9 + rand() * 0.1)));
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      treeMeshes.push({ mesh, original: mesh.instanceMatrix.array.slice() });
      group.add(mesh);
      if (Q.nearTrees > 0) {
        const near = new THREE.InstancedMesh(treeGeoms[kind][1], treeMat, list.length);
        near.instanceMatrix = mesh.instanceMatrix;
        near.instanceColor = mesh.instanceColor;
        near.castShadow = near.receiveShadow = true;
        near.boundingSphere = mesh.boundingSphere;
        near.visible = false;
        near.userData.near = true;
        mesh.userData.far = true;
        group.add(near);
      }
    });
    const [c, r] = key.split("_").map(Number);
    group.userData.center = new THREE.Vector3(toX((c + 0.5) * meta.chunk), 20, toZ((r + 0.5) * meta.chunk));
    scene.add(group);
    treeGroups.set(key, group);
  }
}

// Trees on roads. The tree finder takes every canopy peak, so branches hanging over a road (or a
// pole or a truck) can end up as a tree in the middle of it. Anything within the paved width plus
// a 2.5 m shoulder of an NB Road Network centreline is left out (the centrelines can be a metre or two
// off the real road).
const ROAD_SHOULDER = 2.5;
const roadTrees = new Uint8Array(TREE_COUNT);
{
  const CELL = 20, cols = Math.ceil(W / CELL);
  const grid = new Map();
  const segs = [];
  for (const r of roadData) for (let i = 1; i < r.pts.length; i++) segs.push([r.pts[i - 1], r.pts[i], r.lanes * 1.75 + ROAD_SHOULDER]);
  segs.forEach(([a, b, half], i) => {
    for (let j = Math.floor((Math.min(a[1], b[1]) - half) / CELL); j <= Math.floor((Math.max(a[1], b[1]) + half) / CELL); j++) {
      for (let k = Math.floor((Math.min(a[0], b[0]) - half) / CELL); k <= Math.floor((Math.max(a[0], b[0]) + half) / CELL); k++) {
        const key = j * cols + k;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(i);
      }
    }
  });
  for (let t = 0; t < TREE_COUNT; t++) {
    const u = treeU[t], v = treeV[t];
    for (const i of grid.get(Math.floor(v / CELL) * cols + Math.floor(u / CELL)) ?? []) {
      const [a, b, half] = segs[i];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const s = Math.max(0, Math.min(1, ((u - a[0]) * dx + (v - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(u - a[0] - s * dx, v - a[1] - s * dy) <= half) { roadTrees[t] = 1; break; }
    }
  }
}
const roadTreeCount = roadTrees.reduce((n, x) => n + x, 0);

let treeHiddenMask = roadTrees; // what's hidden now (road trees + the planner's), for drive mode
// Hides the trees flagged in `hidden` (Uint8Array, one entry per tree; from the planner) plus the
// trees on roads, and shows all others.
function setTreesHidden(plannerHidden) {
  const hidden = roadTrees.slice();
  if (plannerHidden) for (let t = 0; t < TREE_COUNT; t++) hidden[t] |= plannerHidden[t];
  treeHiddenMask = hidden;
  for (const { mesh, original } of treeMeshes) mesh.instanceMatrix.array.set(original);
  for (let t = 0; t < TREE_COUNT; t++) {
    if (hidden[t]) treeMeshes[treeMeshOf[t]].mesh.instanceMatrix.array.fill(0, treeSlotOf[t] * 16, treeSlotOf[t] * 16 + 16);
  }
  for (const { mesh } of treeMeshes) mesh.instanceMatrix.needsUpdate = true;
}
setTreesHidden(null);

let treeDistance = 8000;
let treesOn = true;
function updateTrees() {
  for (const g of treeGroups.values()) {
    const d = g.userData.center.distanceTo(camera.position);
    g.visible = treesOn && d < treeDistance + meta.chunk * 0.7;
    // Detailed models on chunks near the camera (distance to the chunk's nearest edge).
    const near = d - meta.chunk * 0.7 < Q.nearTrees;
    for (const m of g.children) m.visible = m.userData.near ? near : m.userData.far ? !near || Q.nearTrees === 0 : true;
  }
}

// ------------------------------------------------------------------------------------------------
// Property parcels (Service New Brunswick): outlines draped on the ground, lookup by point or PID.

setStep("Loading property lines");
const parcels = await (await fetch("data/parcels.json")).json();
// Assessed value, tax and sales by PID (scripts/assessment.mjs). Optional: the card just leaves it out.
const assessment = await fetch("data/assessment.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);

// Builds draped line segments for the given parcels, densified every 4 m so they follow the ground.
function parcelLines(list, lift, material) {
  const pos = [];
  const y = (u, v) => Math.max(heightAt(u, v), meta.waterLevel) + lift;
  for (const p of list) {
    for (const ring of p.rings) {
      for (let i = 1; i < ring.length; i++) {
        const [u0, v0] = ring[i - 1], [u1, v1] = ring[i];
        const steps = Math.max(1, Math.ceil(Math.hypot(u1 - u0, v1 - v0) / 4));
        for (let s = 0; s < steps; s++) {
          const a = s / steps, b = (s + 1) / steps;
          const ua = u0 + (u1 - u0) * a, va = v0 + (v1 - v0) * a, ub = u0 + (u1 - u0) * b, vb = v0 + (v1 - v0) * b;
          // Parcels at the edge extend past the map; drop the pieces outside it.
          if (Math.min(ua, ub) < 0 || Math.min(va, vb) < 0 || Math.max(ua, ub) > W || Math.max(va, vb) > H) continue;
          pos.push(toX(ua), y(ua, va), toZ(va), toX(ub), y(ub, vb), toZ(vb));
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  return new THREE.LineSegments(g, material);
}
const parcelOutlines = parcelLines(parcels, 0.6,
  new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, fog: true }));
scene.add(parcelOutlines);

// The selected parcel is drawn in yellow on top of everything so trees can't hide it.
const highlightMat = new THREE.LineBasicMaterial({ color: 0xffd400, depthTest: false, transparent: true });
let highlight = null;

// Grid index (100 m cells) of parcel bounding boxes for fast point lookup.
const CELL = 100, gCols = Math.ceil(W / CELL), gRows = Math.ceil(H / CELL);
const parcelGrid = Array.from({ length: gCols * gRows }, () => []);
for (const p of parcels) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const r of p.rings) for (const [u, v] of r) { a = Math.min(a, u); b = Math.min(b, v); c = Math.max(c, u); d = Math.max(d, v); }
  p.bbox = [a, b, c, d];
  for (let j = Math.max(0, Math.floor(b / CELL)); j <= Math.min(gRows - 1, Math.floor(d / CELL)); j++)
    for (let i = Math.max(0, Math.floor(a / CELL)); i <= Math.min(gCols - 1, Math.floor(c / CELL)); i++) parcelGrid[j * gCols + i].push(p);
}
function parcelAt(u, v) {
  const i = Math.floor(u / CELL), j = Math.floor(v / CELL);
  if (i < 0 || j < 0 || i >= gCols || j >= gRows) return null;
  for (const p of parcelGrid[j * gCols + i]) {
    const [a, b, c, d] = p.bbox;
    if (u < a || u > c || v < b || v > d) continue;
    let inside = false; // even-odd over all rings so holes are excluded
    for (const ring of p.rings) {
      for (let k = 0, m = ring.length - 1; k < ring.length; m = k++) {
        const [xi, yi] = ring[k], [xj, yj] = ring[m];
        if (yi > v !== yj > v && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) inside = !inside;
      }
    }
    if (inside) return p;
  }
  return null;
}

const fmtHa = (h) => `${h.toFixed(2)} ha (${(h * 2.47105).toFixed(1)} ac)`;
const money = (n) => "$" + Math.round(n).toLocaleString("en-CA");
// Assessment section of the property card: value with a small bar for each year, tax, type and sales.
function assessmentHtml(pid, areaHa, buildings) {
  const pan = assessment?.pidPan[pid], a = pan && assessment.pans[pan];
  if (!a || !a.years.length) return "";
  const last = a.years[a.years.length - 1], first = a.years[0];
  const max = Math.max(...a.years.map((y) => y[1])) || 1;
  const change = first[1] > 0 && a.years.length > 1 ? Math.round((last[1] / first[1] - 1) * 100) : null;
  const bars = a.years.map(([yr, v]) =>
    `<span class="abar" title="${yr}: ${money(v)}"><i style="height:${Math.max(6, Math.round((v / max) * 100))}%"></i><small>'${String(yr).slice(2)}</small></span>`).join("");
  // Value per acre only for bare land: on a house lot it is mostly the house.
  const bare = !buildings && !/resid|house|mobile|cottage|camp|building|garage|store|church/i.test(a.type);
  const perAc = bare && a.pids === 1 && areaHa > 0.2 ? ` &middot; ${money(last[1] / (areaHa * 2.47105))}/ac` : "";
  const sales = a.sales.length
    ? `<div class="sales">${a.sales.slice(0, 6).map(([d, p]) => `<div><span>${d}</span><b>${money(p)}</b></div>`).join("")}</div>`
      + (a.sales.length > 6 ? `<div class="sub">and ${a.sales.length - 6} earlier</div>` : "")
    : `<div class="sub">No market sales recorded since 2009.</div>`;
  return `<div class="assess">
    <h3>Assessment ${last[0]}</h3>
    <div class="assess-top"><div><b class="big">${money(last[1])}</b>${change !== null ? ` <span class="${change >= 0 ? "up" : "down"}">${change >= 0 ? "+" : ""}${change}% since ${first[0]}</span>` : ""}
      <div class="sub">${last[2] != null ? `Tax ${money(last[2])}/yr` : ""}${perAc}</div></div>
      <div class="abars">${bars}</div></div>
    ${a.type || a.addr ? `<div class="sub">${[a.type, a.addr].filter(Boolean).join(" &middot; ")}</div>` : ""}
    ${a.pids > 1 ? `<div class="sub">This assessment covers ${a.pids} PIDs together.</div>` : ""}
    <h3>Sales since 2009</h3>${sales}
    ${a.transfers ? `<div class="sub">${a.transfers} transfer${a.transfers > 1 ? "s" : ""} at a nominal price (family, estate) not listed.</div>` : ""}
  </div>`;
}
function selectParcel(p, fly) {
  if (highlight) { scene.remove(highlight); highlight.geometry.dispose(); highlight = null; }
  const box = $("parcel-info");
  if (!p) { box.hidden = true; return; }
  highlight = parcelLines([p], 1.2, highlightMat);
  highlight.renderOrder = 10;
  scene.add(highlight);
  box.hidden = false;
  box.innerHTML = `
    <div class="pid">PID ${p.pid}</div>
    ${p.pan ? `PAN ${p.pan}<br>` : ""}
    Lot size: <b>${fmtHa(p.areaHa)}</b>${p.partial ? " <i>(partly outside map; figures below cover the mapped part)</i>" : ""}<br>
    Usable open farmland: <b>${fmtHa(p.farmHa)}</b><br>
    <span class="sub">flat ${p.farmFlatHa.toFixed(2)} &middot; gentle ${p.farmGentleHa.toFixed(2)} &middot; moderate ${p.farmModerateHa.toFixed(2)} ha${p.farmBelow5mHa > 0 ? ` &middot; ${p.farmBelow5mHa.toFixed(2)} ha below 5 m` : ""}</span><br>
    Trees: ${fmtHa(p.treedHa)}, ${p.trees} detected<br>
    ${p.cordsHard != null ? `Firewood standing: about <b>${(p.cordsHard + p.cordsSoft).toLocaleString()} cords</b>
      <span class="sub">(${p.cordsHard.toLocaleString()} hardwood, ${p.cordsSoft.toLocaleString()} softwood; rough, &plusmn;50%).
      At about ${SUSTAINABLE_CORDS_PER_ACRE} cord per acre of woods a year, the woods could keep giving
      about ${Math.round(p.treedHa * 2.47105 * SUSTAINABLE_CORDS_PER_ACRE)} cords a year.</span><br>` : ""}
    ${p.wetlandHa > 0 ? `Wetland: ${fmtHa(p.wetlandHa)}<br>` : ""}
    ${p.waterHa > 0 ? `Water: ${fmtHa(p.waterHa)}<br>` : ""}
    Buildings: ${p.buildings}<br>
    Ground elevation: ${p.elevMin ?? "?"} to ${p.elevMax ?? "?"} m<br>
    <span class="sub">${p.county} County &middot; map ${p.propertyMap} &middot; ${p.titles}</span>
    ${assessmentHtml(p.pid, p.areaHa, p.buildings)}
    <button id="edit-lot" class="edit-btn">Edit this property</button>`;
  $("edit-lot").onclick = () => planner.enterEdit(p);
  if (fly) {
    const [a, b, c, d] = p.bbox;
    const u = (a + c) / 2, v = (b + d) / 2, size = Math.max(c - a, d - b);
    const dist = THREE.MathUtils.clamp(size * 1.6, 150, 6000);
    controls.target.set(toX(u), heightAt(u, v), toZ(v));
    camera.position.copy(controls.target).add(new THREE.Vector3(0.25 * dist, 0.75 * dist, 0.65 * dist));
    controls.update();
  }
}

function findPid() {
  const digits = $("pid-search").value.replace(/\D/g, "");
  if (!digits) return;
  const pid = digits.padStart(8, "0");
  const p = parcels.find((x) => x.pid === pid);
  if (!p) { $("parcel-info").hidden = false; $("parcel-info").textContent = `PID ${pid} is not inside this map.`; return; }
  selectParcel(p, true);
}
$("pid-go").onclick = findPid;
$("pid-search").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.stopPropagation(); findPid(); } });
// Keep arrow keys in the search box from panning the map.
$("pid-search").addEventListener("keydown", (e) => e.stopPropagation());
$("show-parcels").onchange = (e) => (parcelOutlines.visible = e.target.checked);

// ------------------------------------------------------------------------------------------------
// Views and UI

const islandCentre = worldFromLonLat(-65.887, 45.5002);
islandCentre.y = heightAt(islandCentre.x + W / 2, islandCentre.z + H / 2);
const VIEWS = {
  overview: { target: new THREE.Vector3(0, 0, 0), offset: new THREE.Vector3(0, 0.45 * H, 0.75 * H) },
  island: { target: islandCentre, offset: new THREE.Vector3(250, 260, 480) },
  top: { target: new THREE.Vector3(0, 0, 0), offset: new THREE.Vector3(0, Math.max(W, H) * 1.25, 1) },
};
function setView(name) {
  const v = VIEWS[name];
  controls.target.copy(v.target);
  camera.position.copy(v.target).add(v.offset);
  controls.update();
}
document.querySelectorAll("[data-view]").forEach((b) => (b.onclick = () => setView(b.dataset.view)));

$("show-trees").onchange = (e) => { treesOn = e.target.checked; updateTrees(); };
$("show-buildings").onchange = (e) => (buildings.visible = e.target.checked);
$("show-shadows").onchange = (e) => (sun.castShadow = e.target.checked);
$("show-water").onchange = (e) => (water.visible = e.target.checked);
// Green marsh (gfx.js terrain shader), remembered between visits.
$("show-marsh").checked = localStorage.getItem("darlings-marsh") !== "0";
patchTerrain.uniforms.marshGreen.value = $("show-marsh").checked ? 1 : 0;
$("show-marsh").onchange = (e) => {
  patchTerrain.uniforms.marshGreen.value = e.target.checked ? 1 : 0;
  localStorage.setItem("darlings-marsh", e.target.checked ? "1" : "0");
};
// Beaches (gfx.js terrain shader, grass kept off them), remembered between visits.
$("show-beach").checked = localStorage.getItem("darlings-beach") !== "0";
patchTerrain.uniforms.beachSand.value = $("show-beach").checked ? 1 : 0;
$("show-beach").onchange = (e) => {
  patchTerrain.uniforms.beachSand.value = e.target.checked ? 1 : 0;
  localStorage.setItem("darlings-beach", e.target.checked ? "1" : "0");
  grass?.refresh();
};
$("time").oninput = (e) => setTimeOfDay(+e.target.value);
$("date").oninput = (e) => setSunDay(+e.target.value);
// Flood level: raises the river surface to see what goes under water. Only the picture changes; drive
// mode and the grass still use the normal river level.
let floodTimer = 0;
function setFlood(level) {
  water.position.y = level;
  water.material.uniforms.floodRise.value = level - meta.waterLevel;
  const normal = level <= meta.waterLevel + 0.01;
  $("flood-label").textContent = normal ? "normal" : `${level.toFixed(1)} m above sea level`;
  clearTimeout(floodTimer);
  if (normal) { $("flood-info").hidden = true; return; }
  floodTimer = setTimeout(() => {
    // Land newly under water (the river itself sits below the normal level in the terrain grid), and
    // buildings whose lowest corner is below the water.
    let cells = 0;
    const lo = Math.round(meta.waterLevel * 100), hi = Math.round(level * 100);
    for (let k = 0; k < terrainCm.length; k++) { const h = terrainCm[k]; if (h >= lo && h < hi) cells++; }
    const wet = buildingData.filter((b) => b.fp && b.ground < level).length;
    $("flood-info").hidden = false;
    $("flood-info").textContent = `Under water: ${fmtHa((cells * TSTEP * TSTEP) / 10000)} of land, ${wet} building${wet === 1 ? "" : "s"} reached.`;
  }, 120);
}
$("flood").oninput = (e) => setFlood(+e.target.value);
const setTreeDist = (v) => { treeDistance = v; $("treedist-label").textContent = `${(v / 1000).toFixed(2)} km`; updateTrees(); };
$("tree-distance").oninput = (e) => setTreeDist(+e.target.value);
// Graphics quality: most settings are fixed when the scene is built, so changing it reloads the page
// (the plan is saved in localStorage, so nothing is lost). A ?quality= in the address wins.
$("quality").value = QUALITY_KEY;
$("quality").onchange = (e) => {
  localStorage.setItem("darlings-quality", e.target.value);
  const url = new URL(location.href);
  url.searchParams.delete("quality");
  location.href = url.toString();
};

// Hover readout: elevation and coordinates under the mouse.
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
let lastHover = 0;
function pick(e) {
  mouse.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  raycaster.setFromCamera(mouse, camera);
  const targets = [...terrainGroup.children.filter((m) => m.visible)];
  if (buildings.visible) targets.push(buildings);
  return raycaster.intersectObjects(targets, false)[0] ?? null;
}
renderer.domElement.addEventListener("pointermove", (e) => {
  const now = performance.now();
  if (now - lastHover < 120) return;
  lastHover = now;
  const hit = pick(e);
  if (!hit) { $("hover").textContent = "Point at the map for elevation"; return; }
  const [lon, lat] = lonLatFromWorld(hit.point.x, hit.point.z);
  const what = hit.object === buildings ? "Building, roof" : hit.point.y <= meta.waterLevel + 0.05 ? "Water" : "Ground";
  const p = parcelAt(hit.point.x + W / 2, hit.point.z + H / 2);
  $("hover").innerHTML = `${what}: <b>${hit.point.y.toFixed(1)} m</b> above sea level<br>${lat.toFixed(5)}, ${lon.toFixed(5)}` +
    (p ? `<br>PID ${p.pid} <span class="sub">(click for details)</span>` : "");
});
// A click (press and release without dragging) selects the parcel under the cursor.
let downAt = null;
renderer.domElement.addEventListener("pointerdown", (e) => {
  if (drive.active) return; // drive mode handles the mouse itself
  // The map controls cancel the browser's default focus change, so a text box (like the PID search)
  // would keep the keyboard and swallow WASD. Clicking the map takes focus away from it.
  if (document.activeElement?.matches("input, select, textarea")) document.activeElement.blur();
  downAt = [e.clientX, e.clientY];
  if (!measure.active) planner.handleDown(e); // while measuring, the brush must not paint
});
renderer.domElement.addEventListener("pointerup", (e) => {
  if (drive.active) return;
  if (!measure.active && planner.handleUp(e)) return;
  // Right-click (without dragging, which rotates the view) cancels measuring.
  if (measure.active && e.button === 2 && downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) <= 6) {
    measure.cancel();
    return;
  }
  if (sight.picking && e.button === 2 && downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) <= 6) {
    sight.cancel();
    return;
  }
  if (!downAt || e.button !== 0 || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 6) return;
  // The measure tool takes clicks first (and its presses never start a brush stroke). In edit mode clicks go to the planner tools; otherwise
  // they select a property.
  if (measure.active) { measure.handleClick(e); return; }
  if (sight.picking) { sight.handleClick(pick(e)); return; }
  if (planner.editing) { planner.handleClick(e); return; }
  const hit = pick(e);
  selectParcel(hit ? parcelAt(hit.point.x + W / 2, hit.point.z + H / 2) : null, false);
  buildingInfo.show(hit && hit.object === buildings ? buildings.userData.owner[hit.faceIndex] ?? -1 : -1);
});
const buildingInfo = initBuildingInfo({ THREE, scene, $, buildingData, toX, toZ, lonLatFromWorld, parcelAt });
// Close buttons on the right-hand cards.
$("parcel-close").onclick = () => selectParcel(null, false);
$("building-close").onclick = () => buildingInfo.show(-1);
$("flags-close").onclick = () => { $("flag-list").hidden = true; };
// Escape unselects the property (and building) you clicked. Runs in the capture phase, before the
// measure and line-of-sight tools handle Escape, and leaves it to them (and to edit and drive mode)
// while they are in use.
window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || drive.active || planner.editing || measure.active || sight.picking) return;
  selectParcel(null, false);
  buildingInfo.show(-1);
}, true);
// Sun hours and line of sight at a clicked spot.
const sight = initSightlines({
  THREE, scene, $, W, H, toX, toZ, heightAt, waterLevel: meta.waterLevel, terrainCm, TC, TR, TSTEP, lat: meta.center.lat, buildingData,
  trees: { count: TREE_COUNT, u: treeU, v: treeV, h: treeH, ground: treeG, crown: treeCrown, hidden: () => treeHiddenMask },
  getDay: () => sunDay,
});
renderer.domElement.addEventListener("pointermove", (e) => {
  if (measure.active) measure.handleMove(e);
  else planner.handleMove(e);
});

// ------------------------------------------------------------------------------------------------
// Planner (edit mode for a property)

const planner = initPlanner({
  THREE, scene, camera, renderer, $, W, H, toX, toZ, heightAt,
  waterLevel: meta.waterLevel,
  pick, parcelAt, buildBuildings, subdivide, controls, existing: buildingData,
  overlay: { data: overlayData, texture: overlayTex, cols: overlayCols, rows: overlayRows, cell: OVERLAY_CELL, keys: areaKeys },
  trees: { count: TREE_COUNT, u: treeU, v: treeV, h: treeH, conifer: treeConifer, setHidden: setTreesHidden },
  onEditChange: (on) => { document.body.classList.toggle("editing", on); },
});

// The mouse wheel rotates a structure while placing it, or the selected structure when the cursor is
// over it. This listener runs before the map controls (capture phase) so it can stop the zoom.
renderer.domElement.addEventListener("wheel", (e) => {
  if (measure.active || !planner.handleWheel(e)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, { capture: true, passive: false });

// Drive mode. Entering it leaves edit mode and the measure tool; the map panels hide while driving.
for (const [key, v] of Object.entries(VEHICLES)) $("drive-vehicle").add(new Option(v.name, key));
const drive = initDrive({
  THREE, scene, camera, controls, renderer, $, W, H, toX, toZ, heightAt: roadSys.surfaceAt, terrainHeightAt: heightAt, waterLevel: meta.waterLevel,
  existing: buildingData, roads: roadData,
  trees: { count: TREE_COUNT, u: treeU, v: treeV, hidden: () => treeHiddenMask },
  plannedFootprints: () => planner.footprints(),
  onEnter: () => { if (planner.editing) planner.exitEdit(); if (measure.active) measure.cancel(); },
});

const measure = initMeasure({ THREE, scene, renderer, $, W, H, heightAt, waterLevel: meta.waterLevel, pick });
$("measure-close").onclick = () => measure.cancel();

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ------------------------------------------------------------------------------------------------
// Frame loop

function updateShadowCamera() {
  // Shadow box follows the view target and grows with zoom so nearby detail stays sharp.
  const dist = camera.position.distanceTo(controls.target);
  const half = THREE.MathUtils.clamp(dist * 0.9, 150, 1500);
  const cam = sun.shadow.camera;
  if (Math.abs(cam.right - half) > 1) {
    cam.left = -half; cam.right = half; cam.top = half; cam.bottom = -half;
    cam.updateProjectionMatrix();
  }
  sun.target.position.copy(controls.target);
  sun.position.copy(controls.target).addScaledVector(sunDir, 3000);
}

// Panel: the minus button (or H) folds it to its title bar; each section remembers whether it's open.
{
  const panel = $("panel"), btn = $("panel-toggle");
  const setCollapsed = (on) => {
    panel.classList.toggle("collapsed", on);
    btn.innerHTML = on ? "&#43;" : "&#8722;";
    btn.setAttribute("aria-expanded", String(!on));
    localStorage.setItem("darlings-panel", on ? "0" : "1");
  };
  setCollapsed(localStorage.getItem("darlings-panel") === "0");
  btn.onclick = () => setCollapsed(!panel.classList.contains("collapsed"));
  window.addEventListener("keydown", (e) => {
    if (e.key.toLowerCase() !== "h" || e.ctrlKey || e.metaKey || e.altKey || drive.active) return;
    if (e.target.matches("input:not([type=range]):not([type=checkbox]), select, textarea")) return;
    setCollapsed(!panel.classList.contains("collapsed"));
  });
  for (const d of panel.querySelectorAll("details.sec")) {
    const key = `darlings-sec-${d.dataset.sec}`, saved = localStorage.getItem(key);
    if (saved !== null) d.open = saved === "1";
    d.addEventListener("toggle", () => localStorage.setItem(key, d.open ? "1" : "0"));
  }
}
// Ground grid (gfx.js terrain shader): off, on land cleared in the planner, or everywhere.
{
  const sel = $("grid-mode");
  const apply = () => {
    patchTerrain.uniforms.gridMode.value = +sel.value;
    $("grid-legend").hidden = sel.value === "0";
    localStorage.setItem("darlings-grid", sel.value);
  };
  sel.value = localStorage.getItem("darlings-grid") ?? "0";
  sel.onchange = apply;
  apply();
}

// WASD movement: slides the camera and its target across the ground in the direction the camera
// faces. Speed scales with zoom so it's useful both up close and from high up; Shift triples it.
const moveKeys = new Set();
window.addEventListener("keydown", (e) => {
  if (e.target.matches("input:not([type=range]):not([type=checkbox]), select, textarea") || e.ctrlKey || e.metaKey) return;
  const k = e.key.toLowerCase();
  if ("wasd".includes(k) && k.length === 1) moveKeys.add(k);
  if (e.key === "Shift") moveKeys.add("shift");
});
window.addEventListener("keyup", (e) => {
  moveKeys.delete(e.key.toLowerCase());
  if (e.key === "Shift") moveKeys.delete("shift");
});
window.addEventListener("blur", () => moveKeys.clear());
const fwd = new THREE.Vector3(), right = new THREE.Vector3(), step = new THREE.Vector3();
function applyKeyMovement(dt) {
  if (!moveKeys.has("w") && !moveKeys.has("a") && !moveKeys.has("s") && !moveKeys.has("d")) return;
  camera.getWorldDirection(fwd);
  fwd.y = 0;
  if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1); // looking straight down: move north
  fwd.normalize();
  right.crossVectors(fwd, camera.up).normalize();
  step.set(0, 0, 0);
  if (moveKeys.has("w")) step.add(fwd);
  if (moveKeys.has("s")) step.sub(fwd);
  if (moveKeys.has("d")) step.add(right);
  if (moveKeys.has("a")) step.sub(right);
  const dist = camera.position.distanceTo(controls.target);
  const speed = THREE.MathUtils.clamp(dist * 0.8, 15, 3000) * (moveKeys.has("shift") ? 3 : 1);
  step.normalize().multiplyScalar(speed * dt);
  // Keep the target on the map.
  const nx = THREE.MathUtils.clamp(controls.target.x + step.x, -W / 2, W / 2);
  const nz = THREE.MathUtils.clamp(controls.target.z + step.z, -H / 2, H / 2);
  step.set(nx - controls.target.x, 0, nz - controls.target.z);
  controls.target.add(step);
  camera.position.add(step);
  // Follow the ground height so the view doesn't sink into hills.
  const dy = heightAt(controls.target.x + W / 2, controls.target.z + H / 2) - controls.target.y;
  controls.target.y += dy;
  camera.position.y += dy;
}

let lastLod = 0, lastFrame = 0, fpsFrames = 0, fpsSince = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - (lastFrame || now)) / 1000);
  lastFrame = now;
  if (drive.active) drive.update(dt);
  else {
    applyKeyMovement(dt);
    controls.update();
  }
  // Keep the camera above the ground.
  const ground = heightAt(camera.position.x + W / 2, camera.position.z + H / 2);
  if (!drive.active && camera.position.y < ground + 4) camera.position.y = ground + 4;
  if (now - lastLod > 200) { updateTerrainLOD(); updateTrees(); lastLod = now; }
  updateShadowCamera();
  water.material.uniforms.time.value = now / 1000;
  windTime.value = now / 1000;
  if (grass && grassOn) {
    if (overlayTex.version !== overlayVersion) { overlayVersion = overlayTex.version; grass.refresh(); }
    grass.update(camera);
  }
  renderer.render(scene, camera);
  fpsFrames++;
  if (now - fpsSince > 1000) {
    $("fps").textContent = `${Math.round((fpsFrames * 1000) / (now - fpsSince))} fps`;
    fpsFrames = 0; fpsSince = now;
  }
  requestAnimationFrame(frame);
}

// Grass near the camera on open ground (not on roads, water, or the planner's crops and ponds).
// The Grass checkbox hides it and stops its updates; remembered between visits.
let grass = null;
let grassOn = localStorage.getItem("darlings-grass") !== "0";
$("show-grass").checked = grassOn;
$("show-grass").disabled = !(Q.grass > 0);
$("show-grass").onchange = (e) => {
  grassOn = e.target.checked;
  localStorage.setItem("darlings-grass", grassOn ? "1" : "0");
  if (grass) { grass.mesh.visible = false; if (grassOn) grass.refresh(); }
};
if (Q.grass > 0) {
  const gc = groundClasses(groundTex.image);
  // Density by land class: water, wetland, built/yard, road, treed, steep, farm (flat, gentle, moderate).
  // Beaches (9) are bare when painted as sand, otherwise like a yard.
  const CLASS_DENSITY = [0, 0.9, 0.75, 0, 0.12, 0.35, 1, 1, 1, 0];
  const areaIdx = (k) => areaKeys.indexOf(k) + 1;
  const PAINT_DENSITY = { [areaIdx("farmland")]: 0.35, [areaIdx("garden")]: 0.25, [areaIdx("pond")]: 0 };
  const allowAt = (u, v) => {
    if (heightAt(u, v) < meta.waterLevel + 0.25 || roadSys.onRoad(u, v)) return 0;
    const pr = overlayData[Math.floor(v / OVERLAY_CELL) * overlayCols + Math.floor(u / OVERLAY_CELL)];
    if (pr >= 128) return PAINT_DENSITY[pr - 128] ?? 1; // cleared by the planner
    const i = Math.min(gc.w - 1, Math.floor((u / W) * gc.w)), j = Math.min(gc.h - 1, Math.floor((v / H) * gc.h));
    const cls = gc.cls[j * gc.w + i];
    if (cls === 9) return patchTerrain.uniforms.beachSand.value > 0 ? 0 : 0.75;
    return CLASS_DENSITY[cls] ?? 0;
  };
  grass = makeGrass({ radius: Q.grass, density: Q.grassDensity, W, H, heightAt, toX, toZ, allowAt, overviewImage: overviewTex.image, windTime });
  scene.add(grass.mesh);
  grass.mesh.visible = false; // shown by grass.update() when it's on and the camera is low
}
let overlayVersion = overlayTex.version;

// Exposed for debugging from the browser console.
window.viewer = { THREE, heightAt, camera, controls, scene, islandCentre, buildingData, toX, toZ, measure, planner, drive,
  trees: { u: treeU, v: treeV, onRoads: roadTreeCount, hidden: () => treeHiddenMask }, roads: roadData, roadSys, grass, sight, buildingInfo,
  overlay: { data: overlayData, texture: overlayTex, cols: overlayCols, rows: overlayRows, cell: OVERLAY_CELL } };

setSunDay(196);
setTreeDist(8000);
setView("island");
updateTerrainLOD();
$("loading").style.display = "none";
requestAnimationFrame(frame);
