// Drive mode: an arcade-style vehicle on the LiDAR terrain.
//
// The vehicle follows the ground under its four wheels (pitch and roll), slows on climbs and can't
// climb past its limit, goes faster on roads (NB Road Network) than off-road, and stops at
// buildings (existing and planned), trees (optional) and the river. (The elevation data has no
// water depths, so only the very edge of the water is drivable.)
// Not a physics simulation: there's no suspension, sliding or tipping over.
//
// Controls (keyboard): W / Up accelerate, S / Down brake then reverse, A D / Left Right steer,
// Space handbrake, C camera, R reset, Esc exit. Mouse: drag to look around, wheel to zoom the
// chase camera. Game controller (standard layout): RT accelerate, LT brake / reverse, left stick
// steer, right stick look, A handbrake, Y camera, X reset, View / Back exit.

import { buildPickup } from "./truck.js";

export const VEHICLES = {
  pickup:  { name: "Pickup truck", len: 5.6, wid: 2.0, wheelbase: 3.5, track: 1.85, wheelR: 0.42, clearance: 0.25,
             road: 100, offroad: 50, accel: 4.5, brake: 8, climb: 0.7, colour: 0x7a1218 },
  atv:     { name: "ATV / quad", len: 2.1, wid: 1.2, wheelbase: 1.3, track: 1.15, wheelR: 0.3, clearance: 0.25,
             road: 70, offroad: 55, accel: 5.0, brake: 8, climb: 1.0, colour: 0x2f5d2a },
  tractor: { name: "Farm tractor", len: 4.2, wid: 2.2, wheelbase: 2.5, track: 1.9, wheelR: 0.8, clearance: 0.4,
             road: 40, offroad: 30, accel: 2.0, brake: 6, climb: 0.6, colour: 0x2e7d32 },
};
const G = 9.81;
const WADE = 0.2; // metres below the waterline that still count as shallow edge
const CAMERAS = ["chase", "driver", "top"];
const CAMERA_NAMES = { chase: "Chase", driver: "Driver", top: "Overhead" };

