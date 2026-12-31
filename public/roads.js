// Road surfaces: a ribbon draped on the terrain along each NB Road Network centreline, drawn with
// asphalt (or gravel) texture, gravel shoulders and painted lines. The ribbons are bucketed by
// terrain chunk, with one version per terrain level of detail (heights taken from that level's
// coarser mesh so the road sits on it), so roads show at every distance. Bridges get a level deck
// (bridges.js).
import * as THREE from "three";
import { makeDecks, makeBridgeMeshes } from "./bridges.js";

const LANE = 3.3;        // lane width, m
const SHOULDER = 1.3;    // gravel shoulder beyond the pavement, m
const LIFT = 0.1;        // road surface above the terrain, m
// Per terrain level of detail: resample spacing along the road (m), extra lift above that level's
// coarser terrain (m), and whether driveways are drawn.
const LEVELS = [
  { step: 2, lift: 0, driveways: true },
  { step: 6, lift: 0.25, driveways: true },
  { step: 12, lift: 0.6, driveways: false },
];

// Road kind from the name and speed limit. Names with any 60+ km/h segment count as through roads.
function classify(roads) {
  const fast = new Set(roads.filter((r) => r.speed >= 60 || /^Route /.test(r.name ?? "")).map((r) => r.name));
  return roads.map((r) => {
    if (r.bridge && !r.driveway) return { ...r, markings: r.paved ? 1 : 0, halfWidth: Math.max(3.3, (r.lanes * LANE) / 2), shoulder: 0.4, rank: 2 };
    if (r.driveway) return { ...r, markings: 0, halfWidth: r.paved ? 1.8 : 1.6, shoulder: 0.4, rank: -1 };
    const divided = /bound$/.test(r.name ?? "");
    const major = divided || (r.name && fast.has(r.name));
    // markings: 0 none, 1 yellow dashed centre + white edges, 2 white dashed lane line + white edges
    const markings = !r.paved ? 0 : divided ? 2 : major && r.lanes >= 2 ? 1 : 0;
    const halfWidth = r.paved ? Math.max(2.2, (r.lanes * LANE) / 2) : Math.max(1.8, r.lanes * 1.4);
    const rank = divided ? 3 : major ? 2 : r.paved ? 1 : 0;
    return { ...r, markings, halfWidth, shoulder: divided ? 2.2 : r.paved ? SHOULDER : 0.6, rank };
  });
}

// Resamples a polyline at about STEP metres, returning points with cumulative distance.
function resample(pts, STEP) {
  const out = [{ u: pts[0][0], v: pts[0][1], s: 0 }];
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    const [u0, v0] = pts[i - 1], [u1, v1] = pts[i];
    const len = Math.hypot(u1 - u0, v1 - v0);
    if (len < 0.01) continue;
    const n = Math.max(1, Math.ceil(len / STEP));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      out.push({ u: u0 + (u1 - u0) * t, v: v0 + (v1 - v0) * t, s: s + len * t });
    }
    s += len;
  }
  return out;
}

