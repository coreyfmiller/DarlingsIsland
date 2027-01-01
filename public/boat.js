// 16 ft aluminium V-hull fishing boat with a tiller outboard, built from code (no downloads or
// licences). Same layout as the other vehicles: built along +x (bow), y up, +z to the right; y = 0
// is the waterline. About 4.9 m long and 1.9 m wide (VEHICLES.boat).
//
// The hull is lofted from cross-sections (keel, chine, gunwale) from the transom to the bow. The
// floor sits just above the waterline so the river surface doesn't show inside the boat.
// Returns { group, setThrottle(t, dt), setSpeed(v), setSteer(s), setDriverView(on) }.
import * as THREE from "three";

const L = 4.9, B = 1.9;
export function buildBoat({ colour = 0x2f4a36 } = {}) {
  const group = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color: colour, metalness: 0.35, roughness: 0.5, side: THREE.FrontSide });
  const alu = new THREE.MeshStandardMaterial({ color: 0x80868b, metalness: 0.7, roughness: 0.5, side: THREE.BackSide });
  const aluFlat = new THREE.MeshStandardMaterial({ color: 0x9aa0a4, metalness: 0.7, roughness: 0.5, side: THREE.DoubleSide });
  const rail = new THREE.MeshStandardMaterial({ color: 0xc3c7ca, metalness: 0.9, roughness: 0.3 });
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x55504a, roughness: 0.95 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x8a8f93, metalness: 0.6, roughness: 0.45 });
  const cushion = new THREE.MeshStandardMaterial({ color: 0x2b2f33, roughness: 0.8 });
  const motorMat = new THREE.MeshStandardMaterial({ color: 0x1c1e20, metalness: 0.3, roughness: 0.35 });
  const motorTrim = new THREE.MeshStandardMaterial({ color: 0xb8bcc0, metalness: 0.8, roughness: 0.3 });
  const stripe = new THREE.MeshStandardMaterial({ color: 0xd9d4c4, roughness: 0.55, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1 });
  const add = (geom, mat, { cab = false, shadow = true, parent = group } = {}) => {
    const m = new THREE.Mesh(geom, mat);
    m.castShadow = shadow; m.receiveShadow = true; m.userData.cab = cab;
    parent.add(m);
    return m;
  };
  const box = (x0, x1, y0, y1, z0, z1, mat, opts) =>
    add(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), mat, opts);

  // ---- Hull sections, t = 0 at the transom to 1 at the bow.
  const N = 28;
  const section = (t) => {
    const x = -L / 2 + t * L;
    const half = Math.max(0.004, (B / 2) * (t < 0.5 ? 0.955 + 0.045 * (t / 0.5) : Math.sqrt(Math.max(0, 1 - ((t - 0.5) / 0.5) ** 2.2))));
    const gun = 0.5 + 0.24 * t * t;                                           // sheer rises to the bow
    const keel = -0.2 + (t > 0.55 ? 0.58 * ((t - 0.55) / 0.45) ** 1.5 : 0);   // forefoot sweeps up
    const chineY = Math.min(gun - 0.05, keel + 0.1 + 0.16 * t);                // deadrise grows forward
    const chineZ = half * (0.8 - 0.1 * t);
    // Left gunwale, left chine, keel, right chine, right gunwale: [x, y, z].
    return { x, gun, keel, half, pts: [[x, gun, -half], [x, chineY, -chineZ], [x, keel, 0], [x, chineY, chineZ], [x, gun, half]] };
  };
  const secs = Array.from({ length: N + 1 }, (_, i) => section(i / N));
  // Outer skin: quads between neighbouring sections, each triangle wound to face outward.
  const pos = [];
  const tri = (a, b, c, centre) => {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    const m = [(a[0] + b[0] + c[0]) / 3 - centre[0], (a[1] + b[1] + c[1]) / 3 - centre[1], (a[2] + b[2] + c[2]) / 3 - centre[2]];
    if (n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < 0) pos.push(...a, ...c, ...b); else pos.push(...a, ...b, ...c);
  };
  for (let i = 0; i < N; i++) {
    const s0 = secs[i], s1 = secs[i + 1];
    const c = [(s0.x + s1.x) / 2, (s0.gun + s0.keel) / 2, 0]; // a point inside the hull
    for (let j = 0; j < 4; j++) { tri(s0.pts[j], s0.pts[j + 1], s1.pts[j + 1], c); tri(s0.pts[j], s1.pts[j + 1], s1.pts[j], c); }
  }
  // Transom (flat stern): fan from its middle, facing aft.
  {
    const p = secs[0].pts, mid = [secs[0].x, (secs[0].gun + secs[0].keel) / 2, 0], inside = [secs[0].x + 1, mid[1], 0];
    for (let j = 0; j < 4; j++) tri(mid, p[j], p[j + 1], inside);
    tri(mid, p[4], p[0], inside);
  }
  const hullGeo = new THREE.BufferGeometry();
  hullGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  hullGeo.computeVertexNormals();
  add(hullGeo, paint);
  add(hullGeo, alu, { shadow: false }); // the same skin seen from inside: bare aluminium
  // Light stripe along the topsides, just under the gunwale.
  {
    const sp = [];
    for (let i = 0; i < N; i++) for (const side of [-1, 1]) {
      const a = secs[i], b = secs[i + 1];
      const p = (s, dy) => [s.x, s.gun - dy, side * (s.half * (1 - dy * 0.35) + 0.004)];
      const q = [p(a, 0.05), p(a, 0.11), p(b, 0.11), p(b, 0.05)];
      if (side > 0) sp.push(...q[0], ...q[2], ...q[1], ...q[0], ...q[3], ...q[2]);
      else sp.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
    g.computeVertexNormals();
    add(g, stripe, { shadow: false });
  }
  // Gunwale rails: tubes along the sheer line on both sides and across the transom.
  for (const side of [-1, 1]) {
    const curve = new THREE.CatmullRomCurve3(secs.map((s) => new THREE.Vector3(s.x, s.gun + 0.015, side * s.half)));
    add(new THREE.TubeGeometry(curve, 48, 0.028, 6, false), rail);
  }
  box(-L / 2 - 0.02, -L / 2 + 0.05, secs[0].gun - 0.02, secs[0].gun + 0.04, -secs[0].half, secs[0].half, rail);

  // Floor: a strip at y = FLOOR across the inside of the hull, out to where the sides pass that height.
  const FLOOR = 0.06;
  const widthAt = (s, y) => {
    // Half-width of the hull at height y, along the chine -> gunwale and keel -> chine edges.
    const [, chine, keel, , gun] = [s.pts[0], s.pts[1], s.pts[2], s.pts[3], s.pts[4]];
    const lerp = (a, b) => (b[1] === a[1] ? Math.abs(a[2]) : Math.abs(a[2] + ((y - a[1]) / (b[1] - a[1])) * (b[2] - a[2])));
    if (y <= keel[1]) return 0;
    if (y <= chine[1]) return lerp(keel, chine);
    return y <= gun[1] ? lerp(chine, gun) : Math.abs(gun[2]);
  };
  {
    const fp = [];
    const last = Math.round(N * 0.8);
    for (let i = 0; i < last; i++) {
      const a = secs[i], b = secs[i + 1], wa = widthAt(a, FLOOR) - 0.01, wb = widthAt(b, FLOOR) - 0.01;
      fp.push(a.x, FLOOR, -wa, b.x, FLOOR, wb, b.x, FLOOR, -wb, a.x, FLOOR, -wa, a.x, FLOOR, wa, b.x, FLOOR, wb);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(fp, 3));
    g.computeVertexNormals();
    add(g, floorMat, { shadow: false });
  }
  // Bench seats (aluminium boxes with a dark cushion on the rear and middle ones).
  const seatAt = (t, h, depth, pad) => {
    const s = section(t), y = FLOOR + h, w = widthAt(s, y) - 0.02;
    box(s.x - depth / 2, s.x + depth / 2, FLOOR, y, -w, w, seatMat);
    box(s.x - depth / 2 - 0.01, s.x + depth / 2 + 0.01, y - 0.02, y + 0.012, -w - 0.005, w + 0.005, rail);
    if (pad) box(s.x - depth / 2 + 0.03, s.x + depth / 2 - 0.03, y, y + 0.07, -Math.min(0.32, w - 0.05), Math.min(0.32, w - 0.05), cushion);
  };
  seatAt(0.07, 0.34, 0.42, true);  // stern seat (the driver)
  seatAt(0.42, 0.34, 0.34, true);  // middle
  seatAt(0.74, 0.34, 0.3, false);  // bow
  // Bow deck cap and a cleat.
  {
    const s = section(0.9);
    const shape = new THREE.Shape();
    const pts = [];
    for (let i = Math.round(N * 0.9); i <= N; i++) pts.push([secs[i].x, secs[i].half]);
    shape.moveTo(pts[0][0], -pts[0][1]);
    for (const [x, h] of pts) shape.lineTo(x, -h);
    for (let i = pts.length - 1; i >= 0; i--) shape.lineTo(pts[i][0], pts[i][1]);
    const g = new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2).translate(0, s.gun + 0.01, 0);
    add(g, aluFlat);
    box(s.x + 0.12, s.x + 0.28, s.gun + 0.015, s.gun + 0.05, -0.025, 0.025, rail);
  }

  // ---- Outboard motor on the transom, steered about its mounting bracket.
  const motor = new THREE.Group();
  motor.position.set(-L / 2 - 0.08, 0, 0);
  group.add(motor);
  const tg = secs[0].gun;
  box(-0.02, 0.1, tg - 0.2, tg + 0.06, -0.14, 0.14, motorTrim, { parent: motor });             // clamp bracket
  const cowl = add(new THREE.CapsuleGeometry(0.19, 0.24, 6, 12).rotateZ(Math.PI / 2).scale(1, 1.35, 0.9), motorMat, { parent: motor });
  cowl.position.set(-0.24, tg + 0.26, 0);
  box(-0.43, -0.05, tg + 0.08, tg + 0.12, -0.15, 0.15, motorTrim, { parent: motor });          // cowling seam
  box(-0.2, -0.08, -0.62, tg + 0.08, -0.06, 0.06, motorMat, { parent: motor });                // shaft
  box(-0.3, 0.02, -0.5, -0.46, -0.13, 0.13, motorMat, { parent: motor });                       // cavitation plate
  const gearcase = add(new THREE.CapsuleGeometry(0.07, 0.3, 4, 10).rotateZ(Math.PI / 2), motorMat, { parent: motor });
  gearcase.position.set(-0.13, -0.6, 0);
  box(-0.17, -0.09, -0.82, -0.6, -0.02, 0.02, motorMat, { parent: motor });                     // skeg
  const prop = new THREE.Group();
  prop.position.set(-0.33, -0.6, 0);
  motor.add(prop);
  for (let k = 0; k < 3; k++) {
    const blade = add(new THREE.BoxGeometry(0.02, 0.16, 0.07).translate(0, 0.09, 0), motorTrim, { parent: prop, shadow: false });
    blade.rotation.x = (k * Math.PI * 2) / 3;
    blade.rotation.y = 0.35;
  }
  // Tiller arm forward to the driver, with a grip.
  const tiller = new THREE.Group();
  tiller.position.set(-0.08, tg + 0.18, 0);
  motor.add(tiller);
  box(0, 0.62, -0.03, 0.03, -0.03, 0.03, motorMat, { parent: tiller });
  box(0.5, 0.7, -0.04, 0.04, -0.04, 0.04, cushion, { parent: tiller });
  tiller.rotation.z = -0.22;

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
  const WAKE_LEN = 26;
  for (const side of [-1, 1]) {
    // A long strip from the hull's quarter, angled out ~19 degrees (the Kelvin wake angle).
    const g = new THREE.PlaneGeometry(1.4, WAKE_LEN).rotateX(-Math.PI / 2).rotateY(Math.PI / 2).translate(-WAKE_LEN / 2, 0, 0);
    const m = add(g, wakeMat, { parent: wake, shadow: false });
    m.position.set(-L / 2 + 0.6, 0.03, side * 0.7);
    m.rotation.y = side * 0.33;
    m.renderOrder = 2;
  }
  {
    const g = new THREE.PlaneGeometry(1.2, 9).rotateX(-Math.PI / 2).rotateY(Math.PI / 2).translate(-4.5, 0, 0); // prop wash
    const m = add(g, wakeMat, { parent: wake, shadow: false });
    m.position.set(-L / 2 - 0.3, 0.035, 0);
    m.renderOrder = 2;
  }

  let propAngle = 0;
  return {
    group,
    wheels: [],
    setSteer(s) { motor.rotation.y = s * 0.55; }, // the motor turns the opposite way to the bow
    setThrottle(t, dt) { propAngle += t * dt * 40; prop.rotation.x = propAngle; },
    setSpeed(v) {
      const f = Math.min(1, Math.abs(v) / 7);
      wakeMat.opacity = 0.85 * f;
      wake.visible = f > 0.02 && v > 0;
      wake.scale.set(0.5 + 0.5 * f, 1, 0.6 + 0.6 * f);
    },
    setDriverView(on) { cowl.visible = !on; tiller.visible = !on; },
    setLights() {},
  };
}
