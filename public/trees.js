// Tree models. All are unit-sized (base at y = 0, top at y = 1, crown radius about 1) so the
// instances can scale them by measured height and crown width. Two levels of detail per kind:
// "near" models (layered spruce/fir tiers, lumpy multi-lobed hardwood crowns, colour shading for
// self-occlusion) and cheap "far" models. A shared material adds a gentle wind sway.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const hash = (x) => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

// Paints vertex colours from a function of the vertex position, and optionally bends the normals
// outward (softer, rounder-looking foliage than true facet normals).
function paint(geom, colourAt, roundNormals = 0, centre = new THREE.Vector3()) {
  const g = geom.index ? geom.toNonIndexed() : geom;
  g.deleteAttribute("uv");
  const pos = g.attributes.position, n = pos.count;
  const col = new Float32Array(n * 3), c = new THREE.Color(), p = new THREE.Vector3(), out = new THREE.Vector3(), nn = new THREE.Vector3();
  g.computeVertexNormals();
  const nor = g.attributes.normal;
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(pos, i);
    colourAt(p, c);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    if (roundNormals) {
      out.copy(p).sub(centre); out.y *= 0.6; out.normalize();
      nn.fromBufferAttribute(nor, i).lerp(out, roundNormals).normalize();
      nor.setXYZ(i, nn.x, nn.y, nn.z);
    }
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return g;
}

const BARK = new THREE.Color(0x4a3526), BARK_DARK = new THREE.Color(0x2e2219);
function trunk(r0, r1, h, seg) {
  return paint(new THREE.CylinderGeometry(r1, r0, h, seg, 1, true).translate(0, h / 2, 0),
    (p, c) => c.copy(BARK_DARK).lerp(BARK, Math.min(1, p.y / h + 0.3)));
}

// Spruce / fir: stacked drooping tiers with ragged edges, darker toward the inside of each tier.
const NEEDLE_DARK = new THREE.Color(0x14281a), NEEDLE = new THREE.Color(0x2b4a2c), NEEDLE_TIP = new THREE.Color(0x4a6b3a);
export function coniferGeometry(near) {
  if (!near) {
    return mergeGeometries([
      trunk(0.09, 0.07, 0.2, 5),
      paint(new THREE.ConeGeometry(1, 0.88, 8).translate(0, 0.56, 0),
        (p, c) => c.copy(NEEDLE_DARK).lerp(NEEDLE, 0.4 + 0.45 * p.y), 0.5, new THREE.Vector3(0, 0.3, 0)),
    ]);
  }
  const parts = [trunk(0.1, 0.06, 0.35, 6)];
  const tiers = 5;
  for (let k = 0; k < tiers; k++) {
    const t = k / (tiers - 1);
    const base = 0.1 + t * 0.66, top = k === tiers - 1 ? 1.0 : base + 0.36 - t * 0.08;
    const r = 1.0 - t * 0.72;
    const g = new THREE.ConeGeometry(r, top - base, 11, 2, false);
    g.translate(0, (base + top) / 2, 0);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const rr = Math.hypot(x, z);
      if (rr < 1e-4) continue;
      const a = Math.atan2(z, x);
      // Ragged rim (function of angle, so the seam stays closed) and branch tips drooping down.
      const rag = 1 + 0.16 * Math.sin(a * 5 + k * 1.7) + 0.09 * Math.sin(a * 11 + k * 3.1);
      const rim = rr / r;
      pos.setXYZ(i, x * rag, y - 0.05 * rim * rim * r, z * rag);
    }
    parts.push(paint(g, (p, c) => {
      const rim = Math.min(1, Math.hypot(p.x, p.z) / r);
      c.copy(NEEDLE_DARK).lerp(NEEDLE, 0.25 + 0.75 * rim).lerp(NEEDLE_TIP, 0.25 * rim * rim + 0.15 * t);
    }, 0.55, new THREE.Vector3(0, base, 0)));
  }
  return mergeGeometries(parts);
}

