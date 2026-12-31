// Detailed pickup truck model (full-size crew cab, short box), built from code so there are no
// downloads or licences. Same layout as the other vehicles: built along +x (front), y up, +z to the
// right, wheels standing on y = 0. About 5.7 m long and 2.0 m wide with a 3.5 m wheelbase and
// 0.42 m wheel radius (VEHICLES.pickup); short front overhang, longer rear one, like a real crew cab.
// Preview: public/truck-preview.html, renders: scripts/truck-shots.mjs.
//
// Returns { group, wheels, setLights({ brake, reverse }), setSteer(s), setDriverView(on) }. Parts tagged
// userData.cab (the cab roof, pillars and glass) are hidden in the driver camera; the dashboard and
// steering wheel stay, so the driver view looks out over the hood.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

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
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x18232c, metalness: 0, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02, side: THREE.DoubleSide });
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
  const bumperMat = new THREE.MeshStandardMaterial({ color: 0x2e3134, metalness: 0.55, roughness: 0.42 });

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
  // Rounded box from min/max corners (edge radius rad).
  const rbox = (xa, xb, ya, yb, za, zb, rad, mat, opts) => {
    const [x0, x1] = [Math.min(xa, xb), Math.max(xa, xb)], [y0, y1] = [Math.min(ya, yb), Math.max(ya, yb)], [z0, z1] = [Math.min(za, zb), Math.max(za, zb)];
    const r = Math.min(rad, (x1 - x0) / 2 - 0.001, (y1 - y0) / 2 - 0.001, (z1 - z0) / 2 - 0.001);
    const g = new RoundedBoxGeometry(x1 - x0, y1 - y0, z1 - z0, 3, r).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    return add(g, mat, opts);
  };
  // Shapes are drawn inset by the bevel size, because the bevel grows them outward by that much.
  // archTo draws the wheel arch (outer radius ARCH) for a shape inset by b.
  const archTo = (shape, ax, b) => {
    const r = ARCH + b, sill = SILL + b, t = Math.asin((sill - R) / r), dx = r * Math.cos(t);
    shape.lineTo(ax - dx, sill);
    shape.absarc(ax, R, r, Math.PI - t, t, true);
  };

  // Key heights and lengths (outer surfaces).
  const BODY_W = 1.96, HALF = BODY_W / 2;
  const NOSE = 2.56;                 // front face of the grille and fenders
  const BELT = 1.38;                 // bottom of the side windows / top of the doors
  const BED_X0 = -2.9, BED_X1 = -1.19, RAIL = 1.4, FLOOR = 1.0;

  // --- Front end and cab, below the windows ------------------------------------------------------
  // A tall, blunt nose with a nearly flat hood, as on current full-size pickups. Big rounded edges
  // (bevel) so the light rolls over the shoulders instead of stopping at a sharp box edge.
  const CAB_X0 = -1.15;               // back of the cab
  {
    const b = 0.055;
    const s = new THREE.Shape();
    s.moveTo(CAB_X0 + b, SILL + b);
    archTo(s, AX, b);
    s.lineTo(2.4 - b, SILL + b);
    s.lineTo(NOSE - 0.07 - b, 0.66);
    s.lineTo(NOSE - b, 0.76);
    s.lineTo(NOSE - b, 1.2);
    s.quadraticCurveTo(NOSE - b, 1.31 - b, NOSE - 0.12, 1.31 - b);   // rounded leading edge of the hood
    s.lineTo(1.6, 1.345 - b);
    s.quadraticCurveTo(1.3, 1.36 - b, 1.02, 1.375 - b);                // hood rises a little to the cowl
    s.lineTo(CAB_X0 + b, BELT - b);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: BODY_W - 2 * 0.06, bevelEnabled: true, bevelThickness: 0.06, bevelSize: b, bevelSegments: 4, curveSegments: 24 });
    g.translate(0, 0, -(BODY_W - 0.12) / 2);
    add(g, paint);
  }
  // Raised centre section of the hood.
  {
    const dome = rbox(1.15, 2.3, 1.305, 1.375, -0.45, 0.45, 0.03, paint);
    dome.geometry.translate(-1.725, -1.34, 0).rotateZ(-0.03).translate(1.725, 1.34, 0);
  }

  // --- Cab above the beltline (roof and pillars) ------------------------------------------------
  // The sides lean in toward the roof (tumblehome), like a real cab.
  const CAB_W = 1.84;
  const lean = (y) => 1 - 0.06 * Math.min(1, Math.max(0, (y - BELT) / 0.57));
  const cabSideZ = (y) => (CAB_W / 2) * lean(y);
  {
    const s = new THREE.Shape();
    s.moveTo(1.04, 1.3);
    s.lineTo(0.27, 1.89);                            // windshield, about 37 degrees from level
    s.quadraticCurveTo(0.2, 1.905, 0.1, 1.905);      // roof
    s.lineTo(-0.96, 1.9);
    s.quadraticCurveTo(-1.05, 1.895, -1.065, 1.83);
    s.lineTo(-1.105, 1.3);                           // rear window, nearly upright
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: CAB_W - 0.1, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.045, bevelSegments: 4, curveSegments: 16 });
    g.translate(0, 0, -(CAB_W - 0.1) / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * lean(p.getY(i)));
    g.computeVertexNormals();
    add(g, paint, { cab: true });
  }

  // Glass: windshield, rear window and four door windows, sitting just proud of the cab surfaces.
  const quadGeom = (pts) => {
    const g = new THREE.BufferGeometry();
    const p = [pts[0], pts[1], pts[2], pts[0], pts[2], pts[3]].flat();
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    g.computeVertexNormals();
    return g;
  };
  {
    // Outer windshield line, from the cowl up to the roof.
    const A = [1.067, 1.336], B = [0.297, 1.926];
    const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy), nx = dy / L, ny = -dx / L;
    const at = (t) => [A[0] + dx * t + nx * 0.004, A[1] + dy * t + ny * 0.004];
    const [bx, by] = at(0.13), [tx, ty] = at(0.93);
    add(quadGeom([[bx, by, -cabSideZ(by) + 0.09], [bx, by, cabSideZ(by) - 0.09], [tx, ty, cabSideZ(ty) - 0.1], [tx, ty, -cabSideZ(ty) + 0.1]]), glass, { cab: true, shadow: false });
    // Black band around the windshield glass.
    const [fx, fy] = at(0.1), [gx, gy] = at(0.955);
    const band = add(quadGeom([[fx, fy, -cabSideZ(fy) + 0.05], [fx, fy, cabSideZ(fy) - 0.05], [gx, gy, cabSideZ(gy) - 0.06], [gx, gy, -cabSideZ(gy) + 0.06]]), plastic, { cab: true, shadow: false });
    band.geometry.translate(nx * -0.002, ny * -0.002, 0);
    // Rear window.
    const rx = (y) => CAB_X0 + (0.04 * (y - 1.3)) / 0.575 - 0.004;
    add(quadGeom([[rx(1.44), 1.44, cabSideZ(1.44) - 0.16], [rx(1.44), 1.44, -cabSideZ(1.44) + 0.16], [rx(1.82), 1.82, -cabSideZ(1.82) + 0.18], [rx(1.82), 1.82, cabSideZ(1.82) - 0.18]]), glass, { cab: true, shadow: false });
  }
  sides((s) => {
    // Flat shape on the (leaning) cab side, off metres out from its surface.
    const onSide = (pts, mat, off) => {
      const g = new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))));
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setZ(i, s * (cabSideZ(p.getY(i)) + off));
      g.computeVertexNormals();
      if (s < 0) g.index.array.reverse();
      add(g, mat, { cab: true, shadow: false });
    };
    const front = [[0.84, 1.44], [0.27, 1.86], [0.0, 1.87], [0.0, 1.44]];
    const rear = [[-0.12, 1.44], [-0.12, 1.87], [-0.92, 1.87], [-1.0, 1.44]];
    // Black window surrounds (and the pillar between the doors), then the glass.
    onSide([[0.92, 1.405], [0.3, 1.895], [-0.94, 1.895], [-1.04, 1.405]], plastic, 0.003);
    onSide(front, glass, 0.006);
    onSide(rear, glass, 0.006);
  });

  // --- Box (bed) --------------------------------------------------------------------------------
  // Separate from the cab with the usual small gap. Two side panels with the rear wheel arch, a
  // floor, front wall and tailgate; the space under the floor is closed off by a dark tub.
  sides((s) => {
    const b = 0.027;
    const side = new THREE.Shape();
    side.moveTo(BED_X0 + b, SILL + b);
    archTo(side, -AX, b);
    side.lineTo(BED_X1 - b, SILL + b);
    side.lineTo(BED_X1 - b, RAIL - b);
    side.lineTo(BED_X0 + 0.03, RAIL - b);
    side.quadraticCurveTo(BED_X0 + b, RAIL - b, BED_X0 + b, RAIL - 0.05);
    side.closePath();
    const g = new THREE.ExtrudeGeometry(side, { depth: 0.1 - 0.06, bevelEnabled: true, bevelThickness: 0.03, bevelSize: b, bevelSegments: 3, curveSegments: 24 });
    g.translate(0, 0, s * (HALF - 0.05) - 0.02);
    add(g, paint);
    // Rail cap
    box(BED_X0 + 0.05, BED_X1 - 0.02, RAIL - 0.005, RAIL + 0.02, s * HALF - (s > 0 ? 0.1 : 0), s * HALF + (s > 0 ? 0 : 0.1), plastic);
  });
  box(BED_X0 + 0.06, BED_X1 - 0.04, FLOOR - 0.03, FLOOR, -HALF + 0.09, HALF - 0.09, bedliner);       // floor
  box(BED_X1 - 0.07, BED_X1, FLOOR, RAIL, -HALF + 0.09, HALF - 0.09, paint);                          // front wall
  box(BED_X1 - 0.09, BED_X1 - 0.07, FLOOR, RAIL - 0.02, -HALF + 0.12, HALF - 0.12, bedliner);
  box(BED_X0 + 0.06, BED_X1 - 0.04, 0.62, FLOOR - 0.03, -0.72, 0.72, liner);                          // under the floor
  // Tailgate with a recessed handle.
  rbox(BED_X0 - 0.01, BED_X0 + 0.07, 0.6, RAIL - 0.01, -HALF + 0.11, HALF - 0.11, 0.03, paint);
  box(BED_X0 - 0.025, BED_X0 - 0.005, 1.24, 1.3, -0.15, 0.15, plastic);
  box(BED_X0 - 0.03, BED_X0 - 0.015, 1.255, 1.285, -0.12, 0.12, chrome);

  // --- Lights, grille, bumpers ------------------------------------------------------------------
  // Tall grille: dark mesh in a chrome surround with three chrome bars.
  const GX = NOSE;
  box(GX - 0.04, GX + 0.02, 0.76, 1.2, -0.58, 0.58, plastic);
  box(GX + 0.02, GX + 0.045, 1.18, 1.215, -0.61, 0.61, chrome);
  box(GX + 0.02, GX + 0.045, 0.74, 0.77, -0.61, 0.61, chrome);
  sides((s) => box(GX + 0.02, GX + 0.045, 0.74, 1.215, s * 0.6 - 0.015, s * 0.6 + 0.015, chrome));
  for (const y of [0.87, 0.98, 1.09]) box(GX + 0.025, GX + 0.045, y - 0.02, y + 0.02, -0.6, 0.6, chrome);
  box(GX + 0.045, GX + 0.06, 0.95, 1.01, -0.1, 0.1, satin);                       // badge
  sides((s) => {
    // Headlight: dark housing, clear lens, LED bar along the bottom, amber corner marker.
    box(GX - 0.04, GX + 0.02, 1.0, 1.22, s * 0.62, s * 0.93, plastic);
    box(GX + 0.018, GX + 0.03, 1.04, 1.2, s * 0.64, s * 0.84, headLens, { shadow: false });
    box(GX + 0.018, GX + 0.03, 1.008, 1.03, s * 0.64, s * 0.91, headLens, { shadow: false });
    box(GX - 0.04, GX + 0.025, 1.04, 1.2, s * 0.85, s * 0.915, amber, { shadow: false });
    // Side marker lights: amber at the front of the fender, red at the back of the box.
    box(2.34, 2.43, 0.94, 0.985, s * HALF - 0.004, s * HALF + 0.004, amber, { shadow: false });
    box(BED_X0 + 0.08, BED_X0 + 0.17, 1.2, 1.245, s * HALF - 0.004, s * HALF + 0.004, tail, { shadow: false });
    // Tail light: tall red lens with a reverse lamp at the bottom, on the rear corners of the box.
    box(BED_X0 - 0.03, BED_X0 + 0.03, 1.0, 1.36, s * (HALF - 0.11) - 0.045, s * (HALF - 0.11) + 0.045, tail, { shadow: false });
    box(BED_X0 - 0.031, BED_X0 + 0.02, 1.01, 1.08, s * (HALF - 0.11) - 0.035, s * (HALF - 0.11) + 0.035, reverseLens, { shadow: false });
    // Fog lamp in the bumper.
    const fog = new THREE.CylinderGeometry(0.045, 0.045, 0.03, 16).rotateZ(Math.PI / 2).translate(2.69, 0.54, s * 0.72);
    add(fog, headLens, { shadow: false });
  });
  // Front bumper: painted steel with rounded corners, a dark lower valance and tow hooks.
  rbox(2.46, 2.68, 0.42, 0.72, -HALF - 0.01, HALF + 0.01, 0.07, bumperMat);
  box(2.38, 2.6, 0.33, 0.44, -0.78, 0.78, plastic);
  sides((s) => box(2.66, 2.72, 0.44, 0.49, s * 0.45 - 0.03, s * 0.45 + 0.03, satin));
  // Rear bumper with a step pad and the licence plate.
  rbox(BED_X0 - 0.13, BED_X0 + 0.06, 0.46, 0.68, -HALF + 0.01, HALF - 0.01, 0.06, bumperMat);
  box(BED_X0 - 0.13, BED_X0 - 0.06, 0.675, 0.69, -0.25, 0.25, plastic);
  box(BED_X0 - 0.025, BED_X0 - 0.012, 0.84, 0.99, -0.155, 0.155, plate, { shadow: false });
  box(BED_X0 - 0.028, BED_X0 - 0.02, 0.84, 0.865, -0.155, 0.155, plateBlue, { shadow: false });
  // Third brake light at the top of the cab.
  box(CAB_X0 + 0.02, CAB_X0 + 0.05, 1.86, 1.89, -0.15, 0.15, tail, { cab: true, shadow: false });

  // --- Sides: door seams, handles, crease, mirrors, running boards, fender flares ----------------
  sides((s) => {
    const z = s * (HALF + 0.003);
    for (const x of [1.0, -0.06, -1.12]) box(x - 0.005, x + 0.005, 0.62, BELT - 0.02, z - 0.004, z + 0.004, liner, { shadow: false });
    box(-1.12, 1.0, 0.615, 0.625, z - 0.004, z + 0.004, liner, { shadow: false });
    for (const x of [0.3, -0.8]) box(x - 0.09, x + 0.09, 1.24, 1.28, z, z + s * 0.025, chrome);
    // Shoulder crease along the whole side: a slight step that catches the light.
    for (const [x0, x1] of [[CAB_X0 + 0.02, 2.3], [BED_X0 + 0.05, BED_X1 - 0.04]]) {
      box(x0, x1, 1.09, 1.125, s * (HALF - 0.02), s * (HALF + 0.012), paint);
    }
    // Black trim along the bottom of the side windows.
    box(CAB_X0 + 0.05, 0.96, 1.37, 1.405, s * (CAB_W / 2 - 0.01), s * (CAB_W / 2 + 0.03), plastic, { cab: true });
    // Mirror on two arms: black housing, glass facing back.
    box(0.8, 0.88, 1.47, 1.5, s * (HALF - 0.1), s * (HALF + 0.14), plastic);
    rbox(0.76, 0.92, 1.42, 1.62, s * (HALF + 0.1), s * (HALF + 0.34), 0.05, plastic);
    box(0.755, 0.76, 1.44, 1.6, s * (HALF + 0.12), s * (HALF + 0.32), glass, { shadow: false });
    // Running board between the wheels.
    box(-1.12, 1.12, 0.4, 0.46, s * 0.86, s * (HALF + 0.07), plastic);
    box(-1.12, 1.12, 0.458, 0.464, s * (HALF - 0.05), s * (HALF + 0.06), satin, { shadow: false });
    // Fender flares around both arches.
    for (const ax of [AX, -AX]) {
      const flare = new THREE.TorusGeometry(ARCH + 0.005, 0.045, 6, 32, Math.PI - 2 * ARCH_T);
      flare.rotateZ(ARCH_T).scale(1, 1, 1.5).translate(ax, R, s * (HALF + 0.005));
      add(flare, plastic);
    }
  });
  // Dark wheel-well liners inside the arches so you can't see through the body.
  for (const ax of [AX, -AX]) {
    const g = new THREE.CylinderGeometry(ARCH - 0.01, ARCH - 0.01, BODY_W - 0.02, 28, 1, true, Math.PI / 2, Math.PI);
    g.rotateX(Math.PI / 2).translate(ax, R, 0);
    add(g, liner, { shadow: false });
    // Inner walls of the wheel wells, so you can't see across under the body and out the far arch.
    sides((s) => add(new THREE.CircleGeometry(ARCH - 0.01, 28, 0, Math.PI).translate(ax, R, s * 0.7), liner, { shadow: false }));
  }
  // Frame, axles and fuel tank underneath.
  box(-2.75, 2.45, 0.42, 0.58, -0.55, -0.42, plastic, { shadow: false });
  box(-2.75, 2.45, 0.42, 0.58, 0.42, 0.55, plastic, { shadow: false });
  box(-0.8, 0.6, 0.36, 0.56, -0.4, 0.4, plastic, { shadow: false });
  for (const ax of [AX, -AX]) add(new THREE.CylinderGeometry(0.06, 0.06, 1.6, 10).rotateX(Math.PI / 2).translate(ax, R, 0), plastic, { shadow: false });


  // --- Interior seen from the driver camera ----------------------------------------------------
  box(0.6, 0.96, 1.16, 1.38, -0.84, 0.84, interior);                      // dashboard (inside the windshield line)
  box(0.58, 0.7, 1.36, 1.43, -0.62, -0.18, interior);                     // instrument hood
  const wheelOuter = new THREE.Group();
  wheelOuter.position.set(0.54, 1.37, -0.4);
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
