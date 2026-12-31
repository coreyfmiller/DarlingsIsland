// Distance measuring tool. Click points on the map to lay out a line; the panel shows each leg,
// the total straight-line (map) distance, the distance walked over the ground, and the climb.
// Works in normal view and in edit mode. Map coordinates are metres (EPSG:2953), so distances
// are true ground distances, not screen distances.

export function initMeasure({ THREE, scene, renderer, $, W, H, heightAt, waterLevel, pick }) {
  const points = []; // THREE.Vector3 in world coordinates
  let active = false;
  let finished = false;
  let cursor = null; // live end point under the mouse
  let lastMove = 0;

  const ground = (x, z) => Math.max(heightAt(x + W / 2, z + H / 2), waterLevel);
  // A point counts as "on a roof" when it is well above the terrain under it.
  const raised = (p) => p.y > ground(p.x, p.z) + 2;

  // Drawn on top of everything so trees and hills don't hide it.
  const onTop = { depthTest: false, depthWrite: false, transparent: true };
  const lineMat = new THREE.LineBasicMaterial({ color: 0xffe14d, ...onTop });
  const liveMat = new THREE.LineBasicMaterial({ color: 0xffffff, opacity: 0.8, ...onTop });
  const dotMat = new THREE.PointsMaterial({ color: 0xffe14d, size: 9, sizeAttenuation: false, ...onTop });
  const line = new THREE.Line(new THREE.BufferGeometry(), lineMat);
  const live = new THREE.Line(new THREE.BufferGeometry(), liveMat);
  const dots = new THREE.Points(new THREE.BufferGeometry(), dotMat);
  for (const o of [line, live, dots]) { o.renderOrder = 10; o.frustumCulled = false; scene.add(o); }

  // Vertices for one leg. Ground-to-ground legs follow the terrain so the line lies on the hills;
  // a leg that starts or ends on a roof is drawn straight.
  function legVertices(a, b, out) {
    const n = raised(a) || raised(b) ? 1 : Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 2));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      const y = i === 0 ? a.y : i === n ? b.y : ground(x, z);
      out.push(x, y + 0.4, z);
    }
  }
  function setLine(obj, pts) {
    const v = [];
    for (let i = 1; i < pts.length; i++) legVertices(pts[i - 1], pts[i], v);
    obj.geometry.dispose();
    obj.geometry = new THREE.BufferGeometry();
    obj.geometry.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
  }

  // Leg measurements: map distance, distance over the ground (terrain sampled every metre), climb.
  function legStats(a, b) {
    const flat = Math.hypot(b.x - a.x, b.z - a.z);
    let overGround = 0;
    if (raised(a) || raised(b)) overGround = a.distanceTo(b);
    else {
      const n = Math.max(1, Math.ceil(flat));
      let px = a.x, pz = a.z, py = ground(a.x, a.z);
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t, y = ground(x, z);
        overGround += Math.hypot(x - px, z - pz, y - py);
        px = x; pz = z; py = y;
      }
    }
    return { flat, overGround, rise: b.y - a.y };
  }

  const fmt = (m) => m >= 1000
    ? `${(m / 1000).toFixed(2)} km (${(m / 1609.344).toFixed(2)} mi)`
    : `${m.toFixed(m < 100 ? 1 : 0)} m (${Math.round(m * 3.28084).toLocaleString()} ft)`;
  const fmtRise = (m) => `${m >= 0 ? "+" : "−"}${Math.abs(m).toFixed(1)} m`;

  function totals(pts) {
    let flat = 0, overGround = 0;
    for (let i = 1; i < pts.length; i++) { const s = legStats(pts[i - 1], pts[i]); flat += s.flat; overGround += s.overGround; }
    return { flat, overGround };
  }

  function updatePanel() {
    const info = $("measure-info");
    info.hidden = !active && points.length === 0;
    if (info.hidden) return;
    if (points.length === 0) { info.innerHTML = `<div class="sub">Click the map to start measuring.</div>`; return; }
    const t = totals(points);
    const legs = [];
    for (let i = 1; i < points.length; i++) {
      const s = legStats(points[i - 1], points[i]);
      legs.push(`<li>${fmt(s.flat)} <span class="sub">${fmtRise(s.rise)}</span></li>`);
    }
    const first = points[0], last = points[points.length - 1];
    info.innerHTML =
      `<div>Distance: <b>${fmt(t.flat)}</b></div>` +
      (points.length > 1
        ? `<div class="sub">Over the ground: ${fmt(t.overGround)} · Height change: ${fmtRise(last.y - first.y)}</div>`
        : "") +
      (legs.length > 1 ? `<ol class="legs">${legs.slice(-8).join("")}</ol>` + (legs.length > 8 ? `<div class="sub">(last 8 of ${legs.length} legs)</div>` : "") : "") +
      `<div class="sub">${finished ? "Finished. Click to start a new line." : "Double-click or Enter to finish. Backspace removes the last point. Esc clears. Right-click cancels."}</div>` +
      `<div class="row"><button id="measure-undo">Undo point</button><button id="measure-clear">Clear</button></div>`;
    $("measure-undo").onclick = removeLast;
    $("measure-clear").onclick = clear;
  }

  function redraw() {
    setLine(line, points);
    const v = [];
    for (const p of points) v.push(p.x, p.y + 0.4, p.z);
    dots.geometry.dispose();
    dots.geometry = new THREE.BufferGeometry();
    dots.geometry.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    updateLive();
    updatePanel();
  }

  const tip = $("measure-tip");
  function updateLive(e) {
    const show = active && !finished && points.length > 0 && cursor;
    live.visible = !!show;
    if (!show) { tip.hidden = true; return; }
    const last = points[points.length - 1];
    setLine(live, [last, cursor]);
    if (e) {
      const leg = legStats(last, cursor);
      tip.hidden = false;
      tip.style.left = `${e.clientX + 16}px`;
      tip.style.top = `${e.clientY + 12}px`;
      tip.innerHTML = `${fmt(leg.flat)}` + (points.length > 1 ? `<br><span class="sub">total ${fmt(totals(points).flat + leg.flat)}</span>` : "");
    }
  }

  function addPoint(p) {
    if (finished) { points.length = 0; finished = false; }
    points.push(p);
    redraw();
  }
  function removeLast() {
    if (finished) finished = false;
    points.pop();
    redraw();
  }
  function clear() {
    points.length = 0;
    finished = false;
    redraw();
  }
  function finish() {
    if (points.length < 2) return;
    finished = true;
    redraw();
  }

  function setActive(on) {
    active = on;
    $("measure-btn").classList.toggle("active", on);
    renderer.domElement.style.cursor = on ? "crosshair" : "";
    if (!on) { cursor = null; finished = points.length > 1; }
    redraw();
  }
  $("measure-btn").onclick = () => setActive(!active);

  window.addEventListener("keydown", (e) => {
    if (e.target.matches("input, select, textarea") || e.ctrlKey || e.metaKey) return;
    if (document.body.classList.contains("driving")) return; // drive mode owns the keyboard
    const k = e.key.toLowerCase();
    if (k === "m") { setActive(!active); return; }
    if (!active) return;
    // Capture phase: these keys belong to the measure tool while it's on, not the planner.
    if (k === "escape") { points.length ? clear() : setActive(false); }
    else if (k === "backspace") { if (points.length) removeLast(); }
    else if (k === "enter") finish();
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  renderer.domElement.addEventListener("dblclick", () => {
    if (!active) return;
    // The two clicks of a double-click have each added a point; drop the duplicate.
    if (points.length > 1 && points[points.length - 1].distanceTo(points[points.length - 2]) < 0.5) points.pop();
    finish();
  });

  return {
    get active() { return active; },
    // Discard the line and turn the tool off.
    cancel() { points.length = 0; setActive(false); },
    handleClick(e) {
      const hit = pick(e);
      if (hit) addPoint(hit.point.clone());
    },
    handleMove(e) {
      if (!active) return;
      const now = performance.now();
      if (now - lastMove < 40) return; // raycasting the terrain on every mouse event is wasteful
      lastMove = now;
      const hit = pick(e);
      cursor = hit ? hit.point.clone() : null;
      updateLive(e);
    },
    // For tests.
    get points() { return points.map((p) => p.toArray()); },
  };
}
