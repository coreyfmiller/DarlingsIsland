// Property planner: edit mode for a selected lot.
//
// Plan items (all coordinates in local u/v metres, like the data files):
//   { id, kind: "area",   type, clearTrees, ring: [[u, v], ...] }            drawn polygon
//   { id, kind: "stroke", type, clearTrees, radius, points: [[u, v], ...] }  brush stroke; type "erase" removes paint
//   { id, kind: "structure", type, u, v, angle }                             building, angle in degrees
//
// Areas and strokes are painted, in order, into a 2 m overlay grid (ctx.overlay). The terrain shader
// draws that grid: cleared cells become grass/fields/water, uncleared cells get a colour tint. Trees are
// hidden wherever the grid says "cleared" and around structures. Because everything goes through the
// grid, overlapping areas are never counted twice.
// The plan is saved to localStorage on every change and can be exported/imported as JSON.
import { treeCords } from "./wood.js";

const STORAGE_KEY = "darlings-plan-v1";

export const AREA_TYPES = {
  farmland:   { name: "Farmland",          color: 0xdbe86a, opacity: 0.38, clears: true,  fence: false },
  pasture:    { name: "Pasture",           color: 0x9ccc5a, opacity: 0.35, clears: true,  fence: true },
  goatForest: { name: "Goat forest",       color: 0xa3743c, opacity: 0.35, clears: false, fence: true },
  poultry:    { name: "Poultry and ducks", color: 0xf0b545, opacity: 0.4,  clears: false, fence: true },
  pond:       { name: "Pond",              color: 0x3b7fa8, opacity: 0.8,  clears: true,  fence: false },
  garden:     { name: "Garden",            color: 0x5fbf4a, opacity: 0.4,  clears: true,  fence: true },
  orchard:    { name: "Orchard",           color: 0xc0d860, opacity: 0.35, clears: true,  fence: false },
  woodlot:    { name: "Managed woodlot",   color: 0x2f7a3a, opacity: 0.3,  clears: false, fence: false },
  clearOnly:  { name: "Cleared (grass)",   color: 0xc8b48a, opacity: 0.3,  clears: true,  fence: false },
};

// Catalogue defaults, in metres: len along the ridge, wid across it, eave = wall height and ridge = roof
// peak, both above the floor. style: gable (default), hip, gambrel, shed (one slope), flat, or solar
// (ground-mounted panel rows). round: a cylinder (silo, tank) with wid as the diameter.
// openings: house (windows on every floor, front door), garage (bay doors), barn (big end doors,
// small windows), shed (one door), none. chimney: brick chimney. Every placed structure stores its own
// size, roof, colours and options, so these are only starting points.
const G_HOME = "Homes", G_FARM = "Farm and livestock", G_WORK = "Workshops and storage", G_POWER = "Power and water", G_COMM = "Community and defence";
export const STRUCTURES = {
  manor:      { group: G_HOME, name: "Main house (estate)", len: 26, wid: 16, eave: 6.5, ridge: 10.5, style: "hip", wall: "#efe9dc", roof: [60, 62, 70], openings: "house", chimney: true },
  farmhouse:  { group: G_HOME, name: "Farmhouse",        len: 14, wid: 10, eave: 5.5, ridge: 9.0,  wall: "#f2efe8", roof: [70, 72, 78], openings: "house", chimney: true },
  house:      { group: G_HOME, name: "House",            len: 12, wid: 9,  eave: 3.0, ridge: 6.5,  wall: "#e8e4da", roof: [85, 88, 95], openings: "house", chimney: true },
  guestHouse: { group: G_HOME, name: "Guest house",      len: 11, wid: 8,  eave: 3.0, ridge: 6.0,  wall: "#e6ddc8", roof: [75, 70, 68], openings: "house", chimney: true },
  cabin:      { group: G_HOME, name: "Cabin",            len: 8,  wid: 6,  eave: 2.6, ridge: 5.0,  wall: "#8a6a48", roof: [70, 75, 70], openings: "house", chimney: true },
  bunkhouse:  { group: G_HOME, name: "Bunkhouse",        len: 18, wid: 8,  eave: 3.0, ridge: 5.5,  wall: "#a88e6a", roof: [80, 80, 84], openings: "house" },
  barn:       { group: G_FARM, name: "Barn",             len: 24, wid: 14, eave: 5.0, ridge: 10.5, style: "gambrel", wall: "#9b2d20", roof: [80, 62, 52], openings: "barn" },
  stable:     { group: G_FARM, name: "Horse stable",     len: 30, wid: 12, eave: 3.5, ridge: 7.0,  wall: "#8c5a3a", roof: [70, 66, 60], openings: "barn" },
  poleBarn:   { group: G_FARM, name: "Hay / pole barn",  len: 24, wid: 12, eave: 5.0, ridge: 7.0,  wall: "#7d7a72", roof: [95, 95, 98], openings: "barn" },
  goatShelter:{ group: G_FARM, name: "Goat shelter",     len: 8,  wid: 5,  eave: 2.4, ridge: 3.4,  style: "shed", wall: "#a0825a", roof: [110, 100, 90], openings: "shed" },
  coop:       { group: G_FARM, name: "Chicken coop",     len: 4,  wid: 3,  eave: 2.0, ridge: 2.8,  style: "shed", wall: "#d8cbb0", roof: [120, 70, 50], openings: "shed" },
  duckHouse:  { group: G_FARM, name: "Duck house",       len: 3,  wid: 2.5,eave: 1.4, ridge: 2.0,  wall: "#c7b39a", roof: [100, 80, 60], openings: "shed" },
  greenhouse: { group: G_FARM, name: "Greenhouse",       len: 15, wid: 6,  eave: 2.2, ridge: 3.8,  wall: "#e4eeee", roof: [235, 242, 242], openings: "shed" },
  rootCellar: { group: G_FARM, name: "Root cellar",      len: 6,  wid: 4,  eave: 1.2, ridge: 2.2,  wall: "#7a6b55", roof: [86, 110, 60], openings: "shed" },
  smokehouse: { group: G_FARM, name: "Smokehouse",       len: 3,  wid: 3,  eave: 2.4, ridge: 3.6,  wall: "#6e5a44", roof: [70, 60, 55], openings: "shed", chimney: true },
  silo:       { group: G_FARM, name: "Grain silo",       len: 6,  wid: 6,  eave: 16,  ridge: 16,   wall: "#c9ccd0", roof: [150, 152, 156], style: "flat", round: true, openings: "none" },
  garage2:    { group: G_WORK, name: "Garage, 2 bay",   len: 7,  wid: 7,  eave: 3.0, ridge: 5.0, wall: "#d4cfc4", roof: [80, 82, 88], openings: "garage" },
  garage4:    { group: G_WORK, name: "Garage, 4 bay",   len: 14, wid: 8,  eave: 3.2, ridge: 5.5, wall: "#d4cfc4", roof: [80, 82, 88], openings: "garage" },
  workshop:   { group: G_WORK, name: "Workshop",        len: 15, wid: 10, eave: 4.0, ridge: 6.5, wall: "#b0a58f", roof: [90, 90, 92], openings: "garage" },
  machineShed:{ group: G_WORK, name: "Machine shed",    len: 30, wid: 15, eave: 5.5, ridge: 8.0, wall: "#9aa3a8", roof: [120, 124, 128], openings: "garage" },
  warehouse:  { group: G_WORK, name: "Warehouse / storehouse", len: 30, wid: 20, eave: 6.0, ridge: 8.5, wall: "#b9b4a8", roof: [100, 104, 108], openings: "garage" },
  shed:       { group: G_WORK, name: "Storage shed",    len: 6,  wid: 4,  eave: 2.4, ridge: 3.6, wall: "#b9c2c8", roof: [90, 90, 92], openings: "shed" },
  leanTo:     { group: G_WORK, name: "Woodshed / lean-to", len: 8, wid: 3, eave: 2.2, ridge: 3.0, style: "shed", wall: "#7f6446", roof: [95, 95, 98], openings: "none" },
  sawmill:    { group: G_WORK, name: "Sawmill shed",    len: 18, wid: 8,  eave: 4.0, ridge: 6.0, wall: "#8f7a5a", roof: [100, 100, 100], openings: "barn" },
  solarArray: { group: G_POWER, name: "Solar array, large (ground)", len: 40, wid: 15, eave: 0, ridge: 0, style: "solar", wall: "#6b6f74", roof: [28, 42, 82] },
  solarSmall: { group: G_POWER, name: "Solar array, small (ground)", len: 12, wid: 5,  eave: 0, ridge: 0, style: "solar", wall: "#6b6f74", roof: [28, 42, 82] },
  powerShed:  { group: G_POWER, name: "Battery / generator shed", len: 6, wid: 4, eave: 2.6, ridge: 3.6, wall: "#c8c8c0", roof: [90, 90, 92], openings: "shed" },
  wellHouse:  { group: G_POWER, name: "Well house",      len: 2.5, wid: 2.5, eave: 2.0, ridge: 3.0, wall: "#d8cbb0", roof: [100, 80, 60], openings: "shed" },
  waterTank:  { group: G_POWER, name: "Water tank",      len: 5,  wid: 5,  eave: 6,   ridge: 6,   wall: "#8d969c", roof: [120, 126, 130], style: "flat", round: true, openings: "none" },
  community:  { group: G_COMM, name: "Community centre", len: 30, wid: 18, eave: 5.0, ridge: 8.5, wall: "#d9d2c3", roof: [60, 65, 72], openings: "house" },
  fireHall:   { group: G_COMM, name: "Fire hall",        len: 20, wid: 15, eave: 6.0, ridge: 8.0, wall: "#c9c4b8", roof: [150, 35, 30], openings: "garage" },
  clinic:     { group: G_COMM, name: "Clinic",           len: 16, wid: 10, eave: 3.5, ridge: 6.0, wall: "#eeeeea", roof: [70, 75, 82], openings: "house" },
  school:     { group: G_COMM, name: "School",           len: 24, wid: 12, eave: 4.0, ridge: 7.0, wall: "#cdb79a", roof: [80, 70, 65], openings: "house" },
  gatehouse:  { group: G_COMM, name: "Gatehouse",        len: 5,  wid: 4,  eave: 3.0, ridge: 5.0, wall: "#8a8378", roof: [70, 66, 60], openings: "house" },
  watchTower: { group: G_COMM, name: "Watch tower",      len: 4,  wid: 4,  eave: 10,  ridge: 10,  wall: "#7a6a55", roof: [70, 60, 50], style: "flat", openings: "shed" },
};
export const ROOF_STYLES = { gable: "Gable", hip: "Hip", gambrel: "Gambrel (barn)", shed: "Single slope (lean-to)", flat: "Flat" };
export const OPENINGS = { house: "Windows and front door", garage: "Bay doors", barn: "Barn doors", shed: "One door", none: "None" };
// Solar estimates: modern panels make about 200 W per square metre; New Brunswick gets roughly
// 1,150 kWh a year per kW installed (NRCan photovoltaic potential maps, south-facing, tilted).
export const SOLAR_W_PER_M2 = 200;
export const SOLAR_KWH_PER_KW = 1150;
// Ground arrays: panel rows 2.2 m deep (sloped), tilted 35 degrees, a row every 5 m.
export const SOLAR_ROW = { slope: 2.2, tilt: 35, spacing: 5 };
export const solarRows = (wid) => Math.max(1, Math.floor((wid - SOLAR_ROW.slope) / SOLAR_ROW.spacing) + 1);
const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbToHex = (rgb) => "#" + rgb.map((c) => c.toString(16).padStart(2, "0")).join("");
const STRUCTURE_CLEARANCE = 3; // trees removed within this many metres of a structure
const CLEAR_FLAG = 128;        // overlay bit meaning "trees removed here"