export function initDrive(ctx) {
  const { THREE, scene, camera, controls, renderer, $, W, H, toX, toZ, heightAt, waterLevel } = ctx;
  let active = false;
  let spec = VEHICLES.pickup;
  const car = { u: 0, v: 0, heading: 0, speed: 0, steer: 0, y: 0, odo: 0, time: 0 };
  const smoothUp = new THREE.Vector3(0, 1, 0);
  let camMode = "chase";
  let camDist = 12, lookYaw = 0, lookPitch = 0, lastLook = 0;
  let message = "", messageUntil = 0;
  let vehicle = null, wheels = [], model = null;
  const keys = new Set();
  let savedNear = camera.near, savedFar = camera.far;

  // ----------------------------------------------------------------------------------------------
  // Obstacles: spatial hashes of building footprints, trees and road segments.

  const CELL = 25;
  const cols = Math.ceil(W / CELL), rows = Math.ceil(H / CELL);
  const cellOf = (u, v) => Math.max(0, Math.min(rows - 1, Math.floor(v / CELL))) * cols + Math.max(0, Math.min(cols - 1, Math.floor(u / CELL)));
  function bucketRings(rings) {
    const grid = new Map();
    rings.forEach((ring, i) => {
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const [u, v] of ring) { a = Math.min(a, u); b = Math.min(b, v); c = Math.max(c, u); d = Math.max(d, v); }
      for (let j = Math.floor(b / CELL); j <= Math.floor(d / CELL); j++) for (let k = Math.floor(a / CELL); k <= Math.floor(c / CELL); k++) {
        const key = j * cols + k;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(i);
      }
    });
    return grid;
  }
  const rectRing = (c, ax, hl, hw) => [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([sa, sp]) => [c[0] + ax[0] * sa - ax[1] * sp, c[1] + ax[1] * sa + ax[0] * sp]);
  const existingRings = ctx.existing.map((b) => (b.type === "gable" ? rectRing(b.center, b.axis, b.halfLen, b.halfWid) : b.ring));
  const existingGrid = bucketRings(existingRings);
  let plannedRings = [], plannedGrid = new Map();

  // Trees: counting sort into cells.
  const T = ctx.trees;
  const treeStart = new Int32Array(cols * rows + 1), treeIds = new Int32Array(T.count);
  {
    for (let t = 0; t < T.count; t++) treeStart[cellOf(T.u[t], T.v[t]) + 1]++;
    for (let i = 0; i < cols * rows; i++) treeStart[i + 1] += treeStart[i];
    const fill = treeStart.slice(0, -1);
    for (let t = 0; t < T.count; t++) treeIds[fill[cellOf(T.u[t], T.v[t])]++] = t;
  }

  // Roads: segments bucketed by cell, with a half-width from the lane count.
  const roadSegs = [];
  for (const r of ctx.roads) for (let i = 1; i < r.pts.length; i++) roadSegs.push({ a: r.pts[i - 1], b: r.pts[i], half: r.lanes * 1.75 + 1.0, road: r });
  const roadGrid = new Map();
  roadSegs.forEach((s, i) => {
    const pad = s.half;
    const a = Math.min(s.a[0], s.b[0]) - pad, c = Math.max(s.a[0], s.b[0]) + pad, b = Math.min(s.a[1], s.b[1]) - pad, d = Math.max(s.a[1], s.b[1]) + pad;
    for (let j = Math.floor(b / CELL); j <= Math.floor(d / CELL); j++) for (let k = Math.floor(a / CELL); k <= Math.floor(c / CELL); k++) {
      const key = j * cols + k;
      if (!roadGrid.has(key)) roadGrid.set(key, []);
      roadGrid.get(key).push(i);
    }
  });
  function roadAt(u, v) {
    let best = null, bestD = Infinity;
    for (const i of roadGrid.get(cellOf(u, v)) ?? []) {
      const { a, b, half } = roadSegs[i];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((u - a[0]) * dx + (v - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(u - a[0] - t * dx, v - a[1] - t * dy);
      if (d <= half && d < bestD) { bestD = d; best = roadSegs[i].road; }
    }
    return best;
  }

  function inRing(u, v, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (yi > v !== yj > v && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  const ground = (u, v) => heightAt(u, v);

  // Points around the vehicle's outline (corners and midpoints) for collision tests.
  function outline(u, v, heading, pad = 0) {
    const fx = Math.cos(heading), fz = Math.sin(heading), rx = -fz, rz = fx;
    const L = spec.len / 2 + pad, Wd = spec.wid / 2 + pad, pts = [];
    for (const [a, b] of [[L, -Wd], [L, 0], [L, Wd], [0, Wd], [-L, Wd], [-L, 0], [-L, -Wd], [0, -Wd], [L * 0.5, -Wd], [L * 0.5, Wd], [-L * 0.5, -Wd], [-L * 0.5, Wd]]) {
      pts.push([u + fx * a + rx * b, v + fz * a + rz * b]);
    }
    return pts;
  }
  // What blocks the vehicle at this pose, or null.
  function blockedAt(u, v, heading) {
    if (u < 2 || v < 2 || u > W - 2 || v > H - 2) return "Edge of the map";
    const pts = outline(u, v, heading);
    for (const [pu, pv] of pts) {
      const key = cellOf(pu, pv);
      for (const i of existingGrid.get(key) ?? []) if (inRing(pu, pv, existingRings[i])) return "Building";
      for (const i of plannedGrid.get(key) ?? []) if (inRing(pu, pv, plannedRings[i])) return "Planned building";
      // The elevation model has no river-bed depths (the water surface is flat), so anything more
      // than a hand-width below the waterline counts as too deep; only the very edge is wadeable.
      if (ground(pu, pv) < waterLevel - WADE) return "Water too deep";
    }
    if ($("drive-trees").checked) {
      // Trees: trunk within the vehicle's rectangle grown by the trunk radius.
      const fx = Math.cos(heading), fz = Math.sin(heading);
      const L = spec.len / 2 + 0.35, Wd = spec.wid / 2 + 0.35;
      const hidden = T.hidden();
      const c0 = Math.floor((u - 6) / CELL), c1 = Math.floor((u + 6) / CELL), r0 = Math.floor((v - 6) / CELL), r1 = Math.floor((v + 6) / CELL);
      for (let r = Math.max(0, r0); r <= Math.min(rows - 1, r1); r++) for (let c = Math.max(0, c0); c <= Math.min(cols - 1, c1); c++) {
        const cell = r * cols + c;
        for (let k = treeStart[cell]; k < treeStart[cell + 1]; k++) {
          const t = treeIds[k];
          if (hidden && hidden[t]) continue;
          const du = T.u[t] - u, dv = T.v[t] - v;
          const a = du * fx + dv * fz, b = -du * fz + dv * fx;
          if (Math.abs(a) < L && Math.abs(b) < Wd) return "Tree";
        }
      }
    }
    return null;
  }
  // Nearest free spot to (u, v), searching outward in rings.
  function freeSpotNear(u, v, heading) {
    if (!blockedAt(u, v, heading) && ground(u, v) > waterLevel) return [u, v];
    for (let r = 3; r < 600; r += 3) {
      const n = Math.max(8, Math.round(r * 1.5));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, pu = u + Math.cos(a) * r, pv = v + Math.sin(a) * r;
        if (ground(pu, pv) > waterLevel + 0.2 && !blockedAt(pu, pv, heading)) return [pu, pv];
      }
    }
    return [u, v];
  }

  // ----------------------------------------------------------------------------------------------
  // Vehicle models (simple boxes and cylinders), built along +x with the wheels on y = 0.

  function buildVehicle(key) {
    const s = VEHICLES[key];
    model = null;
    if (key === "pickup") {
      // Detailed model (truck.js).
      model = buildPickup({ colour: s.colour });
      wheels = model.wheels;
      return model.group;
    }
    const g = new THREE.Group();
    const mat = (c) => new THREE.MeshLambertMaterial({ color: c });
    const body = mat(s.colour), dark = mat(0x1b1f24), metal = mat(0x8a8f94), tyre = mat(0x161616);
    const glass = new THREE.MeshLambertMaterial({ color: 0x9fc3d8, transparent: true, opacity: 0.35, depthWrite: false });
    // Parts around the driver are tagged "cab" and hidden in the driver camera so they don't block the view.
    const box = (w, h, d, m, x, y, z, cab = false) => {
      const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      o.position.set(x, y, z); o.castShadow = m !== glass; o.userData.cab = cab; g.add(o); return o;
    };
    const R = s.wheelR, base = R + s.clearance * 0.3;
    if (key === "pickup") {
      box(5.4, 0.55, 1.95, body, 0, base + 0.25, 0);          // chassis / lower body
      box(1.5, 0.45, 1.9, body, 1.9, base + 0.75, 0);          // hood
      box(1.8, 0.35, 1.9, body, 0.45, base + 0.7, 0, true);   // cab lower
      box(1.8, 0.55, 1.9, glass, 0.45, base + 1.15, 0, true);  // cab windows
      box(1.8, 0.08, 1.9, body, 0.45, base + 1.46, 0, true);   // cab roof
      box(2.2, 0.5, 1.9, body, -1.65, base + 0.75, 0);         // bed sides
      box(2.1, 0.1, 1.7, dark, -1.65, base + 0.55, 0);         // bed floor
      box(0.1, 0.25, 1.9, metal, 2.72, base + 0.2, 0);         // bumper
    } else if (key === "atv") {
      box(1.7, 0.4, 0.9, body, 0, base + 0.3, 0);
      box(0.6, 0.25, 1.1, dark, 0.55, base + 0.6, 0);          // front rack
      box(0.6, 0.25, 1.1, dark, -0.6, base + 0.6, 0);          // rear rack
      box(0.5, 0.25, 0.5, dark, -0.05, base + 0.6, 0);         // seat
      box(0.08, 0.08, 0.8, metal, 0.35, base + 0.95, 0);       // handlebars
      box(0.35, 0.7, 0.4, mat(0x34495e), -0.05, base + 1.05, 0, true); // rider
      box(0.25, 0.25, 0.25, mat(0xd8b48a), -0.05, base + 1.55, 0, true);
    } else {
      box(2.6, 0.9, 1.0, body, 0.6, base + 0.2, 0);            // engine
      box(1.4, 0.4, 1.6, body, -0.7, base + 0.35, 0);          // rear body / fenders
      box(1.3, 1.5, 1.4, glass, -0.7, base + 1.3, 0, true);    // cab glass
      box(1.4, 0.08, 1.5, body, -0.7, base + 2.1, 0, true);    // cab roof
      box(0.08, 0.6, 0.08, dark, 1.4, base + 0.95, 0.3);       // exhaust
    }
    wheels = [];
    const wx = s.wheelbase / 2, wz = s.track / 2;
    const front = key === "tractor" ? R * 0.6 : R, rear = R;
    for (const [x, z, r, isFront] of [[wx, -wz, front, true], [wx, wz, front, true], [-wx, -wz, rear, false], [-wx, wz, rear, false]]) {
      const pivot = new THREE.Group();
      pivot.position.set(x, r, z);
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(r, r, key === "atv" ? 0.3 : 0.35, 16).rotateX(Math.PI / 2), tyre);
      wheel.castShadow = true;
      const hub = new THREE.Mesh(new THREE.BoxGeometry(r * 0.9, r * 0.25, 0.37), metal); // shows the spin
      wheel.add(hub);
      pivot.add(wheel);
      g.add(pivot);
      wheels.push({ pivot, wheel, isFront, r });
    }
    return g;
  }
  function setVehicle(key) {
    spec = VEHICLES[key];
    if (vehicle) { scene.remove(vehicle); vehicle.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); }); }
    vehicle = buildVehicle(key);
    vehicle.visible = active;
    scene.add(vehicle);
    camDist = Math.max(6, spec.len * 2.2);
  }

  // ----------------------------------------------------------------------------------------------
  // Enter / exit

  function enter() {
    if (active) return;
    ctx.onEnter?.();
    document.activeElement?.blur?.();
    setVehicle($("drive-vehicle").value);
    plannedRings = ctx.plannedFootprints();
    plannedGrid = bucketRings(plannedRings);
    // Start at the centre of the view, facing the way the camera faces.
    const u = controls.target.x + W / 2, v = controls.target.z + H / 2;
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    car.heading = Math.atan2(dir.z, dir.x);
    [car.u, car.v] = freeSpotNear(u, v, car.heading);
    car.speed = 0; car.steer = 0; car.odo = 0; car.time = 0;
    car.y = ground(car.u, car.v);
    smoothUp.set(0, 1, 0);
    lookYaw = 0; lookPitch = 0; camMode = "chase";
    active = true;
    vehicle.visible = true;
    controls.enabled = false;
    savedNear = camera.near; savedFar = camera.far;
    camera.near = 0.1; camera.updateProjectionMatrix(); // see things close to the vehicle; far stays (sky dome)
    document.body.classList.add("driving");
    $("drive-hud").hidden = false;
    flash(`${spec.name}. W to drive, Esc to exit.`, 4000);
    placeCamera(1);
  }
  function exit() {
    if (!active) return;
    active = false;
    keys.clear();
    vehicle.visible = false;
    camera.near = savedNear; camera.far = savedFar; camera.updateProjectionMatrix();
    // Back to the map view, looking at where the vehicle stopped.
    const p = new THREE.Vector3(toX(car.u), car.y, toZ(car.v));
    controls.target.copy(p);
    camera.position.copy(p).add(new THREE.Vector3(-Math.cos(car.heading) * 60, 50, -Math.sin(car.heading) * 60));
    controls.enabled = true;
    controls.update();
    document.body.classList.remove("driving");
    $("drive-hud").hidden = true;
    ctx.onExit?.();
  }
  $("drive-btn").onclick = enter;
  $("drive-exit").onclick = exit;
  $("drive-vehicle").onchange = () => { if (active) { setVehicle($("drive-vehicle").value); vehicle.visible = true; } };

  function flash(text, ms = 1500) { message = text; messageUntil = performance.now() + ms; }

  // ----------------------------------------------------------------------------------------------
  // Input

  const DRIVE_KEYS = new Set(["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", " ", "c", "r", "escape", "shift"]);
  window.addEventListener("keydown", (e) => {
    if (!active) return;
    const k = e.key.toLowerCase();
    if (!DRIVE_KEYS.has(k) && k !== "m" && k !== "q" && k !== "e") return;
    // Capture phase, so map movement, the planner and the measure tool don't see these keys.
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    if (k === "escape") exit();
    else if (k === "c") cycleCamera();
    else if (k === "r") reset();
    else keys.add(k);
  }, true);
  window.addEventListener("keyup", (e) => { keys.delete(e.key.toLowerCase()); }, true);
  window.addEventListener("blur", () => keys.clear());

  function cycleCamera() {
    camMode = CAMERAS[(CAMERAS.indexOf(camMode) + 1) % CAMERAS.length];
    lookYaw = 0; lookPitch = 0;
    flash(`${CAMERA_NAMES[camMode]} camera`);
    placeCamera(1);
  }
  // R: put the vehicle back on its wheels at the nearest free spot, stopped.
  function reset() {
    [car.u, car.v] = freeSpotNear(car.u, car.v, car.heading);
    car.speed = 0;
    smoothUp.set(0, 1, 0);
    flash("Reset");
  }

  // Mouse: drag to look around the vehicle; it eases back behind you a few seconds after you let
  // go. Wheel zooms the chase camera.
  let dragFrom = null;
  renderer.domElement.addEventListener("pointerdown", (e) => { if (active) { dragFrom = [e.clientX, e.clientY]; renderer.domElement.setPointerCapture?.(e.pointerId); } });
  renderer.domElement.addEventListener("pointermove", (e) => {
    if (!active || !dragFrom) return;
    lookYaw -= (e.clientX - dragFrom[0]) * 0.005;
    lookPitch = Math.max(-0.6, Math.min(0.9, lookPitch + (e.clientY - dragFrom[1]) * 0.004));
    dragFrom = [e.clientX, e.clientY];
    lastLook = performance.now();
  });
  window.addEventListener("pointerup", () => { dragFrom = null; });
  renderer.domElement.addEventListener("wheel", (e) => {
    if (!active) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    camDist = Math.max(4, Math.min(80, camDist * (e.deltaY > 0 ? 1.12 : 1 / 1.12)));
  }, { capture: true, passive: false });
  renderer.domElement.addEventListener("contextmenu", (e) => { if (active) e.preventDefault(); });

  // Game controller (standard mapping).
  let padPrev = [];
  function readPad() {
    const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p && p.connected);
    if (!pad) return null;
    const b = (i) => pad.buttons[i]?.value ?? 0, pressed = (i) => !!pad.buttons[i]?.pressed;
    const edge = (i) => pressed(i) && !padPrev[i];
    if (edge(3)) cycleCamera();
    if (edge(2)) reset();
    if (edge(8)) exit();
    padPrev = pad.buttons.map((x) => x.pressed);
    const dead = (x) => (Math.abs(x) < 0.12 ? 0 : x);
    const lx = dead(pad.axes[2] ?? 0), ly = dead(pad.axes[3] ?? 0);
    if (lx || ly) { lookYaw -= lx * 0.04; lookPitch = Math.max(-0.6, Math.min(0.9, lookPitch + ly * 0.03)); lastLook = performance.now(); }
    return { throttle: b(7), brake: b(6), steer: dead(pad.axes[0] ?? 0), handbrake: pressed(0) };
  }

  // ----------------------------------------------------------------------------------------------
  // Simulation

  let surface = "", roadNow = null, gradeNow = 0, rollNow = 0;
  function update(dt) {
    if (!active) return;
    dt = Math.min(dt, 0.05);
    const pad = readPad();
    const up = keys.has("w") || keys.has("arrowup"), down = keys.has("s") || keys.has("arrowdown");
    const left = keys.has("a") || keys.has("arrowleft"), right = keys.has("d") || keys.has("arrowright");
    let throttle = up ? 1 : 0, brake = down ? 1 : 0;
    let steerIn = (right ? 1 : 0) - (left ? 1 : 0);
    let handbrake = keys.has(" ");
    if (pad) {
      throttle = Math.max(throttle, pad.throttle); brake = Math.max(brake, pad.brake);
      if (pad.steer) steerIn = pad.steer;
      handbrake ||= pad.handbrake;
    }
    // Keyboard steering eases in and re-centres by itself.
    const steerRate = steerIn ? 2.5 : 4;
    car.steer += Math.max(-steerRate * dt, Math.min(steerRate * dt, steerIn - car.steer));

    // Ground under the wheels: slope along and across the vehicle.
    const fx = Math.cos(car.heading), fz = Math.sin(car.heading), rx = -fz, rz = fx;
    const hb = spec.wheelbase / 2, ht = spec.track / 2;
    const h = (a, b) => Math.max(ground(car.u + fx * a + rx * b, car.v + fz * a + rz * b), waterLevel - WADE);
    const hFL = h(hb, -ht), hFR = h(hb, ht), hRL = h(-hb, -ht), hRR = h(-hb, ht);
    const grade = ((hFL + hFR) - (hRL + hRR)) / 2 / spec.wheelbase;
    const roll = ((hFR + hRR) - (hFL + hRL)) / 2 / spec.track;
    gradeNow = grade; rollNow = roll;

    // Surface and top speed.
    roadNow = roadAt(car.u, car.v);
    const wading = waterLevel - ground(car.u, car.v) > 0.05;
    surface = wading ? "Shallow water" : roadNow ? (roadNow.paved ? "Paved road" : "Gravel road") : "Off-road";
    let top = (roadNow ? (roadNow.paved ? spec.road : spec.road * 0.7) : spec.offroad) / 3.6;
    if (wading) top = Math.min(top, 8 / 3.6);
    if (handbrake) top = 0;

    // Forces along the direction of travel (m/s²).
    const slopeAngle = Math.atan(grade);
    const climbable = Math.atan(spec.climb);
    const gF = -G * Math.sin(slopeAngle);               // gravity along the vehicle
    let a = gF;
    // Driving in direction d: the engine's own acceleration, plus enough pull to cancel gravity on
    // climbs up to the vehicle's limit. Past the limit it can't make headway and rolls back.
    const maxHold = G * Math.sin(climbable);
    const drive = (d, power) => {
      if (gF * d < 0 && Math.abs(gF) > maxHold) { // too steep: the wheels just spin
        if (performance.now() > messageUntil) flash(`Too steep for the ${spec.name.toLowerCase()}`);
        return;
      }
      a += d * power;
      if (gF * d < 0) a += d * Math.abs(gF);
    };
    if (throttle > 0) {
      if (car.speed < -0.5) a += spec.brake * throttle; // moving backwards: W brakes first
      else drive(1, throttle * spec.accel);
    } else if (brake > 0) {
      if (car.speed > 0.5) a -= brake * spec.brake;     // moving forwards: S brakes first
      else drive(-1, brake * spec.accel * 0.6);         // then reverses
    }
    // Rolling resistance and air drag; parked on a slope within the climbing limit, it holds still.
    const rolling = 0.4 + 0.0015 * car.speed * car.speed;
    if (Math.abs(car.speed) > 0.05) a -= Math.sign(car.speed) * rolling;
    if (!throttle && !brake && Math.abs(slopeAngle) <= climbable && Math.abs(car.speed) < 0.6) { a = 0; car.speed *= 0.8; }
    if (handbrake) a -= Math.sign(car.speed) * spec.brake * 1.2;
    let speed = car.speed + a * dt;
    if (handbrake && Math.abs(speed) < 0.3) speed = 0;
    // Over the speed limit for this surface: ease down to it.
    if (speed > top) speed = Math.max(top, speed - 6 * dt);
    const reverseTop = Math.min(top, 20 / 3.6);         // reverse tops out at 20 km/h
    if (speed < -reverseTop) speed = Math.min(-reverseTop, speed + 6 * dt);

    // Steering: bicycle model, with less lock at speed.
    const lock = THREE.MathUtils.degToRad(35) / (1 + Math.abs(speed) / 12);
    const yawRate = (speed / spec.wheelbase) * Math.tan(car.steer * lock);
    const heading = car.heading + yawRate * dt;
    const nu = car.u + Math.cos(heading) * speed * dt, nv = car.v + Math.sin(heading) * speed * dt;

    const hit = Math.abs(speed) > 0.01 ? blockedAt(nu, nv, heading) : null;
    if (hit) {
      if (Math.abs(car.speed) > 2) flash(`Bump: ${hit.toLowerCase()}`);
      else if (performance.now() > messageUntil) flash(hit === "Water too deep" ? "Water too deep to drive through" : `Blocked: ${hit.toLowerCase()}`);
      car.speed = -car.speed * 0.2;
      // Still allow turning on the spot-ish when nudged against something.
      if (!blockedAt(car.u, car.v, heading)) car.heading = heading;
    } else {
      car.odo += Math.hypot(nu - car.u, nv - car.v);
      car.u = nu; car.v = nv; car.heading = heading; car.speed = speed;
    }
    car.time += dt;

    // Pose: height from the wheels, body tilted to the ground (smoothed so it doesn't jitter).
    const fx2 = Math.cos(car.heading), fz2 = Math.sin(car.heading);
    const f3 = new THREE.Vector3(fx2 * spec.wheelbase, (hFL + hFR - hRL - hRR) / 2, fz2 * spec.wheelbase).normalize();
    const r3 = new THREE.Vector3(-fz2 * spec.track, (hFR + hRR - hFL - hRL) / 2, fx2 * spec.track).normalize();
    const upNow = new THREE.Vector3().crossVectors(r3, f3).normalize();
    if (upNow.y < 0) upNow.negate();
    smoothUp.lerp(upNow, 1 - Math.exp(-dt * 10)).normalize();
    const targetY = (hFL + hFR + hRL + hRR) / 4;
    car.y += (targetY - car.y) * (1 - Math.exp(-dt * 15));
    const fwd = new THREE.Vector3(fx2, 0, fz2);
    fwd.addScaledVector(smoothUp, -fwd.dot(smoothUp)).normalize();
    const side = new THREE.Vector3().crossVectors(fwd, smoothUp).normalize();
    vehicle.matrixAutoUpdate = true;
    vehicle.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(fwd, smoothUp, side));
    vehicle.position.set(toX(car.u), car.y, toZ(car.v));
    for (const w of wheels) {
      w.wheel.rotation.z -= (car.speed * dt) / w.r;
      if (w.isFront) w.pivot.rotation.y = -car.steer * lock;
    }
    if (model) {
      model.setSteer(car.steer);
      const braking = handbrake || (brake > 0 && car.speed > 0.3) || (throttle > 0 && car.speed < -0.3);
      model.setLights({ brake: braking, reverse: car.speed < -0.2 });
    }

    // Keep the map's systems (terrain detail, trees, shadows) centred on the vehicle.
    controls.target.set(toX(car.u), car.y, toZ(car.v));
    placeCamera(1 - Math.exp(-dt * 6));
    updateHud();
  }

  // ----------------------------------------------------------------------------------------------
  // Camera

  const camPos = new THREE.Vector3(), lookAt = new THREE.Vector3();
  function placeCamera(blend) {
    vehicle.traverse((o) => { if (o.userData.cab) o.visible = camMode !== "driver"; });
    if (model) model.setDriverView(camMode === "driver");
    const p = new THREE.Vector3(toX(car.u), car.y, toZ(car.v));
    // Look-around eases back behind the vehicle 2.5 s after the last drag.
    if (!dragFrom && performance.now() - lastLook > 2500) { lookYaw *= 0.93; lookPitch *= 0.93; }
    const yaw = car.heading + lookYaw;
    if (camMode === "chase") {
      const pitch = 0.32 + lookPitch;
      camPos.set(p.x - Math.cos(yaw) * Math.cos(pitch) * camDist, p.y + 1.2 + Math.sin(pitch) * camDist, p.z - Math.sin(yaw) * Math.cos(pitch) * camDist);
      const g = Math.max(ground(camPos.x + W / 2, camPos.z + H / 2), waterLevel) + 0.8;
      if (camPos.y < g) camPos.y = g;
      camera.position.lerp(camPos, blend);
      lookAt.set(p.x, p.y + 1.3, p.z);
      camera.lookAt(lookAt);
    } else if (camMode === "driver") {
      const eye = spec === VEHICLES.atv ? 1.6 : spec === VEHICLES.tractor ? 2.4 : 1.82;
      const back = spec === VEHICLES.pickup ? 0.05 : spec === VEHICLES.tractor ? -0.7 : -0.1;
      const off = new THREE.Vector3(back, eye, spec === VEHICLES.atv ? 0 : -0.4).applyQuaternion(vehicle.quaternion);
      camera.position.copy(p).add(off);
      const dir = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
      const fwdTilt = new THREE.Vector3(1, 0, 0).applyQuaternion(vehicle.quaternion);
      dir.y = fwdTilt.y - lookPitch * 0.8;
      camera.lookAt(camera.position.clone().add(dir));
    } else {
      camPos.set(p.x - Math.cos(yaw) * 1, p.y + 60 + camDist * 2, p.z - Math.sin(yaw) * 1);
      camera.position.lerp(camPos, blend);
      camera.up.set(Math.cos(yaw), 0, Math.sin(yaw));
      camera.lookAt(p);
      camera.up.set(0, 1, 0);
    }
  }

  // ----------------------------------------------------------------------------------------------
  // HUD

  const compass = (deg) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(deg / 45) % 8];
  function updateHud() {
    const kmh = Math.abs(car.speed) * 3.6;
    const bearing = ((Math.atan2(Math.cos(car.heading), -Math.sin(car.heading)) * 180) / Math.PI + 360) % 360;
    $("drive-speed").textContent = Math.round(kmh);
    $("drive-gear").textContent = car.speed < -0.3 ? "R" : kmh < 0.5 ? "P" : "D";
    const road = roadNow ? `${roadNow.name ?? "Road"}${roadNow.speed ? ` · limit ${roadNow.speed} km/h` : ""}` : surface;
    $("drive-road").textContent = road;
    const climbPct = Math.round(gradeNow * 100), tilt = Math.round(Math.atan(Math.abs(rollNow)) * 180 / Math.PI);
    const steep = Math.abs(gradeNow) > spec.climb * 0.85;
    $("drive-info").innerHTML =
      `<span class="${steep ? "warn" : ""}">Slope ${climbPct > 0 ? "+" : ""}${climbPct}%</span> · ` +
      `<span class="${tilt > 20 ? "warn" : ""}">Tilt ${tilt}°</span> · ` +
      `Heading ${Math.round(bearing)}° ${compass(bearing)} · ` +
      `Trip ${(car.odo / 1000).toFixed(2)} km, ${Math.floor(car.time / 60)}:${String(Math.floor(car.time % 60)).padStart(2, "0")} · ` +
      `Elevation ${car.y.toFixed(0)} m · ${CAMERA_NAMES[camMode]} camera`;
    const msgOn = performance.now() < messageUntil;
    $("drive-msg").hidden = !msgOn;
    if (msgOn) $("drive-msg").textContent = message;
  }

  setVehicle("pickup");
  return {
    get active() { return active; },
    update, enter, exit,
    // For tests and the console.
    get state() { return { ...car, surface, camMode, grade: gradeNow, vehicle: spec.name, message: performance.now() < messageUntil ? message : "" }; },
    teleport(u, v, heading) { car.u = u; car.v = v; car.heading = heading; car.speed = 0; car.y = ground(u, v); },
    blockedAt, ground,
  };
}
