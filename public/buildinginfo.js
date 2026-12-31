// Building info and the "flag this building" list.
//
// Clicking a building on the map shows GeoNB's building ID, where it is, and the size and height the
// model gave it, with a button to copy that as text. Buildings that look wrong can be flagged with a
// short note. Flags are kept in the browser (localStorage) and can be copied or saved as a file to
// send back, so each problem building can be found again exactly.
const STORE = "darlings.flags";
export function initBuildingInfo({ THREE, scene, $, buildingData, toX, toZ, lonLatFromWorld, parcelAt }) {
  const box = $("building-info");
  const lineMat = new THREE.LineBasicMaterial({ color: 0x40c4ff, depthTest: false, transparent: true });
  let outline = null, current = -1;
  let flags = [];
  try { flags = JSON.parse(localStorage.getItem(STORE) ?? "[]"); } catch { flags = []; }
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(flags)); } catch { /* storage full: Save file still works */ } };

  const centre = (b) => {
    let u = 0, v = 0;
    for (const [x, y] of b.fp) { u += x; v += y; }
    return [u / b.fp.length, v / b.fp.length];
  };
  function describe(i) {
    const b = buildingData[i];
    const [u, v] = centre(b);
    const [lon, lat] = lonLatFromWorld(toX(u), toZ(v));
    const p = parcelAt(u, v);
    const wall = b.eave - b.ground, top = b.ridge - b.ground;
    const storeys = Math.max(1, Math.round((wall - 0.3) / 2.9));
    const roof = b.type === "gable" ? "gable roof" : b.type === "hip" ? "hipped roof" : "flat roof";
    return {
      id: b.id, lat: +lat.toFixed(5), lon: +lon.toFixed(5), pid: p?.pid ?? null, area: b.area,
      text: `Building ${b.id} at ${lat.toFixed(5)}, ${lon.toFixed(5)}${p ? ` (PID ${p.pid})` : ""}: ${b.area} m², ` +
        `${roof}, walls ${wall.toFixed(1)} m, top ${top.toFixed(1)} m, drawn as about ${storeys} storey${storeys > 1 ? "s" : ""}`,
      storeys, wall, top, roof,
    };
  }
  async function copy(text, btn) {
    try { await navigator.clipboard.writeText(text); }
    catch {
      // Clipboard API needs a secure context or permission; fall back to a selected text box.
      const t = document.createElement("textarea");
      t.value = text; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove();
    }
    const was = btn.textContent;
    btn.textContent = "Copied";
    setTimeout(() => (btn.textContent = was), 1200);
  }
  function clearOutline() {
    if (outline) { scene.remove(outline); outline.geometry.dispose(); outline = null; }
  }
  function show(i) {
    clearOutline();
    current = i;
    if (i < 0 || !buildingData[i]?.fp) { box.hidden = true; renderFlags(); return; }
    const b = buildingData[i], d = describe(i);
    // Outline at the ground and the eaves.
    const pts = [];
    for (const y of [b.ground + 0.2, b.eave + 0.15]) {
      for (let k = 0; k < b.fp.length; k++) {
        const [u0, v0] = b.fp[k], [u1, v1] = b.fp[(k + 1) % b.fp.length];
        pts.push(toX(u0), y, toZ(v0), toX(u1), y, toZ(v1));
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    outline = new THREE.LineSegments(g, lineMat);
    outline.renderOrder = 11;
    scene.add(outline);
    const flagged = flags.find((f) => f.id === b.id);
    box.hidden = false;
    box.innerHTML = `
      <div class="bid">Building ${b.id}</div>
      ${d.lat}, ${d.lon}${d.pid ? ` &middot; PID ${d.pid}` : ""}<br>
      ${b.area} m² &middot; ${d.roof}<br>
      Walls ${d.wall.toFixed(1)} m, top ${d.top.toFixed(1)} m (about ${d.storeys} storey${d.storeys > 1 ? "s" : ""})
      <div class="row"><button id="bi-copy">Copy details</button><button id="bi-flag">${flagged ? "Edit flag" : "Flag as wrong"}</button></div>
      <div id="bi-flag-form" hidden>
        <input id="bi-note" maxlength="200" placeholder="What's wrong? e.g. 1-storey shed" />
        <div class="row"><button id="bi-save">Save flag</button>${flagged ? `<button id="bi-unflag">Remove flag</button>` : ""}</div>
      </div>`;
    $("bi-copy").onclick = (e) => copy(d.text, e.currentTarget);
    $("bi-flag").onclick = () => {
      $("bi-flag-form").hidden = false;
      $("bi-note").value = flagged?.note ?? "";
      $("bi-note").focus();
    };
    const note = $("bi-note");
    note.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") $("bi-save").click(); });
    $("bi-save").onclick = () => {
      flags = flags.filter((f) => f.id !== b.id);
      flags.push({ id: d.id, lat: d.lat, lon: d.lon, pid: d.pid, area: d.area, top: +d.top.toFixed(1), note: note.value.trim() });
      save(); show(i);
    };
    if (flagged) $("bi-unflag").onclick = () => { flags = flags.filter((f) => f.id !== b.id); save(); show(i); };
    renderFlags();
  }
  const flagText = () => flags.map((f) => `Building ${f.id} at ${f.lat}, ${f.lon}${f.pid ? ` (PID ${f.pid})` : ""}, ${f.area} m², drawn ${f.top} m tall: ${f.note || "(no note)"}`).join("\n");
  function renderFlags() {
    const el = $("flag-list");
    if (!flags.length) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = `<b>Flagged buildings: ${flags.length}</b>
      <div class="flags">${flags.map((f) => `<div>${f.id}: ${f.note ? f.note.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`) : "<i>no note</i>"}</div>`).join("")}</div>
      <div class="row"><button id="fl-copy">Copy all</button><button id="fl-save">Save file</button><button id="fl-clear">Clear</button></div>`;
    $("fl-copy").onclick = (e) => copy(flagText(), e.currentTarget);
    $("fl-save").onclick = () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([flagText() + "\n"], { type: "text/plain" }));
      a.download = "flagged-buildings.txt";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    $("fl-clear").onclick = () => {
      if (!confirm(`Remove all ${flags.length} flags?`)) return;
      flags = []; save(); show(current);
    };
  }
  renderFlags();
  return { show, get flags() { return flags; } };
}
