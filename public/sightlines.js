// Sun hours and line of sight at a spot the user clicks.
//
// Both work on a "top surface" grid (2 m, like the terrain): the ground, raised to the canopy height
// of each tree that is still standing (planner clearings count) and to the roof height of each
// existing building. Trees count as solid all year; in reality bare hardwoods let some winter sun
// through, so winter shade under hardwoods is overstated.
//
// Sun hours: from sunrise to sunset in 10-minute steps, a ray from the spot toward the sun is walked
// across the surface; any point above the ray means shade at that time.
// Line of sight: rays fan out from the eye in all directions, tracking the steepest angle seen so far;
// ground further out is visible if a person standing there (1.7 m) rises above that angle. Seeing is
// two-way, so the lit area is also where someone could see the spot from.
import { solarPosition, sunTimes, dayLabel, fmtHours } from "./sun.js";

const TARGET_H = 1.7;     // height of a person being seen, m
const SIGHT_RADIUS = 1500; // m
const OUT_CELL = 4;        // line-of-sight result grid, m

export function initSightlines({ THREE, scene, $, W, H, toX, toZ, heightAt: groundAt, waterLevel, terrainCm, TC, TR, TSTEP, lat, trees, buildingData, getDay, onPickChange }) {
  // Ground or the river surface, whichever is higher (the terrain under the river is pushed down).
  const heightAt = (u, v) => Math.max(groundAt(u, v), waterLevel);
  // ---------------------------------------------------------------------------------------------
  // Top surface (cm above sea level), rebuilt when the set of standing trees changes.
  let surface = null, surfaceFor = null;
  function getSurface() {
    const hidden = trees.hidden();
    if (surface && surfaceFor === hidden) return surface;
    const s = new Uint16Array(terrainCm);
    const raise = (i, j, cm) => { if (i >= 0 && j >= 0 && i < TC && j < TR) { const k = j * TC + i; if (s[k] < cm) s[k] = cm; } };
    for (let t = 0; t < trees.count; t++) {
      if (hidden && hidden[t]) continue;
      const top = Math.round((trees.ground[t] + trees.h[t]) * 100);
      // Solid core of the crown (cones taper, so not the full radius).
      const r = Math.max(1, trees.crown[t] * 0.7);
      const ci = trees.u[t] / TSTEP, cj = trees.v[t] / TSTEP, rc = r / TSTEP;
      for (let j = Math.floor(cj - rc); j <= Math.ceil(cj + rc); j++) {
        for (let i = Math.floor(ci - rc); i <= Math.ceil(ci + rc); i++) {
          if ((i - ci) ** 2 + (j - cj) ** 2 <= rc * rc + 0.25) raise(i, j, top);
        }
      }
    }
    for (const b of buildingData) {
      if (!b.fp) continue;
      const top = Math.round(((b.eave + b.ridge) / 2) * 100);
      const us = b.fp.map((p) => p[0]), vs = b.fp.map((p) => p[1]);
      for (let j = Math.floor(Math.min(...vs) / TSTEP); j <= Math.ceil(Math.max(...vs) / TSTEP); j++) {
        for (let i = Math.floor(Math.min(...us) / TSTEP); i <= Math.ceil(Math.max(...us) / TSTEP); i++) {
          if (inRing(i * TSTEP, j * TSTEP, b.fp)) raise(i, j, top);
        }
      }
    }
    surface = s; surfaceFor = hidden;
    return s;
  }
  const inRing = (u, v, ring) => {
    let inside = false;
    for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
      const [ua, va] = ring[a], [ub, vb] = ring[b];
      if (va > v !== vb > v && u < ((ub - ua) * (v - va)) / (vb - va) + ua) inside = !inside;
    }
    return inside;
  };
  // Nearest-cell lookup in metres (bilinear isn't worth it at 2 m).
  const top = (s, u, v) => {
    const i = Math.round(u / TSTEP), j = Math.round(v / TSTEP);
    return i < 0 || j < 0 || i >= TC || j >= TR ? -1e9 : s[j * TC + i] / 100;
  };
  let maxTop = 0;
  const surfaceMax = (s) => { let m = 0; for (let k = 0; k < s.length; k += 7) if (s[k] > m) m = s[k]; return m / 100 + 5; };

  // ---------------------------------------------------------------------------------------------
  // Sun hours at (u, v), the point eyeH above the ground.
  function sunHoursAt(u, v, day, eyeH) {
    const s = getSurface();
    maxTop = maxTop || surfaceMax(s);
    const z0 = heightAt(u, v) + eyeH;
    const { rise, set, length } = sunTimes(lat, day);
    const STEP = 1 / 6, steps = [];
    let sunny = 0;
    for (let t = rise + STEP / 2; t < set; t += STEP) {
      const { el, az } = solarPosition(lat, day, t);
      let lit = el > 0;
      if (lit) {
        const du = Math.sin(az), dv = -Math.cos(az), rise1 = Math.tan(el);
        // Walk 2 m steps; skip ahead once the ray is above the highest point on the map.
        for (let d = 2; d < 4000; d += d < 200 ? 1 : 2) {
          const z = z0 + d * rise1;
          if (z > maxTop) break;
          if (top(s, u + du * d, v + dv * d) > z) { lit = false; break; }
        }
      }
      steps.push(lit);
      if (lit) sunny += STEP;
    }
    return { sunny, daylight: length, rise, set, steps };
  }

  // ---------------------------------------------------------------------------------------------
  // Line of sight from (u, v): Uint8 grid (OUT_CELL m) of what can be seen, centred on the spot.
  function viewshed(u, v, eyeH) {
    const s = getSurface();
    const z0 = heightAt(u, v) + eyeH;
    const n = Math.ceil((2 * SIGHT_RADIUS) / OUT_CELL);
    const grid = new Uint8Array(n * n);
    const u0 = u - SIGHT_RADIUS, v0 = v - SIGHT_RADIUS;
    const RAYS = 2880;
    let seenCells = 0;
    for (let r = 0; r < RAYS; r++) {
      const a = (r / RAYS) * Math.PI * 2, du = Math.cos(a), dv = Math.sin(a);
      let maxSlope = -Infinity;
      for (let d = 2; d <= SIGHT_RADIUS; d += 2) {
        const pu = u + du * d, pv = v + dv * d;
        if (pu < 0 || pv < 0 || pu >= W || pv >= H) break;
        const ground = heightAt(pu, pv);
        const target = (ground + TARGET_H - z0) / d;
        if (target >= maxSlope) {
          const gi = Math.floor((pu - u0) / OUT_CELL), gj = Math.floor((pv - v0) / OUT_CELL);
          if (gi >= 0 && gj >= 0 && gi < n && gj < n && !grid[gj * n + gi]) { grid[gj * n + gi] = 1; seenCells++; }
        }
        const slope = (top(s, pu, pv) - z0) / d;
        if (slope > maxSlope) maxSlope = slope;
      }
    }
    return { grid, n, u0, v0, areaHa: (seenCells * OUT_CELL * OUT_CELL) / 10000 };
  }

  // ---------------------------------------------------------------------------------------------
  // Drawing: a marker at the spot and, for line of sight, a tinted sheet draped over what's visible.
  let marker = null, sheet = null;
  const markerMat = new THREE.MeshBasicMaterial({ color: 0xff7043, depthTest: false, transparent: true });
  function clearDrawing() {
    if (marker) { scene.remove(marker); marker.geometry.dispose(); marker = null; }
    if (sheet) { scene.remove(sheet); sheet.geometry.dispose(); sheet.material.map.dispose(); sheet.material.dispose(); sheet = null; }
  }
  function placeMarker(u, v, eyeH) {
    const g = new THREE.CylinderGeometry(0.6, 0.6, eyeH + 0.5, 12);
    g.translate(0, (eyeH + 0.5) / 2, 0);
    marker = new THREE.Mesh(g, markerMat);
    marker.position.set(toX(u), heightAt(u, v), toZ(v));
    marker.renderOrder = 12;
    scene.add(marker);
  }
  function drawViewshed(vs) {
    const { grid, n, u0, v0 } = vs;
    const data = new Uint8Array(n * n * 4);
    for (let k = 0; k < n * n; k++) {
      if (grid[k]) { data[k * 4] = 255; data[k * 4 + 1] = 196; data[k * 4 + 2] = 0; data[k * 4 + 3] = 120; }
    }
    const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    // Draped grid every 4 m, a little above the ground.
    const m = Math.ceil(n / 2) + 1, step = (n * OUT_CELL) / (m - 1);
    const pos = new Float32Array(m * m * 3), uv = new Float32Array(m * m * 2), idx = [];
    for (let j = 0; j < m; j++) {
      for (let i = 0; i < m; i++) {
        const pu = u0 + i * step, pv = v0 + j * step, k = j * m + i;
        pos[k * 3] = toX(pu); pos[k * 3 + 1] = heightAt(Math.min(W - 1, Math.max(0, pu)), Math.min(H - 1, Math.max(0, pv))) + 0.6; pos[k * 3 + 2] = toZ(pv);
        uv[k * 2] = i / (m - 1); uv[k * 2 + 1] = j / (m - 1);
        if (i < m - 1 && j < m - 1) idx.push(k, k + m, k + 1, k + 1, k + m, k + m + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    tex.flipY = false;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    sheet = new THREE.Mesh(g, mat);
    sheet.renderOrder = 5;
    sheet.raycast = () => {};
    scene.add(sheet);
  }

  // ---------------------------------------------------------------------------------------------
  // UI: pick a tool, click a spot.
  let mode = null; // "sun" | "sight" | null
  const info = $("sight-info");
  const card = info.closest(".card"); // the right-hand card; its title follows the tool
  function setMode(m) {
    mode = m;
    if (m && card) card.dataset.mode = m;
    $("sun-btn").classList.toggle("active", m === "sun");
    $("sight-btn").classList.toggle("active", m === "sight");
    document.body.style.cursor = m ? "crosshair" : "";
    if (m) {
      info.hidden = false;
      info.innerHTML = m === "sun"
        ? "Click a spot to see how many hours of direct sun it gets. Right-click or Esc to stop."
        : "Click a spot to see what can be seen from it (and who could see it). Right-click or Esc to stop.";
    }
    onPickChange?.(!!m);
  }
  $("sun-btn").onclick = () => setMode(mode === "sun" ? null : "sun");
  $("sight-btn").onclick = () => setMode(mode === "sight" ? null : "sight");
  $("sight-clear").onclick = () => { clearDrawing(); setMode(null); info.hidden = true; };
  const eye = () => +$("sight-eye").value;

  function sunBar(steps) {
    return `<div class="sunbar">${steps.map((l) => `<i class="${l ? "on" : ""}"></i>`).join("")}</div>`;
  }
  function handleClick(hit) {
    if (!hit) return;
    const u = hit.point.x + W / 2, v = hit.point.z + H / 2;
    clearDrawing();
    const e = eye();
    placeMarker(u, v, e);
    if (mode === "sun") {
      const day = getDay();
      const days = [[day, dayLabel(day)], [172, "Jun 21"], [355, "Dec 21"]];
      const rows = days.map(([d, label], k) => {
        const r = sunHoursAt(u, v, d, Math.max(0.5, e));
        return `<div><b>${label}</b>: ${r.sunny.toFixed(1)} h of sun of ${r.daylight.toFixed(1)} h daylight` +
          (k === 0 ? `${sunBar(r.steps)}<span class="sub">${fmtHours(r.rise)} to ${fmtHours(r.set)} (sun time). Orange = direct sun.</span>` : "") + `</div>`;
      });
      info.innerHTML = rows.join("") + `<div class="sub">Trees count as solid all year. Bare hardwoods let some winter sun through.</div>`;
    } else if (mode === "sight") {
      const vs = viewshed(u, v, e);
      drawViewshed(vs);
      info.innerHTML = `Yellow ground can be seen from here by someone ${e} m up, out to ${SIGHT_RADIUS / 1000} km: <b>${vs.areaHa.toFixed(0)} ha</b>.` +
        `<div class="sub">It works both ways: a person standing on yellow ground could see this spot. Trees and buildings block the view.</div>`;
    }
    info.hidden = false;
  }
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && mode) setMode(null); });
  return {
    get picking() { return !!mode; },
    handleClick,
    cancel: () => setMode(null),
    sunHoursAt, viewshed,
  };
}