// Hardwood (maple, birch, poplar): a few lumpy lobes making an irregular crown.
const LEAF_DARK = new THREE.Color(0x24401a), LEAF = new THREE.Color(0x4f7a2e), LEAF_LIGHT = new THREE.Color(0x7d9e45);
export function hardwoodGeometry(near) {
  const crownCol = (p, c) => {
    const up = THREE.MathUtils.clamp((p.y - 0.25) / 0.7, 0, 1);
    c.copy(LEAF_DARK).lerp(LEAF, 0.35 + 0.65 * up).lerp(LEAF_LIGHT, 0.35 * up * up);
  };
  if (!near) {
    return mergeGeometries([
      trunk(0.09, 0.06, 0.45, 5),
      paint(new THREE.IcosahedronGeometry(1, 1).scale(1, 0.4, 1).translate(0, 0.58, 0), crownCol, 0.6, new THREE.Vector3(0, 0.58, 0)),
    ]);
  }
  const parts = [trunk(0.09, 0.05, 0.55, 6)];
  // Two main limbs so the trunk doesn't end in mid-air.
  for (const [ax, az] of [[0.25, 0.1], [-0.2, -0.15]]) {
    const limb = new THREE.CylinderGeometry(0.025, 0.04, 0.3, 4, 1, true);
    limb.rotateZ(-ax * 1.6).rotateX(az * 1.6).translate(ax * 0.5, 0.6, az * 0.5);
    parts.push(paint(limb, (p, c) => c.copy(BARK)));
  }
  // A dark core so there are no see-through gaps, then many small leaf clusters over its surface,
  // each a slightly different shade. Normals point out from the crown centre for soft lighting.
  const centre = new THREE.Vector3(0, 0.6, 0);
  parts.push(paint(new THREE.IcosahedronGeometry(1, 1).scale(0.62, 0.27, 0.62).translate(0, 0.6, 0),
    (p, c) => c.copy(LEAF_DARK).lerp(LEAF, 0.35), 0.7, centre));
  const CLUSTERS = 16;
  for (let k = 0; k < CLUSTERS; k++) {
    const a = k * 2.39996, t = (k + 0.5) / CLUSTERS;           // golden-angle spiral over the dome
    const el = Math.asin(1 - 1.25 * t);                         // from the top down to a little below the middle
    const x = Math.cos(a) * Math.cos(el) * 0.62, z = Math.sin(a) * Math.cos(el) * 0.62, y = 0.6 + Math.sin(el) * 0.26;
    const r = 0.26 + 0.12 * hash(k * 3.3), ry = 0.16 + 0.07 * hash(k * 5.1);
    const g = new THREE.IcosahedronGeometry(1, 0).scale(r, ry, r).rotateY(hash(k) * 6.28).translate(x, y, z);
    const tint = 0.85 + 0.3 * hash(k * 7.7);
    parts.push(paint(g, (p, c) => { crownCol(p, c); c.multiplyScalar(tint); }, 0.5, centre));
  }
  return mergeGeometries(parts);
}

// Standard material with vertex colours and wind: the crown sways a few centimetres, more at the
// top, each tree slightly out of phase with its neighbours.
export function treeMaterial(windTime) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.windTime = windTime;
    shader.vertexShader = "uniform float windTime;\n" + shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
      #ifdef USE_INSTANCING
      {
        vec3 ip = instanceMatrix[3].xyz;
        float ph = ip.x * 0.071 + ip.z * 0.053;
        float sway = transformed.y * transformed.y;
        transformed.x += (sin(windTime * 1.1 + ph) * 0.6 + sin(windTime * 2.7 + ph * 1.7) * 0.25) * 0.035 * sway;
        transformed.z += cos(windTime * 0.9 + ph * 1.3) * 0.025 * sway;
      }
      #endif`);
  };
  m.customProgramCacheKey = () => "tree-wind";
  return m;
}