export function initPlanner(ctx) {
  const { THREE, scene, camera, renderer, controls, heightAt, toX, toZ, W, H, waterLevel, $ } = ctx;
  const OV = ctx.overlay; // { data, texture, cols, rows, cell, keys }
  const group = new THREE.Group();
  scene.add(group);

  // ----------------------------------------------------------------------------------------------
  // State

  let items = [];
  let nextId = 1;
  const visuals = new Map(); // id -> Object3D (outlines, fences, structure meshes)
  const history = [];
  let lot = null;            // parcel being edited, or null when not in edit mode
  let tool = "area";
  let drawing = [];          // corners of the polygon being drawn
  let stroke = null;         // brush stroke in progress
  let selectedId = null;
  let moving = false;
  let ghost = null, lastGhostUV = null, ghostAngle = 0;
  let preview = null, brushRing = null;
  let totalsCache = null;    // painted area totals, see areaTotals()
  let drag = null;           // structure being dragged in Select mode
  let wheelTimer = 0;        // pending save after wheel rotation of a placed structure

  const snapshot = () => JSON.stringify({ items, nextId });
  function pushHistory() { history.push(snapshot()); if (history.length > 100) history.shift(); }
  function save() {
    try { localStorage.setItem(STORAGE_KEY, snapshot()); }
    catch { $("pl-warn").hidden = false; } // storage full: tell the user to save to file
  }
  function load(json) {
    const data = JSON.parse(json);
    items = Array.isArray(data.items) ? data.items : [];
    nextId = data.nextId ?? items.reduce((m, it) => Math.max(m, it.id + 1), 1);
    for (const v of visuals.values()) disposeVisual(v);
    visuals.clear();
    for (const it of items) { const v = makeVisual(it); if (v) visuals.set(it.id, v); }
    // Drop the selection outline too (it would otherwise linger after an undo).
    if (selLine) { scene.remove(selLine); selLine.geometry.dispose(); selLine = null; }
    selectedId = null;
    composeOverlay();
    refreshTrees();
    updatePanel();
  }

  // ----------------------------------------------------------------------------------------------
  // Geometry helpers

  const groundY = (u, v) => Math.max(heightAt(u, v), waterLevel);
  function inRing(u, v, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (yi > v !== yj > v && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  const ringBox = (ring) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const [u, v] of ring) { a = Math.min(a, u); b = Math.min(b, v); c = Math.max(c, u); d = Math.max(d, v); }
    return [a, b, c, d];
  };
  function distToPath(u, v, pts) {
    if (pts.length === 1) return Math.hypot(u - pts[0][0], v - pts[0][1]);
    let best = Infinity;
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
      const dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(u - ax - t * dx, v - ay - t * dy));
    }
    return best;
  }
  function structureRing(it, pad = 0) {
    const p = spec(it);
    if (p.round) return circle(it.u, it.v, p.wid / 2 + pad, 20);
    const a = THREE.MathUtils.degToRad(it.angle);
    const ax = Math.cos(a), ay = Math.sin(a), px = -ay, py = ax;
    const L = p.len / 2 + pad, Wd = p.wid / 2 + pad;
    return [[-L, -Wd], [L, -Wd], [L, Wd], [-L, Wd]].map(([sa, sp]) => [it.u + ax * sa + px * sp, it.v + ay * sa + py * sp]);
  }

  // Draped line along a closed ring or open path, densified every 3 m.
  function drapedLine(pts, closed, lift, material) {
    const pos = [];
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const [u0, v0] = pts[i], [u1, v1] = pts[(i + 1) % pts.length];
      const steps = Math.max(1, Math.ceil(Math.hypot(u1 - u0, v1 - v0) / 3));
      for (let s = 0; s < steps; s++) {
        const a = s / steps, b = (s + 1) / steps;
        const ua = u0 + (u1 - u0) * a, va = v0 + (v1 - v0) * a, ub = u0 + (u1 - u0) * b, vb = v0 + (v1 - v0) * b;
        pos.push(toX(ua), groundY(ua, va) + lift, toZ(va), toX(ub), groundY(ub, vb) + lift, toZ(vb));
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    return new THREE.LineSegments(g, material);
  }
  const circle = (u, v, r, n = 48) => Array.from({ length: n }, (_, i) => [u + r * Math.cos((i / n) * Math.PI * 2), v + r * Math.sin((i / n) * Math.PI * 2)]);

  // Mesh description for main.js's buildBuildings. Planned buildings sit on a level floor at the
  // highest ground under them, with a concrete foundation down to the lowest ground, so they no
  // longer sink into the uphill side of a slope.
  function structureEntry(it) {
    const p = spec(it);
    const corners = structureRing(it);
    const hs = corners.map(([u, v]) => heightAt(u, v));
    const low = Math.min(...hs), high = Math.max(...hs);
    const a = THREE.MathUtils.degToRad(it.angle);
    const box = { center: [it.u, it.v], axis: [Math.cos(a), Math.sin(a)], halfLen: p.len / 2, halfWid: p.wid / 2 };
    const common = { roof: hexToRgb(p.roofColor), wall: p.wallColor, solar: p.solarRoof };
    if (p.style === "solar") return { ...common, ...box, ground: low + 0.6, type: "solar", row: SOLAR_ROW };
    const floor = high + 0.15, eave = floor + p.eave, ridge = floor + p.ridge;
    const W2 = p.wid / 2, rise = ridge - eave;
    // Roof cross-section across the width: [offset from the centre line, height].
    const profile = p.round ? null
      : p.style === "gable" ? [[-W2, eave], [0, ridge], [W2, eave]]
      : p.style === "gambrel" ? [[-W2, eave], [-0.5 * W2, eave + 0.72 * rise], [0, ridge], [0.5 * W2, eave + 0.72 * rise], [W2, eave]]
      : p.style === "shed" ? [[-W2, eave], [W2, ridge]]
      : null;
    return {
      ...common, ...box, type: "planned",
      shape: p.round ? "round" : profile ? "box" : p.style, // box, hip, flat or round
      ring: corners, profile, base: low - 0.6, floor, eave, ridge, slope: rise / W2,
      openings: p.round ? "none" : p.openings, chimney: p.chimney && !p.round && p.style !== "flat",
    };
  }

  // A structure's effective settings: what it stores, falling back to its catalogue entry. (Plans
  // saved before sizes and colours were editable store only type, position and angle.)
  function spec(it) {
    const s = STRUCTURES[it.type] ?? STRUCTURES.house;
    const round = !!s.round;
    const wid = it.wid ?? s.wid, len = round ? wid : it.len ?? s.len;
    const style = s.style === "solar" ? "solar" : round ? "flat" : it.style ?? s.style ?? "gable";
    const eave = style === "solar" ? 0 : it.eave ?? s.eave;
    const pitch = (s.ridge - s.eave) / (s.wid / 2) || 0.5; // keep the catalogue roof pitch when resized
    return {
      name: s.name, round, len, wid, eave, style,
      ridge: style === "flat" || style === "solar" ? eave : eave + pitch * (wid / 2),
      wallColor: it.wallColor ?? s.wall,
      roofColor: it.roofColor ?? rgbToHex(s.roof),
      solarRoof: style !== "solar" && !!it.solarRoof,
      openings: it.openings ?? s.openings ?? "shed",
      chimney: it.chimney ?? !!s.chimney,
      label: it.label ?? "",
    };
  }
  // The editable settings for a type, as stored on a new structure.
  function defaultsFor(type) {
    const p = spec({ type });
    return {
      len: p.len, wid: p.wid, eave: p.eave, style: p.style, wallColor: p.wallColor, roofColor: p.roofColor,
      solarRoof: false, openings: p.openings, chimney: p.chimney,
    };
  }
  const displayName = (it) => spec(it).label || spec(it).name;

  // ----------------------------------------------------------------------------------------------
  // Placement checks: overlaps with other buildings, water, slope, property lines.

  const normAngle = (a) => ((a % 360) + 360) % 360;
  const rectRing = (c, ax, hl, hw) => [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([sa, sp]) => [c[0] + ax[0] * sa - ax[1] * sp, c[1] + ax[1] * sa + ax[0] * sp]);
  // Footprints of the buildings already on the map (GeoNB), with the direction of their long side.
  const existing = (ctx.existing ?? []).map((b) => {
    const ring = b.type === "gable" ? rectRing(b.center, b.axis, b.halfLen, b.halfWid) : b.ring;
    let angle;
    if (b.type === "gable") angle = Math.atan2(b.axis[1], b.axis[0]) * 180 / Math.PI;
    else { // longest edge
      let best = -1;
      for (let i = 0; i < ring.length; i++) {
        const [x0, y0] = ring[i], [x1, y1] = ring[(i + 1) % ring.length], l = Math.hypot(x1 - x0, y1 - y0);
        if (l > best) { best = l; angle = Math.atan2(y1 - y0, x1 - x0) * 180 / Math.PI; }
      }
    }
    const box = ringBox(ring);
    return { ring, box, angle: normAngle(angle), c: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] };
  });
  const boxesTouch = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
  function segsCross([ax, ay], [bx, by], [cx, cy], [dx, dy]) {
    const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx), d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
    const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
    return d1 * d2 < 0 && d3 * d4 < 0;
  }
  function ringsOverlap(A, B) {
    if (A.some(([u, v]) => inRing(u, v, B)) || B.some(([u, v]) => inRing(u, v, A))) return true;
    for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) {
      if (segsCross(A[i], A[(i + 1) % A.length], B[j], B[(j + 1) % B.length])) return true;
    }
    return false;
  }
  const closed = (ring) => [...ring, ring[0]];
  // Returns { problems: [...], notes: [...] } for a structure at its current position.
  function checkPlacement(it) {
    const p = spec(it);
    const ring = structureRing(it), box = ringBox(ring);
    const problems = [], notes = [];
    for (const other of items) {
      if (other.kind !== "structure" || other.id === it.id) continue;
      const r = structureRing(other);
      if (boxesTouch(box, ringBox(r)) && ringsOverlap(ring, r)) { problems.push(`Overlaps ${displayName(other).toLowerCase()}`); break; }
    }
    for (const e of existing) {
      if (boxesTouch(box, e.box) && ringsOverlap(ring, e.ring)) { problems.push("Overlaps a building already on the map"); break; }
    }
    const hs = ring.map(([u, v]) => heightAt(u, v));
    const low = Math.min(...hs), high = Math.max(...hs);
    if (low < waterLevel + 0.3) problems.push("Partly in the water or on the shoreline");
    const drop = high - low;
    if (p.style !== "solar") {
      const span = Math.max(p.len, p.wid);
      const grade = (drop / span) * 100;
      notes.push(`Ground drops ${drop.toFixed(1)} m across it (${grade.toFixed(0)}% slope)${drop > 0.5 ? `, so the foundation is up to ${(drop + 0.15).toFixed(1)} m tall on the low side` : ""}`);
      if (grade > 15) problems.push("Steep site (over 15% slope)");
    }
    // Property lines: crossing, and the distance from the nearest one.
    const home = ctx.parcelAt(it.u, it.v);
    if (home) {
      if (ring.some(([u, v]) => ctx.parcelAt(u, v) !== home)) problems.push("Crosses a property line");
      let d = Infinity;
      for (const r of home.rings) {
        for (const [u, v] of ring) d = Math.min(d, distToPath(u, v, r));
        for (const [u, v] of r) if (u > box[0] - 50 && u < box[2] + 50 && v > box[1] - 50 && v < box[3] + 50) d = Math.min(d, distToPath(u, v, closed(ring)));
      }
      notes.push(`${d.toFixed(1)} m to the nearest property line (PID ${home.pid})`);
    }
    return { problems, notes };
  }
  function checkHtml(c) {
    return (c.problems.length ? c.problems.map((t) => `<div class="bad">&#9888; ${t}</div>`).join("") : `<div class="ok">&#10003; Clear site</div>`) +
      c.notes.map((t) => `<div class="note">${t}</div>`).join("");
  }

  // Nearest building (planned or existing) to a point, and its long-side direction in degrees.
  function nearestBuildingAngle(u, v, skipId) {
    let best = Infinity, ang = null;
    for (const o of items) {
      if (o.kind !== "structure" || o.id === skipId) continue;
      const d = Math.hypot(o.u - u, o.v - v);
      if (d < best) { best = d; ang = o.angle; }
    }
    for (const e of existing) {
      const d = Math.hypot(e.c[0] - u, e.c[1] - v);
      if (d < best) { best = d; ang = e.angle; }
    }
    return best < 500 ? normAngle(ang) : null;
  }
  // Rough solar capacity in kW: panel area x 200 W/m2. Ground arrays: rows across the width.
  // Rooftop: 70 % of the sunny side (half a pitched roof, or all of a flat one).
  function solarKW(it) {
    const p = spec(it);
    if (p.style === "solar") return solarRows(p.wid) * p.len * SOLAR_ROW.slope * SOLAR_W_PER_M2 / 1000;
    if (!p.solarRoof) return 0;
    const footprint = p.round ? Math.PI * (p.wid / 2) ** 2 : p.len * p.wid;
    const run = p.wid / 2, rise = p.ridge - p.eave;
    const sunny = p.style === "flat" ? footprint : (footprint / 2) * (Math.hypot(run, rise) / run);
    return 0.7 * sunny * SOLAR_W_PER_M2 / 1000;
  }

  const fenceMat = new THREE.LineBasicMaterial({ color: 0x6b4a2b });
  const edgeMat = new THREE.LineBasicMaterial({ color: 0xf4ffd0, transparent: true, opacity: 0.7 });

  // Areas get an outline (a two-rail fence for livestock types); structures get a mesh; strokes are
  // drawn only through the overlay grid.
  function makeVisual(it) {
    let obj = null;
    if (it.kind === "area") {
      const t = AREA_TYPES[it.type];
      obj = new THREE.Group();
      obj.add(drapedLine(it.ring, true, t.fence ? 1.2 : 0.4, t.fence ? fenceMat : edgeMat));
      if (t.fence) obj.add(drapedLine(it.ring, true, 0.5, fenceMat));
    } else if (it.kind === "structure") {
      obj = ctx.buildBuildings([structureEntry(it)]);
    }
    if (obj) group.add(obj);
    return obj;
  }
  function disposeVisual(obj) {
    if (!obj) return;
    group.remove(obj);
    obj.traverse((o) => { o.geometry?.dispose(); if (o.material && o.material !== fenceMat && o.material !== edgeMat) o.material.dispose(); });
  }

  // ----------------------------------------------------------------------------------------------
  // Overlay grid

  const cellValue = (it) => it.type === "erase" ? 0 : (OV.keys.indexOf(it.type) + 1) | (it.clearTrees ? CLEAR_FLAG : 0);

  function paintRing(ring, val) {
    const [a, b, c, d] = ringBox(ring);
    const cs = OV.cell;
    const xs = [];
    for (let j = Math.max(0, Math.floor(b / cs)); j <= Math.min(OV.rows - 1, Math.floor(d / cs)); j++) {
      const cy = (j + 0.5) * cs;
      xs.length = 0;
      for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
        const [x0, y0] = ring[k], [x1, y1] = ring[i];
        if (y0 > cy !== y1 > cy) xs.push(x0 + ((cy - y0) * (x1 - x0)) / (y1 - y0));
      }
      xs.sort((p, q) => p - q);
      for (let n = 0; n + 1 < xs.length; n += 2) {
        const i0 = Math.max(0, Math.ceil(xs[n] / cs - 0.5)), i1 = Math.min(OV.cols - 1, Math.floor(xs[n + 1] / cs - 0.5));
        OV.data.fill(val, j * OV.cols + i0, j * OV.cols + i1 + 1);
      }
    }
  }
  function paintDisc(u, v, r, val) {
    const cs = OV.cell;
    const j0 = Math.max(0, Math.floor((v - r) / cs)), j1 = Math.min(OV.rows - 1, Math.floor((v + r) / cs));
    for (let j = j0; j <= j1; j++) {
      const dy = (j + 0.5) * cs - v;
      const half = Math.sqrt(Math.max(0, r * r - dy * dy));
      const i0 = Math.max(0, Math.ceil((u - half) / cs - 0.5)), i1 = Math.min(OV.cols - 1, Math.floor((u + half) / cs - 0.5));
      if (i1 >= i0) OV.data.fill(val, j * OV.cols + i0, j * OV.cols + i1 + 1);
    }
  }
  // Discs every third of a radius along the path, so fast strokes stay continuous.
  function paintPath(pts, r, val, from = 0) {
    for (let i = Math.max(from, 0); i < pts.length; i++) {
      if (i === 0) { paintDisc(pts[0][0], pts[0][1], r, val); continue; }
      const [u0, v0] = pts[i - 1], [u1, v1] = pts[i];
      const steps = Math.max(1, Math.ceil(Math.hypot(u1 - u0, v1 - v0) / (r / 3)));
      for (let s = 1; s <= steps; s++) paintDisc(u0 + ((u1 - u0) * s) / steps, v0 + ((v1 - v0) * s) / steps, r, val);
    }
  }
  function paintItem(it) {
    if (it.kind === "area") paintRing(it.ring, cellValue(it));
    else if (it.kind === "stroke") paintPath(it.points, it.radius, cellValue(it));
  }
  function composeOverlay() {
    totalsCache = null;
    OV.data.fill(0);
    for (const it of items) paintItem(it);
    OV.texture.needsUpdate = true;
  }
  const cellAt = (u, v) => {
    const i = Math.floor(u / OV.cell), j = Math.floor(v / OV.cell);
    return i < 0 || j < 0 || i >= OV.cols || j >= OV.rows ? 0 : OV.data[j * OV.cols + i];
  };

  // ----------------------------------------------------------------------------------------------
  // Trees: hidden where the grid is cleared, and within STRUCTURE_CLEARANCE of structures.

  const { count: TN, u: TU, v: TV } = ctx.trees;
  let hidden = new Uint8Array(TN);
  let hiddenCount = 0;
  function refreshTrees() {
    hidden = new Uint8Array(TN);
    for (let t = 0; t < TN; t++) if (cellAt(TU[t], TV[t]) & CLEAR_FLAG) hidden[t] = 1;
    for (const it of items) {
      if (it.kind !== "structure") continue;
      const ring = structureRing(it, STRUCTURE_CLEARANCE);
      const [a, b, c, d] = ringBox(ring);
      for (let t = 0; t < TN; t++) {
        const u = TU[t], v = TV[t];
        if (u >= a && u <= c && v >= b && v <= d && inRing(u, v, ring)) hidden[t] = 1;
      }
    }
    hiddenCount = 0;
    for (let t = 0; t < TN; t++) hiddenCount += hidden[t];
    ctx.trees.setHidden(hidden);
  }

  // ----------------------------------------------------------------------------------------------
  // Changes

  function addItem(it, record = true) {
    if (record) pushHistory();
    it.id = nextId++;
    items.push(it);
    const v = makeVisual(it);
    if (v) visuals.set(it.id, v);
    afterChange();
    return it;
  }
  function updateItem(id, changes, record = true) {
    const it = items.find((x) => x.id === id);
    if (!it) return;
    if (record) pushHistory();
    Object.assign(it, changes);
    disposeVisual(visuals.get(id));
    const v = makeVisual(it);
    if (v) visuals.set(id, v); else visuals.delete(id);
    afterChange();
  }
  function deleteItem(id) {
    if (!items.some((x) => x.id === id)) return;
    pushHistory();
    items = items.filter((x) => x.id !== id);
    disposeVisual(visuals.get(id));
    visuals.delete(id);
    if (selectedId === id) select(null);
    afterChange();
  }
  function undo() {
    if (!history.length) return;
    load(history.pop());
    save();
  }
  function afterChange() { composeOverlay(); refreshTrees(); save(); updatePanel(); }

  // ----------------------------------------------------------------------------------------------
  // Selection

  const selMat = new THREE.LineBasicMaterial({ color: 0x40c4ff, depthTest: false, transparent: true });
  let selLine = null;
  const selected = () => items.find((x) => x.id === selectedId);
  function select(id) {
    selectedId = id;
    moving = false;
    if (selLine) { scene.remove(selLine); selLine.geometry.dispose(); selLine = null; }
    const it = selected();
    if (it) {
      if (it.kind === "area") selLine = drapedLine(it.ring, true, 1.5, selMat);
      else if (it.kind === "structure") selLine = drapedLine(structureRing(it, 1), true, 0.8, selMat);
      else selLine = drapedLine(it.points.length > 1 ? it.points : circle(...it.points[0], it.radius), it.points.length === 1, 1.0, selMat);
      selLine.renderOrder = 11;
      scene.add(selLine);
    }
    updatePanel();
  }
  // Topmost item under a map point: structures first, then areas and strokes, newest first.
  function itemAt(u, v) {
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.kind === "structure" && inRing(u, v, structureRing(it, 0.5))) return it.id;
    }
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.kind === "area" && inRing(u, v, it.ring)) return it.id;
      if (it.kind === "stroke" && it.type !== "erase" && distToPath(u, v, it.points) <= it.radius) return it.id;
    }
    return null;
  }

  // ----------------------------------------------------------------------------------------------
  // Previews: polygon in progress, structure ghost, brush circle

  const previewMat = new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true });
  const brushMat = new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.9 });
  function replace(old, next) {
    if (old) { scene.remove(old); old.geometry.dispose(); }
    if (next) { next.renderOrder = 12; scene.add(next); }
    return next;
  }
  function updatePreview(cursor) {
    const pts = cursor ? [...drawing, cursor] : drawing;
    preview = replace(preview, drawing.length && pts.length >= 2 ? drapedLine(pts, false, 1.0, previewMat) : null);
  }
  // The structure about to be placed, following the cursor. It turns red when the site has a problem.
  const ghostItem = (u, v) => ({ id: -1, type: $("pl-structure").value, ...readOpts(), u, v, angle: ghostAngle });
  function updateGhost(u, v) {
    if (ghost) { scene.remove(ghost); ghost.geometry.dispose(); ghost.material.dispose(); ghost = null; }
    if (u === undefined) return;
    lastGhostUV = [u, v];
    const it = ghostItem(u, v);
    ghost = ctx.buildBuildings([structureEntry(it)]);
    const c = checkPlacement(it);
    ghost.material.transparent = true;
    ghost.material.opacity = 0.6;
    if (c.problems.length) ghost.material.color.set(0xff6a55);
    ghost.castShadow = false;
    scene.add(ghost);
    if (tool === "structure") $("pl-check").innerHTML = checkHtml(c);
  }

  // Placed structure under the cursor: ray-test their meshes (so clicking a roof works from any
  // angle), then fall back to the footprint under the ground point.
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function plannedAt(e) {
    ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const meshes = new Map();
    for (const it of items) if (it.kind === "structure" && visuals.get(it.id)) meshes.set(visuals.get(it.id), it.id);
    const hit = ray.intersectObjects([...meshes.keys()], false)[0];
    if (hit) return meshes.get(hit.object);
    const g = ctx.pick(e);
    if (!g) return null;
    const [u, v] = hitToUV(g);
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].kind === "structure" && inRing(u, v, structureRing(items[i], 0.5))) return items[i].id;
    }
    return null;
  }

  // Cheap redraw of one structure while it's dragged or rotated; the full update (trees, totals,
  // saving) runs once at the end.
  function redrawStructure(it) {
    disposeVisual(visuals.get(it.id));
    visuals.set(it.id, makeVisual(it));
    if (it.id === selectedId && selLine) {
      scene.remove(selLine); selLine.geometry.dispose();
      selLine = drapedLine(structureRing(it, 1), true, 0.8, selMat);
      selLine.renderOrder = 11;
      scene.add(selLine);
    }
    showAngle(it.angle);
    $("pl-sel-text").textContent = `${displayName(it)} at ${Math.round(it.angle)}°`;
    $("pl-check").innerHTML = checkHtml(checkPlacement(it));
  }

  // Wheel: 15 degree steps that land on multiples of 15, or 1 degree with Shift.
  function stepAngle(a, dir, fine) {
    if (fine) return normAngle(Math.round(a) + dir);
    const k = dir > 0 ? Math.floor(a / 15 + 1e-6) + 1 : Math.ceil(a / 15 - 1e-6) - 1;
    return normAngle(k * 15);
  }
  function handleWheel(e) {
    if (!lot || e.ctrlKey || e.metaKey) return false;
    const d = e.deltaY || e.deltaX; // Shift+wheel scrolls sideways on Windows
    if (!d) return false;
    const dir = d > 0 ? 1 : -1;
    if (tool === "structure") {
      ghostAngle = stepAngle(ghostAngle, dir, e.shiftKey);
      showAngle(ghostAngle, true);
      if (lastGhostUV) updateGhost(...lastGhostUV);
      return true;
    }
    const sel = selected();
    if (tool === "select" && sel?.kind === "structure" && (drag || plannedAt(e) === sel.id)) {
      if (!wheelTimer) pushHistory(); // one undo step per burst of scrolling
      clearTimeout(wheelTimer);
      sel.angle = stepAngle(sel.angle, dir, e.shiftKey);
      redrawStructure(sel);
      wheelTimer = setTimeout(() => { wheelTimer = 0; afterChange(); }, 400);
      return true;
    }
    return false;
  }
  const brushRadius = () => +$("pl-radius").value;
  function updateBrushRing(uv) {
    brushRing = replace(brushRing, uv ? drapedLine(circle(uv[0], uv[1], brushRadius()), true, 0.8, brushMat) : null);
  }

  // ----------------------------------------------------------------------------------------------
  // Pointer handling (called from main.js)

  const hitToUV = (hit) => [hit.point.x + W / 2, hit.point.z + H / 2];
  function screenOf(u, v) {
    const p = new THREE.Vector3(toX(u), groundY(u, v), toZ(v)).project(camera);
    return [((p.x + 1) / 2) * window.innerWidth, ((1 - p.y) / 2) * window.innerHeight];
  }
  const brushValue = () => $("pl-erase").checked ? 0 : (OV.keys.indexOf($("pl-area").value) + 1) | ($("pl-clear").checked ? CLEAR_FLAG : 0);

  // Brush: press and drag with the left button. Map panning is paused while painting.
  function handleDown(e) {
    if (!lot || e.button !== 0) return;
    // Select mode: press on a structure to select it; drag to move it (the map stays still).
    if (tool === "select" && !moving) {
      const id = plannedAt(e);
      const hit = id && ctx.pick(e);
      if (!hit) return;
      const it = items.find((x) => x.id === id);
      const [u, v] = hitToUV(hit);
      controls.enabled = false;
      drag = { id, du: it.u - u, dv: it.v - v, moved: false, before: snapshot() };
      if (selectedId !== id) select(id);
      window.addEventListener("pointerup", endDrag, { once: true });
      return;
    }
    if (tool !== "brush") return;
    const hit = ctx.pick(e);
    if (!hit) return;
    controls.enabled = false;
    stroke = { points: [hitToUV(hit)], radius: brushRadius(), value: brushValue() };
    paintPath(stroke.points, stroke.radius, stroke.value);
    OV.texture.needsUpdate = true;
    window.addEventListener("pointerup", endStroke, { once: true });
  }
  function extendStroke(uv) {
    const last = stroke.points.at(-1);
    if (Math.hypot(uv[0] - last[0], uv[1] - last[1]) < stroke.radius * 0.25) return;
    stroke.points.push(uv);
    paintPath(stroke.points, stroke.radius, stroke.value, stroke.points.length - 1);
    OV.texture.needsUpdate = true;
  }
  function endStroke() {
    controls.enabled = true;
    if (!stroke) return;
    const s = stroke;
    stroke = null;
    addItem({
      kind: "stroke",
      type: $("pl-erase").checked ? "erase" : $("pl-area").value,
      clearTrees: $("pl-clear").checked,
      radius: s.radius,
      points: s.points.map(([u, v]) => [+u.toFixed(1), +v.toFixed(1)]),
    });
  }
  // Returns true while the brush is in use, so main.js doesn't treat the release as a click.
  // (main.js's canvas listener runs before endStroke's window listener.)
  function handleUp() {
    return !!stroke || !!drag || (!!lot && tool === "brush");
  }
  function endDrag() {
    controls.enabled = true;
    const d = drag;
    drag = null;
    if (!d?.moved) return;
    history.push(d.before);
    if (history.length > 100) history.shift();
    afterChange();
    select(d.id);
  }

  function handleClick(e) {
    if (!lot) return false;
    const hit = ctx.pick(e);
    if (tool === "area") {
      if (!hit) return true;
      const pt = hitToUV(hit);
      if (drawing.length >= 3) { // clicking near the first corner closes the shape
        const [sx, sy] = screenOf(...drawing[0]);
        if (Math.hypot(sx - e.clientX, sy - e.clientY) < 14) { finishArea(); return true; }
      }
      const last = drawing.at(-1);
      if (!last || Math.hypot(last[0] - pt[0], last[1] - pt[1]) > 0.5) drawing.push(pt);
      updatePreview();
      updatePanel();
    } else if (tool === "structure") {
      if (!hit) return true;
      const [u, v] = hitToUV(hit);
      const it = ghostItem(u, v);
      delete it.id;
      addItem({ kind: "structure", ...it });
      $("pl-label").value = ""; // a name belongs to one building
    } else if (tool === "select") {
      const sel = selected();
      if (moving && sel?.kind === "structure" && hit) {
        const [u, v] = hitToUV(hit);
        updateItem(sel.id, { u, v });
        select(sel.id);
        return true;
      }
      select(plannedAt(e) ?? (hit ? itemAt(...hitToUV(hit)) : null));
    }
    return true;
  }

  let moveEvent = null;
  function handleMove(e) {
    if (!lot || !(["area", "structure", "brush"].includes(tool) || drag)) return;
    const queued = moveEvent;
    moveEvent = e;
    if (queued) return; // one pick per animation frame
    requestAnimationFrame(() => {
      const ev = moveEvent; moveEvent = null;
      const hit = ctx.pick(ev);
      const uv = hit ? hitToUV(hit) : null;
      if (drag && uv) {
        const it = items.find((x) => x.id === drag.id);
        if (it) { it.u = uv[0] + drag.du; it.v = uv[1] + drag.dv; drag.moved = true; redrawStructure(it); }
      } else if (tool === "structure") uv ? updateGhost(...uv) : updateGhost();
      else if (tool === "area" && drawing.length) updatePreview(uv);
      else if (tool === "brush") { updateBrushRing(uv); if (stroke && uv) extendStroke(uv); }
    });
  }

  function finishArea() {
    if (drawing.length < 3) return;
    const it = addItem({ kind: "area", type: $("pl-area").value, clearTrees: $("pl-clear").checked,
      ring: drawing.map(([u, v]) => [+u.toFixed(2), +v.toFixed(2)]) });
    drawing = [];
    updatePreview();
    select(it.id);
    setTool("area");
  }
  function cancelDrawing() { drawing = []; updatePreview(); updatePanel(); }

  // Updates the angle inputs, except the number box while someone is typing in it (unless asked).
  function showAngle(a, force = false) {
    $("pl-angle").value = Math.round(a);
    if (force || document.activeElement !== $("pl-angle-num")) $("pl-angle-num").value = Math.round(a * 10) / 10;
  }
  function setAngle(a, forceBox = true) {
    const sel = selected();
    if (tool === "select" && sel?.kind === "structure") { updateItem(sel.id, { angle: a }, false); select(sel.id); }
    else { ghostAngle = a; if (ghost && lastGhostUV) updateGhost(...lastGhostUV); updatePanel(); }
    showAngle(a, forceBox);
  }
  function rotate(delta) {
    const sel = selected();
    const from = tool === "select" && sel?.kind === "structure" ? sel.angle : ghostAngle;
    if (tool === "select" && sel?.kind === "structure") pushHistory();
    setAngle((((from + delta) % 360) + 360) % 360);
  }

  window.addEventListener("keydown", (e) => {
    // Sliders and checkboxes keep focus after use; Q / E must still rotate then.
    if (!lot || e.target.matches("input:not([type=range]):not([type=checkbox]), select, textarea")) return;
    const k = e.key.toLowerCase();
    if (k === "escape") { drawing.length ? cancelDrawing() : select(null); }
    else if (k === "enter" && tool === "area") finishArea();
    else if (k === "backspace" && tool === "area" && drawing.length) { drawing.pop(); updatePreview(); updatePanel(); e.preventDefault(); }
    else if (k === "q") rotate(e.shiftKey ? -1 : -5);
    else if (k === "e") rotate(e.shiftKey ? 1 : 5);
    else if (k === "[" && tool === "brush") { $("pl-radius").value = Math.max(2, brushRadius() - 2); $("pl-radius").oninput(); }
    else if (k === "]" && tool === "brush") { $("pl-radius").value = Math.min(60, brushRadius() + 2); $("pl-radius").oninput(); }
    else if (k === "delete" && selectedId) deleteItem(selectedId);
    else if (k === "z" && (e.ctrlKey || e.metaKey)) { undo(); e.preventDefault(); }
  });

  // ----------------------------------------------------------------------------------------------
  // Panel

  for (const [key, t] of Object.entries(AREA_TYPES)) $("pl-area").add(new Option(t.name, key));
  const groups = new Map();
  for (const [key, s] of Object.entries(STRUCTURES)) {
    if (!groups.has(s.group)) { const g = document.createElement("optgroup"); g.label = s.group; groups.set(s.group, g); $("pl-structure").append(g); }
    groups.get(s.group).append(new Option(s.round ? `${s.name} (${s.wid} m across)` : `${s.name} (${s.len} x ${s.wid} m)`, key));
  }

  // Size, roof and colour inputs. They describe the structure about to be placed, or the selected
  // one in Select mode.
  for (const [k, n] of Object.entries(ROOF_STYLES)) $("pl-roof").add(new Option(n, k));
  for (const [k, n] of Object.entries(OPENINGS)) $("pl-openings").add(new Option(n, k));
  const num = (id, lo, hi, fallback) => { const x = +$(id).value; return Number.isFinite(x) && x > 0 ? Math.min(hi, Math.max(lo, x)) : fallback; };
  function readOpts() {
    const d = defaultsFor($("pl-structure").value);
    return {
      len: num("pl-len", 1, 300, d.len), wid: num("pl-wid", 1, 300, d.wid), eave: num("pl-eave", 1, 60, d.eave),
      style: $("pl-roof").value, wallColor: $("pl-wall").value, roofColor: $("pl-roofcol").value, solarRoof: $("pl-solar-roof").checked,
      openings: $("pl-openings").value, chimney: $("pl-chimney").checked, label: $("pl-label").value.trim(),
    };
  }
  function writeOpts(type, o) {
    $("pl-structure").value = type;
    $("pl-len").value = o.len; $("pl-wid").value = o.wid; $("pl-eave").value = o.eave;
    $("pl-roof").value = o.style === "solar" ? "gable" : o.style;
    $("pl-wall").value = o.wallColor; $("pl-roofcol").value = o.roofColor; $("pl-solar-roof").checked = !!o.solarRoof;
    $("pl-openings").value = o.openings ?? "shed"; $("pl-chimney").checked = !!o.chimney;
    if (document.activeElement !== $("pl-label")) $("pl-label").value = o.label ?? "";
    showOptFields(type);
  }
  // Ground solar arrays have no walls or roof; round structures have a diameter and a flat top.
  function showOptFields(type) {
    const s = STRUCTURES[type];
    const solar = s.style === "solar";
    $("pl-len-wrap").hidden = !!s.round;
    $("pl-wid-label").textContent = s.round ? "Diameter (m)" : solar ? "Depth (m)" : "Width (m)";
    for (const id of ["pl-eave-wrap", "pl-wall-wrap", "pl-solar-roof-wrap"]) $(id).hidden = solar;
    for (const id of ["pl-roof-wrap", "pl-openings-wrap", "pl-chimney-wrap"]) $(id).hidden = solar || !!s.round;
    $("pl-roofcol-label").textContent = solar ? "Panels" : "Roof";
  }
  function structInfo(it) {
    const p = spec(it);
    const m2 = p.round ? Math.PI * (p.wid / 2) ** 2 : p.len * p.wid;
    const kw = solarKW(it);
    const lines = [];
    if (p.style === "solar") lines.push(`${solarRows(p.wid)} panel row${solarRows(p.wid) > 1 ? "s" : ""}, ${Math.round(m2).toLocaleString()} m² of ground`);
    else lines.push(`Footprint ${Math.round(m2).toLocaleString()} m² (${Math.round(m2 * 10.764).toLocaleString()} sq ft), walls ${p.eave} m high`);
    if (kw) lines.push(`Solar: about ${kw.toFixed(1)} kW, ${Math.round(kw * SOLAR_KWH_PER_KW).toLocaleString()} kWh a year`);
    return lines.join("<br>");
  }
  // Apply an input change: edit the selected structure, or refresh the placement preview.
  function optsChanged() {
    const sel = selected();
    if (tool === "select" && sel?.kind === "structure") { updateItem(sel.id, readOpts()); select(sel.id); }
    else { if (ghost && lastGhostUV) updateGhost(...lastGhostUV); updatePanel(); }
  }
  for (const id of ["pl-len", "pl-wid", "pl-eave", "pl-roof", "pl-wall", "pl-roofcol", "pl-solar-roof", "pl-openings", "pl-chimney", "pl-label"]) $(id).onchange = optsChanged;
  $("pl-default-size").onclick = () => { const t = $("pl-structure").value; writeOpts(t, { ...defaultsFor(t), label: $("pl-label").value }); optsChanged(); };
  writeOpts($("pl-structure").value, defaultsFor($("pl-structure").value));

  // Turn the structure to match the nearest property line.
  function alignToLot() {
    const sel = selectedStructure() ? selected() : null;
    const at = sel ? [sel.u, sel.v] : lastGhostUV ?? lot?.centroid;
    const parcel = (at && ctx.parcelAt(...at)) || lot;
    if (!at || !parcel) return;
    let best = Infinity, ang = 0;
    for (const ring of parcel.rings) for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
      const dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((at[0] - ax) * dx + (at[1] - ay) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(at[0] - ax - t * dx, at[1] - ay - t * dy);
      if (d < best) { best = d; ang = Math.atan2(dy, dx) * 180 / Math.PI; }
    }
    if (sel) pushHistory();
    setAngle(Math.round(((ang % 180) + 180) % 180));
  }
  $("pl-align").onclick = alignToLot;
  $("pl-match").onclick = () => {
    const sel = selectedStructure() ? selected() : null;
    const at = sel ? [sel.u, sel.v] : lastGhostUV ?? lot?.centroid;
    if (!at) return;
    const a = nearestBuildingAngle(...at, sel?.id);
    if (a === null) return;
    if (sel) pushHistory();
    setAngle(Math.round(a * 10) / 10);
  };

  $("pl-duplicate").onclick = () => {
    const sel = selected();
    if (sel?.kind !== "structure") return;
    // Copy beside the original, then let the user click where it should go.
    const a = THREE.MathUtils.degToRad(sel.angle), off = spec(sel).wid + 3;
    const copy = addItem({ ...sel, ...readOpts(), id: undefined, u: sel.u - Math.sin(a) * off, v: sel.v + Math.cos(a) * off });
    select(copy.id);
  };

  // Changing type or the tree checkbox edits the selected area or stroke when in Select mode.
  const selectedPaint = () => tool === "select" && ["area", "stroke"].includes(selected()?.kind) ? selected() : null;
  $("pl-area").onchange = () => {
    const t = AREA_TYPES[$("pl-area").value];
    $("pl-clear").checked = t.clears;
    const sel = selectedPaint();
    if (sel) { updateItem(sel.id, { type: $("pl-area").value, clearTrees: t.clears }); select(sel.id); }
  };
  $("pl-clear").onchange = () => {
    const sel = selectedPaint();
    if (sel) { updateItem(sel.id, { clearTrees: $("pl-clear").checked }); select(sel.id); }
  };
  $("pl-structure").onchange = () => {
    const sel = selected();
    // A new type starts from that type's standard size and colours.
    const t = $("pl-structure").value;
    writeOpts(t, { ...defaultsFor(t), label: $("pl-label").value });
    if (tool === "select" && sel?.kind === "structure") { updateItem(sel.id, { type: t, ...readOpts() }); select(sel.id); }
    else { if (ghost && lastGhostUV) updateGhost(...lastGhostUV); updatePanel(); }
  };
  const selectedStructure = () => tool === "select" && selected()?.kind === "structure";
  // (No return value: returning false from an on-handler would cancel the slider drag.)
  $("pl-angle").onpointerdown = () => { if (selectedStructure()) pushHistory(); };
  $("pl-angle").oninput = (e) => setAngle(+e.target.value);
  // The number box applies as you type; one undo step per visit to the box.
  $("pl-angle-num").onfocus = () => { if (selectedStructure()) pushHistory(); };
  $("pl-angle-num").oninput = (e) => {
    const a = parseFloat(e.target.value);
    if (!Number.isFinite(a)) return;
    const n = ((a % 360) + 360) % 360;
    setAngle(n, n !== a); // don't rewrite the box while the user is mid-typing a valid number
  };
  $("pl-radius").oninput = () => { $("pl-radius-label").textContent = `${brushRadius()} m`; };
  $("pl-radius").oninput();

  function setTool(t) {
    tool = t;
    if (t !== "area") cancelDrawing();
    if (t !== "structure") updateGhost();
    if (t !== "brush") updateBrushRing(null);
    if (t !== "select") { moving = false; select(null); }
    document.querySelectorAll("[data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === t));
    renderer.domElement.style.cursor = t === "select" ? "pointer" : t === "brush" ? "none" : "crosshair";
    updatePanel();
  }
  document.querySelectorAll("[data-tool]").forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));

  $("pl-finish").onclick = finishArea;
  $("pl-cancel").onclick = cancelDrawing;
  $("pl-move").onclick = () => { moving = !moving; updatePanel(); };
  $("pl-delete").onclick = () => selectedId && deleteItem(selectedId);
  $("pl-undo").onclick = undo;
  $("pl-done").onclick = () => exitEdit();
  $("pl-clear-lot").onclick = () => {
    if (!lot) return;
    pushHistory();
    for (const ring of lot.rings) addItem({ kind: "area", type: "clearOnly", clearTrees: true, ring: ring.slice(0, -1) }, false);
  };
  $("pl-export").onclick = () => {
    const blob = new Blob([JSON.stringify({ items, nextId })], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `darlings-plan-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  $("pl-import").onclick = () => $("pl-import-file").click();
  $("pl-import-file").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try { pushHistory(); load(await file.text()); save(); } catch (err) { alert(`Could not read plan: ${err.message}`); }
    e.target.value = "";
  };
  $("pl-reset").onclick = () => {
    if (!items.length || !confirm("Remove everything from the plan? You can undo this.")) return;
    pushHistory();
    load(JSON.stringify({ items: [], nextId }));
    save();
  };

  const fmt = (m2) => `${(m2 / 10000).toFixed(2)} ha (${(m2 / 4046.86).toFixed(1)} ac)`;

  // Painted area by type from the overlay grid: whole plan, and the part inside the current lot.
  // Scanning the whole grid takes a while, so the result (totalsCache) is kept until the paint or the
  // lot changes.
  function areaTotals() {
    if (totalsCache && totalsCache.lot === lot) return totalsCache;
    const all = new Float64Array(OV.keys.length + 1), inLot = new Float64Array(OV.keys.length + 1);
    const cs = OV.cell, cellM2 = cs * cs;
    const [la, lb, lc, ld] = lot ? lot.bbox : [0, 0, -1, -1];
    for (let j = 0; j < OV.rows; j++) {
      const v = (j + 0.5) * cs, rowInLot = v >= lb && v <= ld;
      for (let i = 0; i < OV.cols; i++) {
        const val = OV.data[j * OV.cols + i];
        if (!val) continue;
        const k = val & 127;
        all[k] += cellM2;
        const u = (i + 0.5) * cs;
        if (rowInLot && u >= la && u <= lc && ctx.parcelAt(u, v) === lot) inLot[k] += cellM2;
      }
    }
    totalsCache = { all, inLot, lot };
    return totalsCache;
  }
  const typeLines = (arr) => OV.keys.map((key, i) => arr[i + 1] > 0 ? `${AREA_TYPES[key].name}: ${fmt(arr[i + 1])}` : null).filter(Boolean);
  function countList(list) {
    const c = {};
    for (const it of list) c[it.type] = (c[it.type] ?? 0) + 1;
    return Object.entries(c).map(([k, n]) => `${n} ${(STRUCTURES[k] ?? { name: k }).name.toLowerCase()}`).join(", ");
  }

  // Every planned building, newest first; click one to select it and move the view to it.
  function updateStructList() {
    const list = items.filter((it) => it.kind === "structure").reverse();
    $("pl-struct-list-head").hidden = !list.length;
    $("pl-struct-list").innerHTML = list.map((it) => {
      const p = spec(it), size = p.round ? `${p.wid} m across` : `${p.len} x ${p.wid} m`;
      const pid = ctx.parcelAt(it.u, it.v)?.pid ?? "no PID";
      return `<button data-id="${it.id}" class="${it.id === selectedId ? "active" : ""}">${escapeHtml(displayName(it))} <span class="dim">${size} &middot; ${pid}</span></button>`;
    }).join("");
  }
  const escapeHtml = (t) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  $("pl-struct-list").onclick = (e) => {
    const b = e.target.closest("button[data-id]");
    if (!b) return;
    const it = items.find((x) => x.id === +b.dataset.id);
    if (!it) return;
    setTool("select");
    select(it.id);
    // Slide the view over to it, keeping the camera angle and distance.
    const shift = new THREE.Vector3(toX(it.u), groundY(it.u, it.v), toZ(it.v)).sub(controls.target);
    controls.target.add(shift);
    camera.position.add(shift);
  };

  function solarLine(list) {
    const kw = list.reduce((sum, it) => sum + solarKW(it), 0);
    return kw ? [`Solar: about <b>${kw.toFixed(1)} kW</b>, ${Math.round(kw * SOLAR_KWH_PER_KW).toLocaleString()} kWh a year`] : [];
  }

  function updatePanel() {
    $("planner").hidden = !lot;
    if (!lot) return;
    const sel = selected();
    const paintSel = tool === "select" && (sel?.kind === "area" || sel?.kind === "stroke");
    $("pl-title").textContent = `Editing PID ${lot.pid}`;
    $("pl-type-opts").hidden = !(tool === "area" || tool === "brush" || paintSel);
    $("pl-area-opts").hidden = tool !== "area";
    $("pl-brush-opts").hidden = tool !== "brush";
    $("pl-structure-opts").hidden = !(tool === "structure" || (tool === "select" && sel?.kind === "structure"));
    $("pl-draw-hint").textContent = drawing.length
      ? `${drawing.length} corner${drawing.length > 1 ? "s" : ""}. Click the first corner or press Enter to finish.`
      : "Click on the map to add corners. Areas can cross property lines.";
    $("pl-finish").disabled = drawing.length < 3;

    $("pl-selected").hidden = !(tool === "select" && sel);
    $("pl-select-hint").hidden = tool !== "select" || !!sel;
    if (tool === "select" && sel) {
      if (sel.kind === "structure") {
        writeOpts(sel.type, { ...defaultsFor(sel.type), ...sel });
        showAngle(sel.angle);
        $("pl-sel-text").textContent = `${displayName(sel)} at ${Math.round(sel.angle)}°`;
      } else {
        $("pl-area").value = sel.type;
        $("pl-clear").checked = sel.clearTrees;
        $("pl-sel-text").textContent = sel.kind === "area" ? `${AREA_TYPES[sel.type].name} (drawn area)` : `${AREA_TYPES[sel.type].name} (brush stroke, ${sel.radius} m)`;
      }
      $("pl-move").hidden = $("pl-duplicate").hidden = sel.kind !== "structure";
      $("pl-move").textContent = moving ? "Click the new spot..." : "Move";
    }

    if (!$("pl-structure-opts").hidden) {
      const it = tool === "select" && sel?.kind === "structure" ? sel : { type: $("pl-structure").value, ...readOpts(), angle: ghostAngle };
      $("pl-struct-info").innerHTML = structInfo(it);
      if (it === sel) $("pl-check").innerHTML = checkHtml(checkPlacement(sel));
      else if (!ghost) $("pl-check").innerHTML = `<div class="note">Point at the map to check the site.</div>`;
    }
    $("pl-struct-hint").innerHTML = tool === "select"
      ? "Drag the building to move it. Scroll over it to rotate (15&deg; steps, Shift for 1&deg;). Q / E also rotate."
      : "Mouse wheel rotates (15&deg; steps, Shift for 1&deg;). Ctrl + wheel zooms. Q / E also rotate. Click to place.";
    updateStructList();

    const { all, inLot } = areaTotals();
    let removedInLot = 0, cordsLot = 0, cordsAll = 0;
    for (let t = 0; t < TN; t++) {
      if (!hidden[t]) continue;
      // Wood per tree: its share of the wooded area (see wood.js); about 100 m� outside this lot.
      const inLot = ctx.parcelAt(TU[t], TV[t]) === lot;
      const share = inLot && lot.trees ? (lot.treedHa * 10000) / lot.trees : 100;
      const cords = ctx.trees.h ? treeCords(ctx.trees.h[t], share) : 0;
      cordsAll += cords;
      if (inLot) { removedInLot++; cordsLot += cords; }
    }
    const cordText = (c) => (c >= 0.5 ? ` (about ${Math.round(c).toLocaleString()} cord${Math.round(c) === 1 ? "" : "s"} of wood)` : "");
    const lotStructs = items.filter((it) => it.kind === "structure" && ctx.parcelAt(it.u, it.v) === lot);
    $("pl-lot-stats").innerHTML = [
      `Lot: ${fmt(lot.areaHa * 10000)}, open farmland today ${fmt(lot.farmHa * 10000)}`,
      `Trees removed: <b>${removedInLot}</b> of ${lot.trees}${cordText(cordsLot)}`,
      ...typeLines(inLot),
      `Structures: ${lotStructs.length ? countList(lotStructs) : "none"}`,
      ...solarLine(lotStructs),
    ].join("<br>");
    const structs = items.filter((it) => it.kind === "structure");
    $("pl-plan-stats").innerHTML = items.length ? [
      `Trees removed: <b>${hiddenCount}</b>${cordText(cordsAll)}`,
      ...typeLines(all),
      `Structures: ${structs.length ? countList(structs) : "none"}`,
      ...solarLine(structs),
    ].join("<br>") : "Nothing planned yet.";
    $("pl-undo").disabled = !history.length;
  }

  // ----------------------------------------------------------------------------------------------
  // Edit mode

  function enterEdit(parcel) {
    lot = parcel;
    ctx.onEditChange?.(true);
    $("pl-area").value = "farmland";
    $("pl-clear").checked = true;
    setTool("brush");
  }
  function exitEdit() {
    if (stroke) endStroke();
    lot = null;
    cancelDrawing();
    updateGhost();
    updateBrushRing(null);
    select(null);
    renderer.domElement.style.cursor = "";
    controls.enabled = true;
    ctx.onEditChange?.(false);
    updatePanel();
  }

  // Restore the saved plan.
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) { try { load(saved); } catch { /* ignore a corrupt save */ } }

  return {
    enterEdit, exitEdit, handleClick, handleMove, handleDown, handleUp, handleWheel,
    get editing() { return !!lot; },
    // Footprints of every planned structure (for drive mode collisions).
    footprints: () => items.filter((it) => it.kind === "structure").map((it) => structureRing(it)),
    get items() { return items; },
  };
}
