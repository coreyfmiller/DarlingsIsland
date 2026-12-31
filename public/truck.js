// Detailed pickup truck model (full-size crew cab, short box), built from code so there are no
// downloads or licences. Same layout as the other vehicles: built along +x (front), y up, +z to the
// right, wheels standing on y = 0. Sized to VEHICLES.pickup: 5.6 m long, 2.0 m wide, 3.5 m
// wheelbase, 0.42 m wheel radius.
//
// Returns { group, wheels, setLights({ brake, reverse }), setSteer(s), setDriverView(on) }. Parts tagged
// userData.cab (the cab roof, pillars and glass) are hidden in the driver camera; the dashboard and
// steering wheel stay, so the driver view looks out over the hood.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const WB = 3.5, R = 0.42;           // wheelbase, wheel radius
const AX = WB / 2;                  // axle x positions: +AX front, -AX rear
const ARCH = 0.56;                  // wheel-arch radius in the side profile (before the bevel)
const SILL = 0.55;                  // bottom edge of the body sides
const ARCH_T = Math.asin((SILL - R) / ARCH);     // where the arch meets the sill line
const ARCH_DX = ARCH * Math.cos(ARCH_T);

export function buildPickup({ colour = 0x7a1218 } = {}) {
  const group = new THREE.Group();

  // Materials. The paint is a clear-coated metallic that picks up the sky's reflection.
  const paint = new THREE.MeshPhysicalMaterial({ color: colour, metalness: 0.2, roughness: 0.45, clearcoat: 0.35, clearcoatRoughness: 0.12, envMapIntensity: 0.55 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xd6d9dc, metalness: 1, roughness: 0.12 });
  const satin = new THREE.MeshStandardMaterial({ color: 0x8c9096, metalness: 0.9, roughness: 0.35 });
  const plastic = new THREE.MeshStandardMaterial({ color: 0x17191b, metalness: 0, roughness: 0.75 });
  const liner = new THREE.MeshStandardMaterial({ color: 0x0e0f10, metalness: 0, roughness: 0.95, side: THREE.DoubleSide });
  const bedliner = new THREE.MeshStandardMaterial({ color: 0x1f2123, metalness: 0, roughness: 0.95 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0a0e12, metalness: 0, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02, side: THREE.DoubleSide });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, metalness: 0, roughness: 0.92 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xb9bdc2, metalness: 1, roughness: 0.22 });
  const brakeDisc = new THREE.MeshStandardMaterial({ color: 0x55585c, metalness: 0.8, roughness: 0.5 });
  const caliper = new THREE.MeshStandardMaterial({ color: 0x2a2c2f, metalness: 0.4, roughness: 0.5 });
  const headLens = new THREE.MeshStandardMaterial({ color: 0xf2f4f6, emissive: 0xfff3dc, emissiveIntensity: 0.55, metalness: 0.2, roughness: 0.1 });
  const tail = new THREE.MeshStandardMaterial({ color: 0x6a0608, emissive: 0xff1a12, emissiveIntensity: 0.25, roughness: 0.25 });
  const reverseLens = new THREE.MeshStandardMaterial({ color: 0xdedede, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.2 });
  const amber = new THREE.MeshStandardMaterial({ color: 0xc9780e, emissive: 0xff9a1a, emissiveIntensity: 0.15, roughness: 0.25 });
  const plate = new THREE.MeshStandardMaterial({ color: 0xe8ebee, roughness: 0.6 });
  const plateBlue = new THREE.MeshStandardMaterial({ color: 0x1d3f8a, roughness: 0.6 });
  const interior = new THREE.MeshStandardMaterial({ color: 0x222427, roughness: 0.85 });

  const add = (geom, mat, { cab = false, shadow = true, parent = group } = {}) => {
    const m = new THREE.Mesh(geom, mat);
    m.castShadow = shadow; m.receiveShadow = true; m.userData.cab = cab;
    parent.add(m);
    return m;
  };
  // Box from min/max corners.
  const box = (xa, xb, ya, yb, za, zb, mat, opts) => {
    const [x0, x1] = [Math.min(xa, xb), Math.max(xa, xb)], [y0, y1] = [Math.min(ya, yb), Math.max(ya, yb)], [z0, z1] = [Math.min(za, zb), Math.max(za, zb)];
    const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    return add(g, mat, opts);
  };
  // Both sides: f(sign) with sign -1 (left) and +1 (right).
  const sides = (f) => { f(-1); f(1); };
  // Extrudes a side-profile shape across z, centred on zc, with rounded (bevelled) edges.
  const extrude = (shape, width, zc, mat, bevel = 0.035, opts) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth: width - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.9, bevelSegments: 3, curveSegments: 24 });
    g.translate(0, 0, zc - (width - 2 * bevel) / 2);
    return add(g, mat, opts);
  };
  const archTo = (shape, ax) => {
    shape.lineTo(ax - ARCH_DX, SILL);
    shape.absarc(ax, R, ARCH, Math.PI - ARCH_T, ARCH_T, true);
  };

  // --- Front end and cab, below the windows ------------------------------------------------------
  const BODY_W = 1.96, HALF = BODY_W / 2;
  const front = new THREE.Shape();
  front.moveTo(-0.95, SILL);
  archTo(front, AX);
  front.lineTo(2.6, SILL);
  front.lineTo(2.73, 0.72);
  front.lineTo(2.76, 1.1);
  front.quadraticCurveTo(2.76, 1.22, 2.6, 1.25);   // rounded nose of the hood
  front.lineTo(1.6, 1.29);
  front.quadraticCurveTo(1.25, 1.31, 0.98, 1.32);  // hood rises slightly to the windshield
  front.lineTo(-0.95, 1.34);
  front.closePath();
  extrude(front, BODY_W, 0, paint);

  // --- Cab above the beltline (roof and pillars) ------------------------------------------------
  const CAB_W = 1.84;
  const gh = new THREE.Shape();
  gh.moveTo(0.98, 1.32);
  gh.lineTo(0.06, 1.9);                            // windshield, raked about 32 degrees
  gh.quadraticCurveTo(-0.02, 1.95, -0.15, 1.95);   // roof
  gh.lineTo(-0.78, 1.94);
  gh.quadraticCurveTo(-0.87, 1.93, -0.89, 1.86);
  gh.lineTo(-0.94, 1.34);                          // rear window, nearly upright
  gh.closePath();
  extrude(gh, CAB_W, 0, paint, 0.05, { cab: true });

  // Glass: windshield, rear window and four door windows, sitting just proud of the cab surfaces.
  const quadGeom = (pts) => {
    const g = new THREE.BufferGeometry();
    const p = [pts[0], pts[1], pts[2], pts[0], pts[2], pts[3]].flat();
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    g.computeVertexNormals();
    return g;
  };
  {
    // Along the windshield line from (0.98, 1.32) to (0.06, 1.9), pushed out along its normal.
    const ax0 = 0.98, ay0 = 1.32, ax1 = 0.06, ay1 = 1.9;
    const dx = ax1 - ax0, dy = ay1 - ay0, L = Math.hypot(dx, dy), nx = dy / L, ny = -dx / L; // outward
    const at = (t, out) => [ax0 + dx * t + nx * out, ay0 + dy * t + ny * out];
    const off = 0.047;
    const [bx, by] = at(0.06, off), [tx, ty] = at(0.94, off);
    const zw = CAB_W / 2 - 0.1;
    add(quadGeom([[bx, by, -zw], [bx, by, zw], [tx, ty, zw - 0.04], [tx, ty, -zw + 0.04]]), glass, { cab: true, shadow: false });
    // Rear window from (-0.94, 1.34) up to (-0.89, 1.86), facing back.
    const zr = CAB_W / 2 - 0.16;
    add(quadGeom([[-0.995, 1.42, zr], [-0.995, 1.42, -zr], [-0.945, 1.82, -zr + 0.03], [-0.945, 1.82, zr - 0.03]]), glass, { cab: true, shadow: false });
  }
  sides((s) => {
    const z = s * (CAB_W / 2 + 0.004);
    const win = (pts) => {
      const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
      const g = new THREE.ShapeGeometry(shape).translate(0, 0, z);
      add(g, glass, { cab: true, shadow: false });
    };
    win([[0.86, 1.39], [0.12, 1.86], [-0.05, 1.87], [-0.05, 1.39]]);      // front door
    win([[-0.17, 1.39], [-0.17, 1.87], [-0.77, 1.87], [-0.83, 1.39]]);    // rear door
  });

  // --- Box (bed) --------------------------------------------------------------------------------
  // Separate from the cab with the usual small gap. Two side panels with the rear wheel arch, a
  // floor, front wall and tailgate; the space under the floor is closed off by a dark tub.
  const BED_X0 = -2.78, BED_X1 = -0.99, RAIL = 1.35, FLOOR = 0.97;
  sides((s) => {
    const side = new THREE.Shape();
    side.moveTo(BED_X0, SILL);
    archTo(side, -AX);
    side.lineTo(BED_X1, SILL);
    side.lineTo(BED_X1, RAIL);
    side.lineTo(BED_X0 + 0.03, RAIL);
    side.quadraticCurveTo(BED_X0, RAIL, BED_X0, RAIL - 0.04);
    side.closePath();
    extrude(side, 0.1, s * (HALF - 0.05), paint, 0.025);
    // Rail cap
    box(BED_X0 + 0.05, BED_X1 - 0.02, RAIL - 0.005, RAIL + 0.02, s * HALF - (s > 0 ? 0.1 : 0), s * HALF + (s > 0 ? 0 : 0.1), plastic);
  });
  box(BED_X0 + 0.06, BED_X1 - 0.04, FLOOR - 0.03, FLOOR, -HALF + 0.09, HALF - 0.09, bedliner);       // floor
  box(BED_X1 - 0.07, BED_X1, FLOOR, RAIL, -HALF + 0.09, HALF - 0.09, paint);                          // front wall
  box(BED_X1 - 0.09, BED_X1 - 0.07, FLOOR, RAIL - 0.02, -HALF + 0.12, HALF - 0.12, bedliner);
  box(BED_X0 + 0.06, BED_X1 - 0.04, 0.62, FLOOR - 0.03, -0.72, 0.72, liner);                          // under the floor
  // Tailgate with a recessed handle.
  {
    const tg = new THREE.Shape();
    tg.moveTo(0, 0); tg.lineTo(0, RAIL - 0.6); tg.lineTo(0.07, RAIL - 0.6); tg.lineTo(0.07, 0); tg.closePath();
    const g = new THREE.ExtrudeGeometry(tg, { depth: BODY_W - 0.24, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2 });
    g.translate(BED_X0 - 0.01, 0.6, -(BODY_W - 0.24) / 2);
    add(g, paint);
    box(BED_X0 - 0.045, BED_X0 - 0.02, 1.2, 1.26, -0.15, 0.15, plastic);
    box(BED_X0 - 0.05, BED_X0 - 0.03, 1.215, 1.245, -0.12, 0.12, chrome);
  }

  // --- Lights, grille, bumpers ------------------------------------------------------------------
  // Grille: dark mesh in a chrome surround with two chrome bars.
  box(2.74, 2.8, 0.74, 1.13, -0.6, 0.6, plastic);
  box(2.8, 2.83, 0.73, 0.76, -0.63, 0.63, chrome);
  box(2.8, 2.83, 1.11, 1.14, -0.63, 0.63, chrome);
  sides((s) => box(2.8, 2.83, 0.73, 1.14, s * 0.6 - 0.015, s * 0.6 + 0.015, chrome));
  for (const y of [0.84, 0.935, 1.03]) box(2.805, 2.83, y - 0.022, y + 0.022, -0.6, 0.6, chrome);
  box(2.83, 2.845, 0.9, 0.97, -0.09, 0.09, satin);                       // badge
  sides((s) => {
    // Headlight: chrome housing, clear lens, amber corner marker.
    box(2.74, 2.80, 0.94, 1.18, s * 0.63, s * 0.95, satin);
    box(2.798, 2.812, 0.97, 1.16, s * 0.65, s * 0.86, headLens, { shadow: false });
    box(2.798, 2.812, 0.95, 0.975, s * 0.65, s * 0.93, headLens, { shadow: false });   // light bar under it
    box(2.74, 2.81, 0.99, 1.15, s * 0.87, s * 0.94, amber, { shadow: false });
    // Tail light: tall red lens with a reverse lamp at the bottom, on the rear corners of the box.
    box(BED_X0 - 0.03, BED_X0 + 0.03, 0.98, 1.31, s * (HALF - 0.11) - 0.045, s * (HALF - 0.11) + 0.045, tail, { shadow: false });
    box(BED_X0 - 0.031, BED_X0 + 0.02, 0.99, 1.06, s * (HALF - 0.11) - 0.035, s * (HALF - 0.11) + 0.035, reverseLens, { shadow: false });
    // Fog lamp in the bumper.
    const fog = new THREE.CylinderGeometry(0.045, 0.045, 0.03, 16).rotateZ(Math.PI / 2).translate(2.885, 0.56, s * 0.72);
    add(fog, headLens, { shadow: false });
  });
  // Front bumper: chrome bar with a dark lower valance and tow hooks.
  {
    const fb = new THREE.Shape();
    fb.moveTo(0, 0); fb.lineTo(0.12, 0.02); fb.quadraticCurveTo(0.18, 0.12, 0.13, 0.25); fb.lineTo(0, 0.26); fb.closePath();
    const g = new THREE.ExtrudeGeometry(fb, { depth: BODY_W - 0.06, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.02, bevelSegments: 3, curveSegments: 8 });
    g.translate(2.7, 0.46, -(BODY_W - 0.06) / 2);
    add(g, chrome);
    box(2.62, 2.8, 0.36, 0.47, -0.75, 0.75, plastic);
    sides((s) => box(2.8, 2.86, 0.4, 0.46, s * 0.45 - 0.03, s * 0.45 + 0.03, satin));
  }
  // Rear bumper with a step pad and the licence plate.
  box(BED_X0 - 0.15, BED_X0 + 0.05, 0.47, 0.64, -HALF + 0.02, HALF - 0.02, chrome);
  box(BED_X0 - 0.16, BED_X0 - 0.1, 0.63, 0.645, -0.25, 0.25, plastic);
  box(BED_X0 - 0.045, BED_X0 - 0.032, 0.82, 0.97, -0.155, 0.155, plate, { shadow: false });
  box(BED_X0 - 0.048, BED_X0 - 0.04, 0.82, 0.845, -0.155, 0.155, plateBlue, { shadow: false });
  // Third brake light at the top of the cab.
  box(-0.93, -0.9, 1.9, 1.93, -0.15, 0.15, tail, { cab: true, shadow: false });

  // --- Sides: door seams, handles, mirrors, running boards, fender flares -----------------------
  sides((s) => {
    const z = s * (HALF + 0.003);
    for (const x of [0.92, -0.08, -0.93]) box(x - 0.005, x + 0.005, 0.6, 1.32, z - 0.004, z + 0.004, liner, { shadow: false });
    box(-0.08, 0.92, 0.585, 0.595, z - 0.004, z + 0.004, liner, { shadow: false });
    for (const x of [0.22, -0.72]) box(x - 0.09, x + 0.09, 1.17, 1.21, z, z + s * 0.025, chrome);
    // Mirror: arm and a body-coloured housing with the glass facing back.
    box(0.8, 0.86, 1.38, 1.42, s * (HALF - 0.02), s * (HALF + 0.1), plastic);
    const mg = new THREE.BoxGeometry(0.09, 0.2, 0.24, 1, 1, 1);
    const mirror = add(mg, plastic);
    mirror.position.set(0.8, 1.47, s * (HALF + 0.2));
    mirror.rotation.y = s * 0.12;
    box(0.752, 0.756, 1.385, 1.555, s * (HALF + 0.095), s * (HALF + 0.305), glass, { shadow: false });
    // Running board between the wheels.
    box(-1.12, 1.12, 0.4, 0.46, s * 0.86, s * (HALF + 0.07), plastic);
    box(-1.12, 1.12, 0.458, 0.464, s * (HALF - 0.05), s * (HALF + 0.06), satin, { shadow: false });
    // Fender flares around both arches.
    for (const ax of [AX, -AX]) {
      const flare = new THREE.TorusGeometry(ARCH - 0.005, 0.04, 6, 28, Math.PI - 2 * ARCH_T);
      flare.rotateZ(ARCH_T).scale(1, 1, 1.4).translate(ax, R, s * (HALF + 0.005));
      add(flare, plastic);
    }
  });
  // Dark wheel-well liners inside the arches so you can't see through the body.
  for (const ax of [AX, -AX]) {
    const g = new THREE.CylinderGeometry(ARCH - 0.045, ARCH - 0.045, BODY_W - 0.02, 28, 1, true, Math.PI / 2, Math.PI);
    g.rotateX(Math.PI / 2).translate(ax, R, 0);
    add(g, liner, { shadow: false });
  }
  // Frame, axles and fuel tank underneath.
  box(-2.6, 2.55, 0.42, 0.58, -0.55, -0.42, plastic, { shadow: false });
  box(-2.6, 2.55, 0.42, 0.58, 0.42, 0.55, plastic, { shadow: false });
  box(-0.8, 0.6, 0.36, 0.56, -0.4, 0.4, plastic, { shadow: false });
  for (const ax of [AX, -AX]) add(new THREE.CylinderGeometry(0.06, 0.06, 1.6, 10).rotateX(Math.PI / 2).translate(ax, R, 0), plastic, { shadow: false });

  // --- Interior seen from the driver camera ----------------------------------------------------
  box(0.5, 0.84, 1.16, 1.38, -0.84, 0.84, interior);                      // dashboard (inside the windshield line)
  box(0.48, 0.6, 1.36, 1.43, -0.62, -0.18, interior);                     // instrument hood
  const wheelOuter = new THREE.Group();
  wheelOuter.position.set(0.44, 1.37, -0.4);
  wheelOuter.rotation.z = 0.45;
  const wheelInner = new THREE.Group();
  wheelOuter.add(wheelInner);
  group.add(wheelOuter);
  add(new THREE.TorusGeometry(0.19, 0.022, 8, 28).rotateY(Math.PI / 2), interior, { parent: wheelInner });
  add(new THREE.CylinderGeometry(0.06, 0.06, 0.06, 12).rotateZ(Math.PI / 2), interior, { parent: wheelInner });
  add(new THREE.BoxGeometry(0.02, 0.025, 0.36), interior, { parent: wheelInner });
  add(new THREE.BoxGeometry(0.02, 0.17, 0.025).translate(0, -0.09, 0), interior, { parent: wheelInner });

  // --- Wheels -----------------------------------------------------------------------------------
  // Tyre: rounded profile turned around the axle, with staggered tread blocks; six-spoke alloy rim,
  // brake disc behind it. The caliper sits on the (steering) pivot so it doesn't spin.
  const TW = 0.15; // half tyre width
  const tyreGeom = (() => {
    const prof = [[0.28, -0.13], [0.35, -TW], [0.395, -0.142], [0.414, -0.12], [0.42, -0.07], [0.42, 0.07], [0.414, 0.12], [0.395, 0.142], [0.35, TW], [0.28, 0.13]]
      .map(([r, y]) => new THREE.Vector2(r, y));
    const parts = [new THREE.LatheGeometry(prof, 48).rotateX(Math.PI / 2)];
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      for (const zc of [-0.065, 0.065]) {
        const stagger = zc > 0 ? Math.PI / 36 : 0;
        parts.push(new THREE.BoxGeometry(0.05, 0.014, 0.1).translate(0, 0.422, zc).rotateZ(a + stagger));
      }
    }
    return mergeGeometries(parts.map((g) => g.toNonIndexed()));
  })();
  const rimGeom = (s) => {
    const parts = [
      new THREE.CylinderGeometry(0.285, 0.285, 0.24, 32, 1, true).rotateX(Math.PI / 2),                   // barrel
      new THREE.RingGeometry(0.235, 0.29, 36).translate(0, 0, 0.115),                                      // lip
      new THREE.CylinderGeometry(0.085, 0.095, 0.05, 20).rotateX(Math.PI / 2).translate(0, 0, 0.1),        // hub
    ];
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const spoke = new THREE.BoxGeometry(0.17, 0.05, 0.035).translate(0.16, 0, 0.095);
      spoke.rotateZ(a);
      parts.push(spoke);
      const lug = new THREE.CylinderGeometry(0.012, 0.012, 0.03, 6).rotateX(Math.PI / 2).translate(Math.cos(a + 0.5) * 0.06, Math.sin(a + 0.5) * 0.06, 0.13);
      parts.push(lug);
    }
    const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)).map((p) => { p.deleteAttribute("uv"); return p; }));
    if (s < 0) g.rotateY(Math.PI);  // face outward on the left side
    return g;
  };
  const rims = { [-1]: rimGeom(-1), [1]: rimGeom(1) };
  const discGeom = new THREE.CylinderGeometry(0.2, 0.2, 0.025, 28).rotateX(Math.PI / 2);
  const backGeom = new THREE.CircleGeometry(0.285, 32);

  const wheels = [];
  const wz = 1.85 / 2;
  for (const [x, z, isFront] of [[AX, -wz, true], [AX, wz, true], [-AX, -wz, false], [-AX, wz, false]]) {
    const s = Math.sign(z);
    const pivot = new THREE.Group();
    pivot.position.set(x, R, z);
    const wheel = new THREE.Group();
    add(tyreGeom, tyre, { parent: wheel });
    add(rims[s], rimMat, { parent: wheel });
    const disc = add(discGeom, brakeDisc, { parent: wheel, shadow: false });
    disc.position.z = s * 0.02;
    const back = add(backGeom, liner, { parent: wheel, shadow: false });
    back.position.z = -s * 0.03;
    pivot.add(wheel);
    // Caliper at the back of the disc (doesn't spin).
    const cal = add(new THREE.BoxGeometry(0.1, 0.12, 0.06), caliper, { parent: pivot, shadow: false });
    cal.position.set(-0.13, 0.08, s * 0.03);
    group.add(pivot);
    wheels.push({ pivot, wheel, isFront, r: R });
  }

  function setLights({ brake = false, reverse = false } = {}) {
    tail.emissiveIntensity = brake ? 2.2 : 0.25;
    reverseLens.emissiveIntensity = reverse ? 1.6 : 0;
  }
  function setSteer(s) { wheelInner.rotation.x = -s * 2.2; }
  // From the driver's seat the hood is seen at a grazing angle, where the clearcoat mirrors the
  // bright sky and the red washes out to pink. Dull the reflections while in the driver camera.
  const paintLook = { clearcoat: paint.clearcoat, envMapIntensity: paint.envMapIntensity, specularIntensity: paint.specularIntensity };
  function setDriverView(on) {
    paint.clearcoat = on ? 0 : paintLook.clearcoat;
    paint.envMapIntensity = on ? 0.12 : paintLook.envMapIntensity;
    paint.specularIntensity = on ? 0.15 : paintLook.specularIntensity;
  }
  return { group, wheels, setLights, setSteer, setDriverView };
}