// coarseHeightAt(u, v, level) is the height of that level's terrain mesh (level 0 = heightAt).
export async function makeRoads({ roads, heightAt, coarseHeightAt, toX, toZ, chunkSize, W, H, waterLevel, covered = [], maxAniso = 8 }) {
  // Height of the road surface above the terrain on a 2 m grid (cm), so vehicles ride on it.
  const GC = 2, gw = Math.ceil(W / GC), gh = Math.ceil(H / GC);
  const liftGrid = new Uint8Array(gw * gh);
  const markLift = (u, v, cm) => {
    const i = Math.floor(u / GC), j = Math.floor(v / GC);
    if (i >= 0 && j >= 0 && i < gw && j < gh) liftGrid[j * gw + i] = Math.max(liftGrid[j * gw + i], cm);
  };
  const loader = new THREE.TextureLoader();
  const tex = async (name, srgb) => {
    const t = await loader.loadAsync(`textures/${name}.jpg`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return t;
  };
  const [asphaltC, asphaltN, gravelC, gravelN] = await Promise.all([
    tex("asphalt_color", true), tex("asphalt_normal", false), tex("gravel_color", true), tex("gravel_normal", false),
  ]);

  // Per level and chunk: arrays of vertex data.
  const buckets = new Map();
  const bucket = (level, u, v) => {
    const key = `${level}:${Math.floor(u / chunkSize)}_${Math.floor(v / chunkSize)}`;
    if (!buckets.has(key)) buckets.set(key, { pos: [], uv: [], info: [], idx: [] });
    return buckets.get(key);
  };

  const list = classify(roads);
  const { decks, deckAt } = makeDecks(list.filter((r) => r.bridge), heightAt);
  const emit = (r, ri, level) => {
    const L = LEVELS[level];
    // The covered bridge's own plank floor is its surface.
    if (r.pts.length < 2 || (r.driveway && !L.driveways) || r.bridge === "covered") return;
    const P = resample(r.pts, L.step);
    if (P.length < 2) return;
    const ground = level === 0 ? heightAt : (u, v) => coarseHeightAt(u, v, level);
    const hw = r.halfWidth, sh = r.shoulder;
    // Cross-section offsets (m from the centreline). The outer edge sinks into the ground so the
    // shoulder meets the terrain without a visible lip. Far levels need fewer points across.
    const offs = level === 0 ? [-hw - sh, -hw, -hw * 0.5, 0, hw * 0.5, hw, hw + sh] : [-hw - sh, -hw, hw, hw + sh];
    const lift = LIFT + r.rank * 0.025 + (ri % 7) * 0.002; // busier roads draw over side roads
    // Unit normals (to the left of travel) at each point, mitred at the joins.
    const nrm = P.map((p, i) => {
      const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
      const du = b.u - a.u, dv = b.v - a.v, l = Math.hypot(du, dv) || 1;
      return [-dv / l, du / l];
    });
    // Emit quads segment by segment into the chunk of the segment's midpoint.
    const liftCm = Math.round(lift * 100);
    if (level === 0) P.forEach((p, i) => { for (let o = -hw; o <= hw; o += 1) markLift(p.u + nrm[i][0] * o, p.v + nrm[i][1] * o, liftCm); });
    for (let i = 0; i < P.length - 1; i++) {
      const p0 = P[i], p1 = P[i + 1];
      const B = bucket(level, (p0.u + p1.u) / 2, (p0.v + p1.v) / 2);
      const base = B.pos.length / 3;
      for (const [p, n] of [[p0, nrm[i]], [p1, nrm[i + 1]]]) {
        for (const o of offs) {
          const u = p.u + n[0] * o, v = p.v + n[1] * o;
          const edge = Math.abs(o) > hw + 0.01;
          const deck = deckAt(u, v);
          const h = deck > -Infinity ? Math.max(deck, ground(u, v)) + lift : ground(u, v) + (edge ? (level === 0 ? -0.04 : L.lift - 0.05) : lift + L.lift);
          B.pos.push(toX(u), h, toZ(v));
          B.uv.push(o, p.s);
          B.info.push(hw, sh, r.markings, r.paved ? 1 : 0);
        }
      }
      const m = offs.length;
      for (let k = 0; k < m - 1; k++) {
        const a = base + k, b = base + k + 1, c = base + m + k, d = base + m + k + 1;
        B.idx.push(a, b, c, b, d, c);
      }
    }
  };
  list.forEach((r, ri) => { for (let level = 0; level < LEVELS.length; level++) emit(r, ri, level); });

  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
  const uniforms = {
    asphaltC: { value: asphaltC }, asphaltN: { value: asphaltN },
    gravelC: { value: gravelC }, gravelN: { value: gravelN },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `
      attribute vec4 rinfo;
      varying vec4 vInfo;
      varying vec2 vRoad;
      varying vec3 vWorld;
      ` + shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
      vInfo = rinfo;
      vRoad = uv;
      vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = `
      uniform sampler2D asphaltC, asphaltN, gravelC, gravelN;
      varying vec4 vInfo;
      varying vec2 vRoad;
      varying vec3 vWorld;
      float rHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float rNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(rHash(i), rHash(i + vec2(1, 0)), f.x), mix(rHash(i + vec2(0, 1)), rHash(i + vec2(1, 1)), f.x), f.y);
      }
      float rFbm(vec2 p) { return 0.5 * rNoise(p) + 0.3 * rNoise(p * 2.3) + 0.2 * rNoise(p * 5.1); }
      float rPaint; float rWet; float rShoulder;
      ` + shader.fragmentShader
      .replace("#include <map_fragment>", `#include <map_fragment>
      {
        float across = vRoad.x, along = vRoad.y, a = abs(across);
        float hw = vInfo.x, sh = vInfo.y, marks = vInfo.z, paved = vInfo.w;
        vec2 p = vWorld.xz;
        // Ragged outer edge of the shoulder where it meets the grass.
        if (a > hw + sh * (0.45 + 0.5 * rNoise(vec2(along * 0.4, across)))) discard;
        rShoulder = smoothstep(hw - 0.05, hw + 0.1 + 0.15 * rNoise(vec2(along * 0.7, 3.0)), a);

        vec3 gravel = texture2D(gravelC, p / 1.4).rgb;
        gravel = mix(vec3(dot(gravel, vec3(0.333))), gravel, 0.55) * vec3(0.92, 0.88, 0.80);
        vec3 col;
        if (paved > 0.5) {
          vec3 asph = texture2D(asphaltC, p / 3.0).rgb * 0.42;
          float big = rFbm(p * 0.08);
          // Weathering: lighter, greyer old patches; darker repaired patches and wheel tracks.
          asph *= mix(0.85, 1.12, big);
          float patchy = smoothstep(0.72, 0.76, rNoise(p * 0.11 + 17.0));
          asph = mix(asph, asph * 0.62, patchy);
          float nLanes = max(1.0, floor(hw * 2.0 / 3.3 + 0.5));
          float laneW = 2.0 * hw / nLanes;
          float inLane = mod(across + hw, laneW);
          float track = smoothstep(0.55, 0.0, abs(abs(inLane - laneW * 0.5) - 0.85));
          asph *= 1.0 - 0.10 * track;
          // Crack sealing: thin dark wiggly lines.
          float crack = 1.0 - smoothstep(0.0, 0.025, abs(rNoise(p * 0.35) - 0.5) - 0.0);
          asph *= 1.0 - 0.45 * crack * step(0.55, rNoise(p * 0.05 + 3.0));
          col = asph;
          // Painted lines (worn in places).
          rPaint = 0.0;
          vec3 paint = vec3(0.0);
          float wear = 0.55 + 0.45 * smoothstep(0.2, 0.7, rNoise(p * 1.7));
          if (marks > 0.5) {
            float edgeL = step(abs(a - (hw - 0.3)), 0.075);
            paint += vec3(0.86, 0.86, 0.84) * edgeL; rPaint += edgeL;
            float dash = step(fract(along / 9.0), 0.333);
            float centre = step(a, 0.06) * dash;
            vec3 cc = marks < 1.5 ? vec3(0.85, 0.62, 0.08) : vec3(0.86, 0.86, 0.84);
            paint += cc * centre; rPaint += centre;
          }
          // Thin lines alias far away; fade them out with distance.
          rPaint = clamp(rPaint, 0.0, 1.0) * wear * (1.0 - smoothstep(350.0, 900.0, length(vWorld - cameraPosition)));
          col = mix(col, paint / max(rPaint, 0.001) * wear, rPaint);
        } else {
          // Gravel road: packed fines with loose stone at the edges and the crown between tracks.
          vec3 fines = mix(vec3(0.50, 0.45, 0.37), vec3(0.62, 0.56, 0.46), rFbm(p * 0.4));
          float track = smoothstep(0.45, 0.1, abs(a - 0.9));
          col = mix(gravel * 1.15, fines, 0.55 + 0.3 * track);
          rPaint = 0.0;
        }
        col = mix(col, gravel * 0.85, rShoulder);
        diffuseColor.rgb = col;
      }`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
      {
        vec3 dn = (paved_sel(vInfo.w, rShoulder) ? texture2D(asphaltN, vWorld.xz / 3.0).xyz : texture2D(gravelN, vWorld.xz / 1.4).xyz) * 2.0 - 1.0;
        vec3 tilt = vec3(dn.x, 0.0, -dn.y) * mix(0.35, 0.9, rShoulder) * (1.0 - rPaint);
        normal = normalize(normal + (viewMatrix * vec4(tilt, 0.0)).xyz);
      }`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, 0.6, rPaint);`)
      .replace("void main() {", "bool paved_sel(float paved, float sh) { return paved > 0.5 && sh < 0.5; }\nvoid main() {");
  };
  material.customProgramCacheKey = () => "roads-v3";

  const meshes = new Map();
  for (const [key, B] of buckets) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(B.pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(B.uv, 2));
    g.setAttribute("rinfo", new THREE.Float32BufferAttribute(B.info, 4));
    g.setIndex(B.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, material);
    m.receiveShadow = true;
    m.visible = false;
    m.raycast = () => {}; // clicks go to the terrain underneath
    meshes.set(key, m);
  }
  const group = new THREE.Group();
  group.name = "roads";
  for (const m of meshes.values()) group.add(m);
  const bridges = makeBridgeMeshes({ decks, covered, heightAt, toX, toZ, waterLevel, lift: LIFT + 0.05 });
  group.add(bridges);

  // Shows a chunk's ribbons for the terrain level it is drawn at (null hides them).
  function setChunkVisible(c, r, level) {
    for (let l = 0; l < LEVELS.length; l++) {
      const m = meshes.get(`${l}:${c}_${r}`);
      if (m) m.visible = l === level;
    }
  }
  // Ground height including the road surface and bridge decks, for vehicles.
  const surfaceAt = (u, v) => {
    const i = Math.floor(u / GC), j = Math.floor(v / GC);
    const l = i >= 0 && j >= 0 && i < gw && j < gh ? liftGrid[j * gw + i] : 0;
    return Math.max(heightAt(u, v) + l / 100, deckAt(u, v) + LIFT + 0.05);
  };
  const onRoad = (u, v) => {
    const i = Math.floor(u / GC), j = Math.floor(v / GC);
    return i >= 0 && j >= 0 && i < gw && j < gh && liftGrid[j * gw + i] > 0;
  };
  return { group, setChunkVisible, surfaceAt, onRoad, deckAt, bridges, count: meshes.size, list };
}
