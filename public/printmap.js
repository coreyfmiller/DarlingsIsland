// Printable map of a property: a straight-down view of the lot (with the plan, as drawn on the map)
// rendered at high resolution, with a title, scale bar, north arrow and credits. Opens in a new tab
// with Print and Save buttons.
export function initPrintMap({ THREE, renderer, scene, camera, controls, sun, W, H, toX, toZ, heightAt, chunks, chunkSize, updateTerrainLOD, setStatus }) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // Full-detail terrain and photos for every chunk under the lot: park the camera above the lot and
  // wait until those chunks are at their best level (up to 30 s).
  async function loadDetail(box) {
    const [a, b, c, d] = box;
    const cu = (a + c) / 2, cv = (b + d) / 2, g = heightAt(cu, cv);
    controls.target.set(toX(cu), g, toZ(cv));
    camera.position.set(toX(cu), g + 300, toZ(cv) + 1);
    controls.update();
    const under = chunks.filter((ch) => (ch.c + 1) * chunkSize > a && ch.c * chunkSize < c && (ch.r + 1) * chunkSize > b && ch.r * chunkSize < d);
    for (let t = 0; t < 60; t++) {
      updateTerrainLOD();
      if (under.every((ch) => ch.current === 0 && !ch.loading && (ch.hd || ch.hdMissing || !ch.wantHD))) break;
      await wait(500);
    }
    await wait(600); // let a frame or two draw the new meshes
  }

  function niceLength(m) {
    const p = 10 ** Math.floor(Math.log10(m));
    for (const k of [5, 2, 1]) if (k * p <= m) return k * p;
    return p;
  }

  async function printLot(p, popup) {
    const [a0, b0, c0, d0] = p.bbox;
    const pad = Math.max(20, 0.08 * Math.max(c0 - a0, d0 - b0));
    let a = a0 - pad, b = b0 - pad, c = c0 + pad, d = d0 + pad;
    // Paper-friendly shape: no thinner than 3:4.
    const wM = c - a, hM = d - b;
    if (wM / hM < 0.75) { const e = (0.75 * hM - wM) / 2; a -= e; c += e; }
    if (hM / wM < 0.75) { const e = (0.75 * wM - hM) / 2; b -= e; d += e; }
    const spanU = c - a, spanV = d - b;
    const LONG = 2400;
    const pw = Math.round(spanU >= spanV ? LONG : (LONG * spanU) / spanV), ph = Math.round(spanU >= spanV ? (LONG * spanV) / spanU : LONG);

    const saved = { pos: camera.position.clone(), target: controls.target.clone() };
    setStatus("Loading full detail for the map...");
    await loadDetail([a, b, c, d]);

    // Straight-down orthographic view, north up (north is -z).
    const ortho = new THREE.OrthographicCamera(toX(a), toX(c), -toZ(b), -toZ(d), 1, 5000);
    const cu = (a + c) / 2, cv = (b + d) / 2;
    ortho.position.set(toX(cu), 2000, toZ(cv));
    ortho.up.set(0, 0, -1);
    ortho.lookAt(toX(cu), 0, toZ(cv));
    // lookAt with up = -z gives left = west, top = north; frustum relative to the camera centre:
    const hw = spanU / 2, hh = spanV / 2;
    ortho.left = -hw; ortho.right = hw; ortho.top = hh; ortho.bottom = -hh;
    ortho.updateProjectionMatrix();

    const size = new THREE.Vector2();
    renderer.getSize(size);
    const ratio = renderer.getPixelRatio();
    const fog = scene.fog, shadows = sun.castShadow;
    scene.fog = null;
    sun.castShadow = false; // the shadow map only covers the area around the normal view
    renderer.setPixelRatio(1);
    renderer.setSize(pw, ph, false);
    renderer.render(scene, ortho);
    // Copy straight away, before the browser clears the drawing buffer.
    const out = document.createElement("canvas");
    const HEAD = 120, FOOT = 70;
    out.width = pw; out.height = ph + HEAD + FOOT;
    const g = out.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, out.width, out.height);
    g.drawImage(renderer.domElement, 0, HEAD, pw, ph);
    renderer.setSize(size.x, size.y, false);
    renderer.setPixelRatio(ratio);
    scene.fog = fog;
    sun.castShadow = shadows;
    camera.position.copy(saved.pos);
    controls.target.copy(saved.target);
    controls.update();

    // Lot boundary, drawn thick on top (the map's 1-pixel line is too thin on paper).
    g.save();
    g.beginPath();
    g.rect(0, HEAD, pw, ph);
    g.clip();
    g.lineJoin = "round";
    for (const [width, colour] of [[9, "rgba(0,0,0,0.55)"], [5, "#ffd400"]]) {
      g.lineWidth = width; g.strokeStyle = colour;
      for (const ring of p.rings) {
        g.beginPath();
        ring.forEach(([u, v], k) => {
          const x = ((u - a) / spanU) * pw, y = HEAD + ((v - b) / spanV) * ph;
          if (k) g.lineTo(x, y); else g.moveTo(x, y);
        });
        g.closePath();
        g.stroke();
      }
    }
    g.restore();
    // Title.
    g.fillStyle = "#111";
    g.font = "bold 44px sans-serif";
    g.fillText(`PID ${p.pid}`, 30, 58);
    g.font = "26px sans-serif";
    g.fillText(`${p.areaHa.toFixed(2)} ha (${(p.areaHa * 2.47105).toFixed(1)} ac) · open farmland ${p.farmHa.toFixed(2)} ha · ${p.county} County · Darlings Island area, NB`, 30, 98);
    g.textAlign = "right";
    g.fillText(new Date().toLocaleDateString(), pw - 30, 58);
    g.textAlign = "left";
    // Scale bar (bottom left of the map).
    const mPerPx = spanU / pw;
    const barM = niceLength((pw * 0.25) * mPerPx), barPx = barM / mPerPx;
    const bx = 40, by = HEAD + ph - 50;
    g.fillStyle = "rgba(255,255,255,0.85)"; g.fillRect(bx - 16, by - 44, barPx + 32, 70);
    g.fillStyle = "#111";
    g.fillRect(bx, by, barPx, 10);
    g.fillStyle = "#fff"; g.fillRect(bx + barPx / 2, by + 2, barPx / 2 - 2, 6);
    g.fillStyle = "#111";
    g.font = "22px sans-serif";
    g.fillText(barM >= 1000 ? `${barM / 1000} km` : `${barM} m`, bx, by - 12);
    // North arrow (top right of the map).
    const nx = pw - 70, ny = HEAD + 40;
    g.fillStyle = "rgba(255,255,255,0.85)"; g.beginPath(); g.arc(nx, ny + 40, 46, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#111";
    g.beginPath(); g.moveTo(nx, ny + 4); g.lineTo(nx + 18, ny + 66); g.lineTo(nx, ny + 52); g.lineTo(nx - 18, ny + 66); g.closePath(); g.fill();
    g.font = "bold 24px sans-serif"; g.textAlign = "center"; g.fillText("N", nx, ny + 2 + 92); g.textAlign = "left";
    // Credits.
    g.font = "18px sans-serif"; g.fillStyle = "#444";
    g.fillText("Property lines: Service New Brunswick (not a legal survey). Aerial photos, buildings: GeoNB. Elevation: NRCan HRDEM.", 30, HEAD + ph + 30);
    g.fillText("Driveways: © OpenStreetMap contributors. Heights, trees and plan items are estimates.", 30, HEAD + ph + 56);

    const blob = await new Promise((r) => out.toBlob(r, "image/png"));
    const url = URL.createObjectURL(blob);
    setStatus("");
    const doc = popup.document;
    doc.title = `Lot map PID ${p.pid}`;
    doc.body.innerHTML = `
      <style>body{margin:0;font-family:sans-serif;background:#eee}.bar{padding:8px;display:flex;gap:8px}
      img{display:block;max-width:100%;margin:0 auto;background:#fff}@media print{.bar{display:none}body{background:#fff}}</style>
      <div class="bar"><button id="p">Print</button><a id="s" download="lot-${p.pid}.png" href="${url}"><button>Save image</button></a></div>
      <img src="${url}" alt="Map of PID ${p.pid}">`;
    doc.getElementById("p").onclick = () => popup.print();
  }
  return { printLot };
}
