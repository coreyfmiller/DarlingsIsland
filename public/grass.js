// Grass near the camera: instanced clumps of blades on open ground within a radius set by the
// quality preset. The field is rebuilt around the camera when it moves, tinted from the overview
// photo so hay fields stay tan and lawns stay green, and it fades out toward its edge.
import * as THREE from "three";

// Pixels of an image as a Uint8ClampedArray (RGBA).
function pixels(img) {
  const c = document.createElement("canvas");
  c.width = img.width; c.height = img.height;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, c.width, c.height).data;
}

function clumpGeometry() {
  const pos = [], col = [], nor = [];
  const base = new THREE.Color(0x2c3a17), tip = new THREE.Color(0xb7c27a);
  const BLADES = 14;
  for (let i = 0; i < BLADES; i++) {
    const a = (i / BLADES) * Math.PI * 2 + i * 1.7;
    const r = 0.04 + 0.26 * ((i * 0.618) % 1);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = 0.7 + 0.3 * ((i * 0.37) % 1);
    const lean = 0.18 + 0.12 * ((i * 0.73) % 1);
    const w = 0.025;
    const px = -Math.sin(a) * w, pz = Math.cos(a) * w;  // blade width across the lean direction
    const tx = x + Math.cos(a) * lean, tz = z + Math.sin(a) * lean;
    // Two-triangle blade: wide base, narrow middle, point.
    const mx = x + Math.cos(a) * lean * 0.35, mz = z + Math.sin(a) * lean * 0.35, mh = h * 0.55;
    const v = [
      [x - px, 0, z - pz], [x + px, 0, z + pz], [mx + px * 0.7, mh, mz + pz * 0.7],
      [x - px, 0, z - pz], [mx + px * 0.7, mh, mz + pz * 0.7], [mx - px * 0.7, mh, mz - pz * 0.7],
      [mx - px * 0.7, mh, mz - pz * 0.7], [mx + px * 0.7, mh, mz + pz * 0.7], [tx, h, tz],
    ];
    for (const p of v) {
      pos.push(...p);
      const c = base.clone().lerp(tip, p[1] / h);
      col.push(c.r, c.g, c.b);
      nor.push(0, 1, 0); // lit like the ground it grows from
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return g;
}

// allowAt(u, v) -> density 0..1 (land class, roads, planner paint); heightAt(u, v) for the ground.
export function makeGrass({ radius, density, W, H, heightAt, toX, toZ, allowAt, overviewImage, windTime }) {
  const SPACING = 0.6 / Math.sqrt(density);
  const max = Math.ceil((Math.PI * radius * radius) / (SPACING * SPACING));
  const photo = pixels(overviewImage), PW = overviewImage.width, PH = overviewImage.height;

  const material = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.9, metalness: 0 });
  const uniforms = { windTime, grassRadius: { value: radius } };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = "uniform float windTime;\nuniform float grassRadius;\n" + shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
      {
        vec3 ip = instanceMatrix[3].xyz;
        float d = length(ip.xz - cameraPosition.xz);
        transformed *= 1.0 - smoothstep(grassRadius * 0.65, grassRadius, d); // shrink away at the edge
        float bend = transformed.y * transformed.y;
        float ph = ip.x * 0.31 + ip.z * 0.23;
        transformed.x += (sin(windTime * 1.7 + ph) + 0.4 * sin(windTime * 4.1 + ph * 2.3)) * 0.12 * bend;
        transformed.z += cos(windTime * 1.3 + ph * 1.1) * 0.08 * bend;
      }`);
  };
  material.customProgramCacheKey = () => "grass";

  const mesh = new THREE.InstancedMesh(clumpGeometry(), material, max);
  mesh.count = 0;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);

  const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const c = new THREE.Color();
  let centreU = Infinity, centreV = Infinity;

  // Refills the field around (u, v). Grid points are fixed in the world, so clumps don't swim.
  function rebuild(u, v) {
    centreU = u; centreV = v;
    let n = 0;
    const i0 = Math.floor((u - radius) / SPACING), i1 = Math.ceil((u + radius) / SPACING);
    const j0 = Math.floor((v - radius) / SPACING), j1 = Math.ceil((v + radius) / SPACING);
    for (let j = j0; j <= j1 && n < max; j++) {
      for (let i = i0; i <= i1 && n < max; i++) {
        const gu = (i + hash(i, j)) * SPACING, gv = (j + hash(j, i)) * SPACING;
        if ((gu - u) ** 2 + (gv - v) ** 2 > radius * radius || gu < 0 || gv < 0 || gu >= W || gv >= H) continue;
        const dens = allowAt(gu, gv);
        if (dens <= 0 || hash(i * 0.7, j * 1.3) > dens) continue;
        // Colour from the photo (lifted and a little more saturated), with some variation.
        const k = (Math.min(PH - 1, Math.floor((gv / H) * PH)) * PW + Math.min(PW - 1, Math.floor((gu / W) * PW))) * 4;
        c.setRGB(photo[k] / 255, photo[k + 1] / 255, photo[k + 2] / 255, THREE.SRGBColorSpace);
        const l = (c.r + c.g + c.b) / 3;
        c.setRGB(l + (c.r - l) * 1.3, l + (c.g - l) * 1.3, l + (c.b - l) * 1.3).multiplyScalar(2.1 * (0.8 + 0.4 * hash(i * 3.1, j * 1.7)));
        mesh.instanceColor.setXYZ(n, Math.min(1.4, c.r), Math.min(1.4, c.g), Math.min(1.4, c.b));
        const hgt = 0.3 + 0.35 * hash(i * 1.9, j * 2.3);
        p.set(toX(gu), heightAt(gu, gv) - 0.02, toZ(gv));
        q.setFromAxisAngle(up, hash(i, j * 5.0) * Math.PI * 2);
        s.set(1.2 + 0.8 * hash(j, i * 2.0), hgt, 1.2 + 0.8 * hash(j * 2.0, i));
        mesh.setMatrixAt(n++, m.compose(p, q, s));
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
  }

  // Call each frame: shows grass when the camera is low, refilling after it moves a few metres.
  function update(camera) {
    const u = camera.position.x + W / 2, v = camera.position.z + H / 2;
    const above = camera.position.y - heightAt(u, v);
    mesh.visible = above < radius * 1.5;
    if (!mesh.visible) return;
    if (Math.hypot(u - centreU, v - centreV) > radius * 0.15) rebuild(u, v);
  }
  return { mesh, update, allowAt, refresh: () => { centreU = Infinity; } };
}

// Land class grid from ground.png's red channel (low 4 bits), for CPU-side lookups.
export function groundClasses(groundImage) {
  const px = pixels(groundImage), n = groundImage.width * groundImage.height;
  const cls = new Uint8Array(n);
  for (let i = 0; i < n; i++) cls[i] = px[i * 4] & 15;
  return { cls, w: groundImage.width, h: groundImage.height };
}
