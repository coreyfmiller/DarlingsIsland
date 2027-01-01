// 29 ft saltwater center-console fishing boat with triple outboards, built from code (no downloads
// or licences). Seats about 8: helm and leaning post (2), forward console seat (2), bow seating on
// both sides (2-3) and a bench across the transom (2-3). T-top over the helm.
// Same layout as the other vehicles: built along +x (bow), y up, +z to the right; y = 0 is the
// waterline. About 8.8 m long and 2.9 m wide (VEHICLES.boat). The driver stands at the helm.
//
// The hull is lofted from cross-sections (keel, chine, gunwale) from the transom to the bow, with a
// white topside, a coloured bottom and a boot stripe. The river is one flat plane, so it would show
// inside the hull wherever the deck dips below it (the stern squats when the bow lifts). An
// invisible cover across the top of the hull fixes that: it draws after the boat (renderOrder 1)
// and only writes depth, so the deck and fittings it covers stay visible, but the water, drawn
// after it (renderOrder 2, set in main.js), is hidden under it.
// Returns { group, wheels, setThrottle(t, dt), setSpeed(v), setSteer(s), setDriverView(on), setLights() }.
import * as THREE from "three";

const L = 8.8, B = 2.9;
export const HELM = { x: -0.95, eye: 2.05 }; // where the driver stands (drive.js driver camera)
export function buildBoat({ colour = 0x1f3a5a } = {}) {
  const group = new THREE.Group();
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const topside = std({ color: 0xeeefec, metalness: 0.05, roughness: 0.32 });
  const bottom = std({ color: colour, metalness: 0.1, roughness: 0.4 });
  const inner = std({ color: 0xe4e5e1, roughness: 0.55, side: THREE.BackSide });
  const deckMat = std({ color: 0xd8d6cf, roughness: 0.8, side: THREE.DoubleSide });
  const nonSkid = std({ color: 0xcfcdc5, roughness: 0.95, side: THREE.DoubleSide });
  const gel = std({ color: 0xf2f3f0, roughness: 0.3 });
  const gelDouble = std({ color: 0xf2f3f0, roughness: 0.3, side: THREE.DoubleSide });
  const steel = std({ color: 0xc9cdd1, metalness: 0.95, roughness: 0.22 });
  const alu = std({ color: 0xd9dcde, metalness: 0.8, roughness: 0.3 });
  const cushion = std({ color: 0x2d3e52, roughness: 0.75 });
  const black = std({ color: 0x141618, roughness: 0.4 });
  const screen = new THREE.MeshPhysicalMaterial({ color: 0x27343d, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false });
  const motorMat = std({ color: 0xeceeee, metalness: 0.15, roughness: 0.28 });
  const motorDark = std({ color: 0x1b1d20, metalness: 0.3, roughness: 0.4 });
  const stripeMat = std({ color: colour, roughness: 0.4, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1 });
  const add = (geom, mat, { cab = false, shadow = true, parent = group } = {}) => {
    const m = new THREE.Mesh(geom, mat);
    m.castShadow = shadow; m.receiveShadow = true; m.userData.cab = cab;
    parent.add(m);
    return m;
  };
  const box = (x0, x1, y0, y1, z0, z1, mat, opts) =>
    add(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), mat, opts);
  const mesh = (pos) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return g;
  };
  const tube = (pts, r, mat, opts) => add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 32, r, 6, false), mat, opts);

  // ---- Hull sections, t = 0 at the transom to 1 at the bow.
  const N = 36;
  const section = (t) => {
    const x = -L / 2 + t * L;
    const half = Math.max(0.004, (B / 2) * (t < 0.45 ? 0.96 + 0.04 * (t / 0.45) : Math.sqrt(Math.max(0, 1 - ((t - 0.45) / 0.55) ** 2.1))));
    const gun = 0.98 + 0.42 * t * t;                                           // sheer rises to the bow
    const keel = -0.45 + (t > 0.6 ? 1.0 * ((t - 0.6) / 0.4) ** 1.6 : 0);        // forefoot sweeps up
    const chineY = Math.min(gun - 0.1, keel + 0.26 + 0.24 * t);                 // deep-V, sharper forward
    const chineZ = half * (0.86 - 0.12 * t);
    return { x, gun, keel, half, pts: [[x, gun, -half], [x, chineY, -chineZ], [x, keel, 0], [x, chineY, chineZ], [x, gun, half]] };
  };
  const secs = Array.from({ length: N + 1 }, (_, i) => section(i / N));
  // Skin: quads between neighbouring sections, each triangle wound to face outward. Chine to keel
  // is the bottom (coloured), chine to gunwale the topside (white).
  const bottomPos = [], topPos = [];
  const tri = (out, a, b, c, centre) => {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    const m = [(a[0] + b[0] + c[0]) / 3 - centre[0], (a[1] + b[1] + c[1]) / 3 - centre[1], (a[2] + b[2] + c[2]) / 3 - centre[2]];
    if (n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < 0) out.push(...a, ...c, ...b); else out.push(...a, ...b, ...c);
  };
  for (let i = 0; i < N; i++) {
    const s0 = secs[i], s1 = secs[i + 1];
    const c = [(s0.x + s1.x) / 2, (s0.gun + s0.keel) / 2, 0];
    for (let j = 0; j < 4; j++) {
      const out = j === 1 || j === 2 ? bottomPos : topPos;
      tri(out, s0.pts[j], s0.pts[j + 1], s1.pts[j + 1], c);
      tri(out, s0.pts[j], s1.pts[j + 1], s1.pts[j], c);
    }
  }
  {
    const p = secs[0].pts, mid = [secs[0].x, (secs[0].gun + secs[0].keel) / 2, 0], inside = [secs[0].x + 1, mid[1], 0];
    for (let j = 0; j < 4; j++) tri(topPos, mid, p[j], p[j + 1], inside);
    tri(topPos, mid, p[4], p[0], inside);
  }
  const topGeo = mesh(topPos), botGeo = mesh(bottomPos);
  add(topGeo, topside);
  add(botGeo, bottom);
  add(topGeo, inner, { shadow: false }); // the same skin seen from inside
  add(botGeo, inner, { shadow: false }); // and the bottom, so nothing under the deck shows through
  // Boot stripe along the topsides and a rub rail at the gunwale.
  {
    const sp = [];
    for (let i = 0; i < N; i++) for (const side of [-1, 1]) {
      const a = secs[i], b = secs[i + 1];
      const p = (s, f) => { const [, ch, , , gn] = s.pts; const y = ch[1] + (gn[1] - ch[1]) * f, z = Math.abs(ch[2]) + (Math.abs(gn[2]) - Math.abs(ch[2])) * f; return [s.x, y, side * (z + 0.006)]; };
      const q = [p(a, 0.15), p(a, 0.25), p(b, 0.25), p(b, 0.15)];
      sp.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
    }
    add(mesh(sp), stripeMat, { shadow: false });
  }
  for (const side of [-1, 1]) tube(secs.map((s) => [s.x, s.gun, side * (s.half + 0.012)]), 0.045, black);
  // Bow rails on stanchions.
  for (const side of [-1, 1]) {
    const pts = [];
    for (let i = Math.round(N * 0.6); i <= N; i++) pts.push([secs[i].x, secs[i].gun + 0.4, side * Math.max(0.03, secs[i].half - 0.1)]);
    tube(pts, 0.02, steel);
    for (const t of [0.62, 0.72, 0.82, 0.92]) {
      const s = section(t);
      add(new THREE.CylinderGeometry(0.017, 0.017, 0.4, 6).translate(s.x, s.gun + 0.2, side * (s.half - 0.1)), steel);
    }
  }

  // Deck at y = DECK, out to where the sides pass that height.
  const DECK = 0.3;
  // Half-width of the hull at height y, from the right-hand side of the section (keel, chine, gunwale).
  const widthAt = (s, y) => {
    const [, , keel, chine, gun] = s.pts;
    const lerp = (a, b) => (b[1] === a[1] ? Math.abs(a[2]) : Math.abs(a[2] + ((y - a[1]) / (b[1] - a[1])) * (b[2] - a[2])));
    if (y <= keel[1]) return 0;
    if (y <= chine[1]) return lerp(keel, chine);
    return y <= gun[1] ? lerp(chine, gun) : Math.abs(gun[2]);
  };
  const strip = (i0, i1, yOf, inset, mat) => {
    const fp = [];
    for (let i = i0; i < i1; i++) {
      const a = secs[i], b = secs[i + 1], ya = yOf(a), yb = yOf(b);
      const wa = widthAt(a, ya) - inset, wb = widthAt(b, yb) - inset;
      fp.push(a.x, ya, -wa, b.x, yb, wb, b.x, yb, -wb, a.x, ya, -wa, a.x, ya, wa, b.x, yb, wb);
    }
    add(mesh(fp), mat, { shadow: false });
  };
  const BOW = Math.round(N * 0.64), BOW_Y = DECK + 0.4;
  strip(1, BOW, () => DECK, 0.01, nonSkid);
  strip(BOW, N - 1, (s) => Math.min(s.gun - 0.3, BOW_Y), 0.01, deckMat);  // raised bow deck
  {
    const s = section(BOW / N), w = widthAt(s, BOW_Y) - 0.02;
    box(s.x - 0.03, s.x + 0.03, DECK, BOW_Y, -w, w, gel); // step up to the bow
  }
  // Gunwale cap: a 16 cm band along the top of each side (and across the transom).
  {
    const cp = [];
    for (let i = 0; i < N; i++) for (const side of [-1, 1]) {
      const a = secs[i], b = secs[i + 1], ya = a.gun + 0.005, yb = b.gun + 0.005;
      const ia = Math.max(0, a.half - 0.16), ib = Math.max(0, b.half - 0.16);
      cp.push(a.x, ya, side * ia, b.x, yb, side * ib, b.x, yb, side * b.half, a.x, ya, side * ia, b.x, yb, side * b.half, a.x, ya, side * a.half);
    }
    add(mesh(cp), gelDouble, { shadow: false });
    const s0 = secs[0];
    box(s0.x - 0.02, s0.x + 0.16, s0.gun - 0.01, s0.gun + 0.01, -s0.half, s0.half, gel, { shadow: false });
  }
  // Bow seating: cushioned lockers along both sides of the bow, backrests against the hull.
  for (const side of [-1, 1]) {
    for (let i = BOW + 1; i < N - 5; i++) {
      const a = secs[i], b = secs[i + 1], y = BOW_Y + 0.38;
      const wo = Math.min(widthAt(a, y), widthAt(b, y)) - 0.04, wi = Math.max(0.15, wo - 0.5);
      box(a.x, b.x, BOW_Y, y, side > 0 ? wi : -wo, side > 0 ? wo : -wi, gel, { shadow: false });
      box(a.x, b.x, y, y + 0.1, side > 0 ? wi + 0.02 : -wo + 0.02, side > 0 ? wo - 0.02 : -wi - 0.02, cushion, { shadow: false });
    }
  }

  // Center console with dash, wheel, throttles, windshield and a grab rail.
  const CX = 0.15, CX0 = CX - 0.6, CX1 = CX + 0.6, CW = 0.62, CTOP = DECK + 1.15;
  {
    box(CX0, CX1, DECK, CTOP - 0.2, -CW, CW, gel);
    const dash = new THREE.Shape();
    dash.moveTo(CX0, CTOP - 0.2); dash.lineTo(CX1, CTOP - 0.2); dash.lineTo(CX1 - 0.2, CTOP); dash.lineTo(CX0 + 0.25, CTOP); dash.closePath();
    add(new THREE.ExtrudeGeometry(dash, { depth: CW * 2, bevelEnabled: false }).translate(0, 0, -CW), gel);
    box(CX0 + 0.28, CX0 + 0.62, CTOP - 0.03, CTOP + 0.006, -0.45, 0.15, black);      // twin screens
    const ws = new THREE.Shape();
    ws.moveTo(-CW, 0); ws.lineTo(CW, 0); ws.lineTo(CW - 0.08, 0.5); ws.lineTo(-CW + 0.08, 0.5); ws.closePath();
    const shield = add(new THREE.ShapeGeometry(ws).rotateY(Math.PI / 2), screen, { shadow: false });
    shield.position.set(CX1 - 0.2, CTOP, 0);
    shield.rotation.z = 0.45;
    const wheel = add(new THREE.TorusGeometry(0.21, 0.022, 8, 24).rotateY(Math.PI / 2), black);
    wheel.position.set(CX0 + 0.27, CTOP + 0.1, -0.15);
    wheel.rotation.z = -0.5;
    for (let k = 0; k < 3; k++) box(CX0 + 0.4, CX0 + 0.44, CTOP, CTOP + 0.2, 0.25 + k * 0.06, 0.28 + k * 0.06, steel); // three throttles
    // Forward console seat with a backrest against the console.
    box(CX1, CX1 + 0.55, DECK, DECK + 0.45, -CW + 0.05, CW - 0.05, gel);
    box(CX1 + 0.02, CX1 + 0.55, DECK + 0.45, DECK + 0.55, -CW + 0.08, CW - 0.08, cushion);
    box(CX1 - 0.02, CX1 + 0.1, DECK + 0.55, DECK + 1.0, -CW + 0.08, CW - 0.08, cushion);
  }
  // T-top: four aluminium legs from the console to a white hardtop, with an edge trim.
  {
    const TOP = DECK + 2.45, x0 = CX0 - 0.85, x1 = CX1 + 0.1, hw = 1.0;
    for (const x of [CX0 - 0.05, CX1 - 0.1]) for (const z of [-CW + 0.05, CW - 0.05]) {
      tube([[x, DECK + 0.05, z], [x - 0.05, CTOP + 0.4, z * 1.15], [x - 0.1, TOP - 0.05, z * 1.35]], 0.035, alu);
    }
    const top = new THREE.Shape();
    top.moveTo(x0, -hw + 0.15); top.quadraticCurveTo(x0, -hw, x0 + 0.15, -hw); top.lineTo(x1 - 0.2, -hw);
    top.quadraticCurveTo(x1, -hw, x1, -hw + 0.2); top.lineTo(x1, hw - 0.2); top.quadraticCurveTo(x1, hw, x1 - 0.2, hw);
    top.lineTo(x0 + 0.15, hw); top.quadraticCurveTo(x0, hw, x0, hw - 0.15); top.closePath();
    const slab = add(new THREE.ExtrudeGeometry(top, { depth: 0.08, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 2 }).rotateX(Math.PI / 2), gel);
    slab.position.y = TOP + 0.08;
    for (const z of [-0.45, 0.45]) add(new THREE.CylinderGeometry(0.035, 0.035, 1.1, 6).rotateZ(Math.PI / 2).translate(x0 + 0.4, TOP - 0.05, z * 0.5), steel); // rod holders in the rocket launcher
    add(new THREE.CylinderGeometry(0.06, 0.08, 0.25, 10).translate(x0 + 0.25, TOP + 0.24, 0), black); // radar / light mast
  }
  // Leaning post with a cushioned bolster for two, a tackle station and rod holders behind it.
  {
    const x = HELM.x - 0.55;
    box(x - 0.35, x + 0.3, DECK, DECK + 0.85, -0.6, 0.6, gel);
    box(x - 0.37, x + 0.32, DECK + 0.85, DECK + 0.98, -0.62, 0.62, cushion);
    box(x + 0.2, x + 0.34, DECK + 0.98, DECK + 1.35, -0.6, 0.6, cushion);
    for (const z of [-0.45, -0.15, 0.15, 0.45]) add(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 8).translate(x - 0.3, DECK + 0.98, z), steel);
  }
  // Transom bench across the stern, and a livewell lid in the middle of the transom cap.
  {
    const s = section(0.05), y = DECK + 0.45, w = widthAt(s, y) - 0.05;
    box(s.x - 0.35, s.x + 0.3, DECK, y, -w, w, gel);
    box(s.x - 0.33, s.x + 0.28, y, y + 0.1, -w + 0.05, w - 0.05, cushion);
    box(s.x - 0.42, s.x - 0.3, y + 0.1, secs[0].gun - 0.02, -w + 0.05, w - 0.05, cushion); // backrest
  }
  // Water cover over the hull opening, just under the gunwale, following the sheer.
  {
    const cp = [];
    for (let i = 0; i < N; i++) {
      const a = secs[i], b = secs[i + 1], ya = a.gun - 0.02, yb = b.gun - 0.02;
      cp.push(a.x, ya, -a.half, b.x, yb, b.half, b.x, yb, -b.half, a.x, ya, -a.half, a.x, ya, a.half, b.x, yb, b.half);
    }
    const cover = new THREE.Mesh(mesh(cp), new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide }));
    cover.renderOrder = 1;
    group.add(cover);
  }

  // ---- Triple outboards on the transom, steered together about their brackets.
  const tg = secs[0].gun;
  const motors = [], props = [];
  for (const z of [-0.78, 0, 0.78]) {
    const m = new THREE.Group();
    m.position.set(-L / 2 - 0.15, 0, z);
    group.add(m);
    box(-0.02, 0.17, tg - 0.38, tg + 0.05, -0.2, 0.2, motorDark, { parent: m });                // bracket
    const cowl = add(new THREE.CapsuleGeometry(0.31, 0.38, 6, 14).rotateZ(Math.PI / 2).scale(1, 1.5, 0.82), motorMat, { parent: m });
    cowl.position.set(-0.42, tg + 0.42, 0);
    box(-0.8, -0.06, tg + 0.12, tg + 0.18, -0.23, 0.23, motorDark, { parent: m });              // cowl seam
    box(-0.36, -0.12, -0.95, tg + 0.12, -0.09, 0.09, motorMat, { parent: m });                  // midsection
    box(-0.52, 0.05, -0.7, -0.66, -0.2, 0.2, motorDark, { parent: m });                         // cavitation plate
    const gear = add(new THREE.CapsuleGeometry(0.1, 0.5, 4, 10).rotateZ(Math.PI / 2), motorDark, { parent: m });
    gear.position.set(-0.24, -0.93, 0);
    box(-0.3, -0.16, -1.22, -0.93, -0.028, 0.028, motorDark, { parent: m });                    // skeg
    const prop = new THREE.Group();
    prop.position.set(-0.56, -0.93, 0);
    m.add(prop);
    for (let k = 0; k < 3; k++) {
      const blade = add(new THREE.BoxGeometry(0.028, 0.26, 0.1).translate(0, 0.14, 0), steel, { parent: prop, shadow: false });
      blade.rotation.x = (k * Math.PI * 2) / 3;
      blade.rotation.y = 0.35;
    }
    motors.push(m);
    props.push(prop);
  }

  // ---- Wake: foam V spreading behind the transom, fading with speed.
  const wakeTex = (() => {
    const c = document.createElement("canvas");
    c.width = 64; c.height = 256;
    const g = c.getContext("2d");
    for (let y = 0; y < 256; y++) for (let x = 0; x < 64; x++) {
      const along = y / 255, across = Math.abs(x / 63 - 0.5) * 2;
      const a = (1 - along) ** 1.6 * Math.max(0, 1 - across ** 2) * (0.55 + 0.45 * Math.random());
      g.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
      g.fillRect(x, y, 1, 1);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const wakeMat = new THREE.MeshBasicMaterial({ map: wakeTex, transparent: true, depthWrite: false, opacity: 0, fog: true });
  const wake = new THREE.Group();
  group.add(wake);
  const WAKE_LEN = 55;
  for (const side of [-1, 1]) {
    // A long strip from each quarter, angled out ~19 degrees (the Kelvin wake angle).
    const g = new THREE.PlaneGeometry(2.4, WAKE_LEN).rotateX(-Math.PI / 2).rotateY(Math.PI / 2).translate(-WAKE_LEN / 2, 0, 0);
    const m = add(g, wakeMat, { parent: wake, shadow: false });
    m.position.set(-L / 2 + 1.2, 0.03, side * 1.15);
    m.rotation.y = side * 0.33;
    m.renderOrder = 3;
  }
  for (const z of [-0.78, 0, 0.78]) { // prop wash behind each motor
    const g = new THREE.PlaneGeometry(1.5, 20).rotateX(-Math.PI / 2).rotateY(Math.PI / 2).translate(-10, 0, 0);
    const m = add(g, wakeMat, { parent: wake, shadow: false });
    m.position.set(-L / 2 - 0.6, 0.035, z);
    m.renderOrder = 3;
  }

  let propAngle = 0;
  return {
    group,
    wheels: [],
    setSteer(s) { for (const m of motors) m.rotation.y = s * 0.45; }, // the motors swing the stern
    setThrottle(t, dt) { propAngle += t * dt * 45; props.forEach((p, i) => (p.rotation.x = i % 2 ? -propAngle : propAngle)); },
    setSpeed(v) {
      const f = Math.min(1, Math.abs(v) / 9);
      wakeMat.opacity = 0.85 * f;
      wake.visible = f > 0.02 && v > 0;
      wake.scale.set(0.5 + 0.5 * f, 1, 0.6 + 0.6 * f);
    },
    setDriverView() {},
    setLights() {},
  };
}
