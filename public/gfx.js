// Graphics: quality presets, sky and image-based lighting, atmosphere, water, and the terrain shader
// (aerial photo + close-up detail textures + baked ambient occlusion + the planner's paint).
import * as THREE from "three";
import { Sky } from "three/addons/objects/Sky.js";
import { Water } from "three/addons/objects/Water.js";

// ------------------------------------------------------------------------------------------------
// Quality presets. Chosen with ?quality=... or the Graphics menu (saved in localStorage).

export const QUALITY = {
  low:    { name: "Low",    pixelRatio: 1,   shadowMap: 2048, waterRes: 256,  waterEvery: 4, hdDist: 0,   detail: false, grass: 0,   grassDensity: 0,   filler: 0,   nearTrees: 0,   aniso: 4 },
  medium: { name: "Medium", pixelRatio: 1,   shadowMap: 2048, waterRes: 512,  waterEvery: 2, hdDist: 450, detail: true,  grass: 35,  grassDensity: 0.5, filler: 180, nearTrees: 250, aniso: 8 },
  high:   { name: "High",   pixelRatio: 1.5, shadowMap: 4096, waterRes: 1024, waterEvery: 1, hdDist: 700, detail: true,  grass: 60,  grassDensity: 0.8, filler: 320, nearTrees: 450, aniso: 16 },
  ultra:  { name: "Ultra",  pixelRatio: 2,   shadowMap: 4096, waterRes: 2048, waterEvery: 1, hdDist: 1000, detail: true, grass: 90,  grassDensity: 1.0, filler: 500, nearTrees: 700, aniso: 16 },
};
export function pickQuality() {
  const q = new URLSearchParams(location.search).get("quality") ?? localStorage.getItem("darlings-quality") ?? "high";
  return QUALITY[q] ? q : "high";
}

// Land classes in ground.png (see scripts/groundinfo.mjs).
export const CLASS = { WATER: 0, WET: 1, BUILT: 2, ROAD: 3, TREED: 4, STEEP: 5, FARM_FLAT: 6, FARM_GENTLE: 7, FARM_MODERATE: 8, BEACH: 9 };
// Detail texture layers (public/textures/<name>_color.jpg / _normal.jpg), with tile size in metres.
export const DETAIL = [
  { name: "grass", tile: 2.5 }, { name: "meadow", tile: 4 }, { name: "forest", tile: 3 }, { name: "dirt", tile: 4 },
  { name: "gravel", tile: 2 }, { name: "rock", tile: 6 }, { name: "asphalt", tile: 4 },
];
export const LAYER = Object.fromEntries(DETAIL.map((d, i) => [d.name, i]));

// ------------------------------------------------------------------------------------------------
// Textures

async function imagePixels(url, size) {
  const img = await new THREE.ImageLoader().loadAsync(url);
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, size, size);
  return g.getImageData(0, 0, size, size).data;
}
// Detail colour and normal maps as two texture arrays (one sampler each), plus each layer's average
// colour (used to modulate the photo without shifting its overall colour).
export async function loadDetailTextures(size = 1024) {
  const n = DETAIL.length;
  const colour = new Uint8Array(size * size * 4 * n), normal = new Uint8Array(size * size * 4 * n);
  const avg = [];
  await Promise.all(DETAIL.map(async (d, i) => {
    const [c, nm] = await Promise.all([imagePixels(`textures/${d.name}_color.jpg`, size), imagePixels(`textures/${d.name}_normal.jpg`, size)]);
    colour.set(c, i * size * size * 4);
    normal.set(nm, i * size * size * 4);
    let r = 0, g = 0, b = 0;
    for (let k = 0; k < c.length; k += 64) { r += c[k]; g += c[k + 1]; b += c[k + 2]; }
    const m = c.length / 64;
    avg[i] = new THREE.Color().setRGB(r / m / 255, g / m / 255, b / m / 255, THREE.SRGBColorSpace);
  }));
  const make = (data, srgb) => {
    const t = new THREE.DataArrayTexture(data, size, size, n);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { colour: make(colour, true), normal: make(normal, false), avg };
}

export async function loadGroundInfo() {
  const t = await new THREE.TextureLoader().loadAsync("data/ground.png");
  t.flipY = false; // row 0 is the north edge, like the plan overlay
  t.colorSpace = THREE.NoColorSpace;
  t.generateMipmaps = false;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// ------------------------------------------------------------------------------------------------
// Terrain shader. One patch for every terrain material (near photo chunks and the overview):
//  - ambient occlusion from ground.png, a slight colour grade, wet shoreline band
//  - close-up detail: the photo modulated by a tiled texture chosen from the land class and the
//    photo's own colour (green -> grass, tan -> dirt, grey -> gravel), forest floor under canopy,
//    rock on steep banks; plus detail normals. Fades out by ~250 m.
//  - the planner's paint (cleared land drawn with the grass / crop textures).

export function makeTerrainPatcher({ planUniforms, planKeys, groundTex, detail, size, waterLevel, quality }) {
  const N = planKeys.length + 1;
  const idx = (k) => planKeys.indexOf(k) + 1;
  const uniforms = {
    ...planUniforms,
    groundTex: { value: groundTex },
    groundRes: { value: new THREE.Vector2(groundTex.image.width, groundTex.image.height) },
    detailCol: { value: detail?.colour ?? null },
    detailNrm: { value: detail?.normal ?? null },
    detailAvg: { value: detail?.avg ?? DETAIL.map(() => new THREE.Color(0.5, 0.5, 0.5)) },
    detailTile: { value: DETAIL.map((d) => 1 / d.tile) },
    waterLevel: { value: waterLevel },
    marshGreen: { value: 1 }, // 1 = recolour mapped wetland in summer greens, 0 = raw photo
    beachSand: { value: 1 }, // 1 = paint detected beaches as sand, 0 = raw photo
    gridMode: { value: 0 },  // ground grid: 0 off, 1 on cleared land (planner), 2 everywhere
  };
  const useDetail = !!detail && quality.detail;
  patch.uniforms = uniforms;
  return patch;
  function patch(material) {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = "varying vec3 vWorld;\nvarying vec3 vWorldN;\n" + shader.vertexShader.replace(
        "#include <begin_vertex>", "#include <begin_vertex>\nvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWorldN = normalize(mat3(modelMatrix) * objectNormal);");
      shader.fragmentShader = `
        ${useDetail ? "#define USE_DETAIL" : ""}
        varying vec3 vWorld;
        varying vec3 vWorldN;
        uniform sampler2D planMask;
        uniform vec2 planSize;
        uniform vec3 planColors[${N}];
        uniform float planOpacity[${N}];
        uniform sampler2D groundTex;
        uniform vec2 groundRes;
        uniform float waterLevel;
        uniform float marshGreen;
        uniform float beachSand;
        uniform float gridMode;
        #ifdef USE_DETAIL
        uniform highp sampler2DArray detailCol;
        uniform highp sampler2DArray detailNrm;
        uniform vec3 detailAvg[${DETAIL.length}];
        uniform float detailTile[${DETAIL.length}];
        #endif
        float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float gNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(gHash(i), gHash(i + vec2(1, 0)), f.x), mix(gHash(i + vec2(0, 1)), gHash(i + vec2(1, 1)), f.x), f.y);
        }
        #ifdef USE_DETAIL
        // Two scales blended so the tiling doesn't show.
        vec3 dCol(int l, vec2 p) {
          float s = detailTile[l];
          vec3 a = texture(detailCol, vec3(p * s, float(l))).rgb;
          vec3 b = texture(detailCol, vec3(p * s * 0.27 + 0.37, float(l))).rgb;
          return mix(a, b, 0.35 + 0.3 * gNoise(p * 0.05));
        }
        vec3 dNrm(int l, vec2 p) {
          float s = detailTile[l];
          return texture(detailNrm, vec3(p * s, float(l))).xyz * 2.0 - 1.0;
        }
        #endif
        int gClass; float gCanopy; float gAO; float gNear; float gLayerW[${DETAIL.length}];
        ` + shader.fragmentShader
        .replace("#include <map_fragment>", `#include <map_fragment>
        {
          vec2 gUV = (vWorld.xz + 0.5 * planSize) / planSize;
          ivec2 gPix = clamp(ivec2(gUV * groundRes), ivec2(0), ivec2(groundRes) - 1);
          int raw = int(texelFetch(groundTex, gPix, 0).r * 255.0 + 0.5);
          gClass = raw - (raw / 16) * 16;
          gCanopy = float(raw / 16) * 3.0;
          gAO = texture2D(groundTex, gUV).b;
          float dist = length(vWorld - cameraPosition);
          gNear = 1.0 - smoothstep(60.0, 260.0, dist);
          for (int i = 0; i < ${DETAIL.length}; i++) gLayerW[i] = 0.0;

          vec3 photo = diffuseColor.rgb;
          // Colour grade: a little more saturation and warmth than the raw photo.
          float luma = dot(photo, vec3(0.299, 0.587, 0.114));
          photo = mix(vec3(luma), photo, 1.18) * vec3(1.03, 1.02, 0.96);
          // Marsh: the photos were taken in spring flood, so mapped wetland shows as brown dead grass,
          // bare shrubs and grey flood water. Recolour it in summer greens, keeping the photo's light
          // and dark pattern (bright shrubs -> light green, dark wet ground -> deep green). Five taps
          // of the land class soften the edge of the wetland outline.
          if (marshGreen > 0.0) {
            float wetW = 0.0;
            for (int k = 0; k < 5; k++) {
              ivec2 o = k == 0 ? ivec2(0) : k == 1 ? ivec2(2, 0) : k == 2 ? ivec2(-2, 0) : k == 3 ? ivec2(0, 2) : ivec2(0, -2);
              int rk = int(texelFetch(groundTex, clamp(gPix + o, ivec2(0), ivec2(groundRes) - 1), 0).r * 255.0 + 0.5);
              wetW += (rk - (rk / 16) * 16) == ${CLASS.WET} ? 0.2 : 0.0;
            }
            if (wetW > 0.0) {
              float t = smoothstep(0.015, 0.22, luma);
              float n = gNoise(vWorld.xz * 0.045) * 0.6 + gNoise(vWorld.xz * 0.21) * 0.4;
              vec3 deep = mix(vec3(0.030, 0.052, 0.014), vec3(0.042, 0.060, 0.012), n);
              vec3 light = mix(vec3(0.150, 0.215, 0.045), vec3(0.205, 0.235, 0.060), n);
              vec3 marsh = mix(deep, light, t);
              // Already-green pixels keep more of the photo.
              float green = smoothstep(0.0, 0.03, photo.g - max(photo.r, photo.b));
              photo = mix(photo, marsh, wetW * marshGreen * (1.0 - 0.6 * green));
              luma = dot(photo, vec3(0.299, 0.587, 0.114));
            }
          }
          // Beaches (detected in groundinfo.mjs): under spring flood water in the photos, sand and
          // gravel in summer. Light tan, keeping a little of the photo's light and dark pattern.
          if (beachSand > 0.0) {
            float bW = 0.0;
            for (int k = 0; k < 5; k++) {
              ivec2 o = k == 0 ? ivec2(0) : k == 1 ? ivec2(1, 0) : k == 2 ? ivec2(-1, 0) : k == 3 ? ivec2(0, 1) : ivec2(0, -1);
              int rk = int(texelFetch(groundTex, clamp(gPix + o, ivec2(0), ivec2(groundRes) - 1), 0).r * 255.0 + 0.5);
              bW += (rk - (rk / 16) * 16) == ${CLASS.BEACH} ? 0.2 : 0.0;
            }
            if (bW > 0.0) {
              float n = gNoise(vWorld.xz * 0.07) * 0.6 + gNoise(vWorld.xz * 0.9) * 0.4;
              vec3 sand = mix(vec3(0.30, 0.245, 0.16), vec3(0.42, 0.35, 0.235), n);
              sand *= 0.85 + 0.3 * smoothstep(0.02, 0.25, luma);
              photo = mix(photo, sand, smoothstep(0.0, 0.8, bW) * beachSand);
              luma = dot(photo, vec3(0.299, 0.587, 0.114));
            }
          }
          diffuseColor.rgb = photo;

          #ifdef USE_DETAIL
          if (gNear > 0.0 && gClass != ${CLASS.WATER}) {
            vec2 p = vWorld.xz;
            float sat = max(photo.r, max(photo.g, photo.b)) - min(photo.r, min(photo.g, photo.b));
            float green = smoothstep(0.0, 0.04, photo.g - max(photo.r, photo.b) * 0.92);
            float bright = smoothstep(0.10, 0.28, luma);
            // Ground cover from the photo's colour: green -> grass/meadow, bright and grey -> gravel,
            // otherwise dirt.
            float wGrass = green;
            float wGravel = (1.0 - green) * bright * (1.0 - smoothstep(0.04, 0.12, sat));
            float wDirt = max(0.0, 1.0 - wGrass - wGravel);
            float meadowMix = gNoise(p * 0.02);
            gLayerW[${LAYER.grass}] = wGrass * (1.0 - meadowMix);
            gLayerW[${LAYER.meadow}] = wGrass * meadowMix;
            gLayerW[${LAYER.gravel}] = wGravel;
            gLayerW[${LAYER.dirt}] = wDirt;
            // Under tree canopy the photo shows treetops; the ground there is forest floor.
            float forest = smoothstep(2.0, 6.0, gCanopy) * (gClass == ${CLASS.BUILT} ? 0.5 : 1.0);
            if (gClass == ${CLASS.TREED}) forest = max(forest, 0.85);
            for (int i = 0; i < ${DETAIL.length}; i++) gLayerW[i] *= (1.0 - forest);
            gLayerW[${LAYER.forest}] += forest;
            // Steep banks (over about 35 degrees) show rock and bare earth.
            float steep = smoothstep(0.86, 0.72, vWorldN.y);
            for (int i = 0; i < ${DETAIL.length}; i++) gLayerW[i] *= (1.0 - steep);
            gLayerW[${LAYER.rock}] += steep * 0.65;
            gLayerW[${LAYER.dirt}] += steep * 0.35;
            if (gClass == ${CLASS.ROAD}) {
              for (int i = 0; i < ${DETAIL.length}; i++) gLayerW[i] *= 0.4;
              gLayerW[${LAYER.asphalt}] += 0.45;
              gLayerW[${LAYER.gravel}] += 0.15;
            }
            if (gClass == ${CLASS.BEACH} && beachSand > 0.5) {
              for (int i = 0; i < ${DETAIL.length}; i++) gLayerW[i] *= 0.2;
              gLayerW[${LAYER.gravel}] += 0.35;
              gLayerW[${LAYER.dirt}] += 0.45;
            }

            vec3 det = vec3(0.0), avg = vec3(0.0);
            float wsum = 0.0;
            for (int i = 0; i < ${DETAIL.length}; i++) {
              if (gLayerW[i] > 0.02) { det += gLayerW[i] * dCol(i, p); avg += gLayerW[i] * detailAvg[i]; wsum += gLayerW[i]; }
            }
            if (wsum > 0.0) {
              det /= wsum; avg /= wsum;
              // Modulate the photo by the texture's variation (keeps the photo's colour), and pull
              // forest areas toward the forest-floor colour since the photo there shows canopy.
              // Brightness ratio only (mostly), so a texture's own colour can't tint the photo pink or blue.
              vec3 ratioC = clamp(det / max(avg, vec3(0.02)), 0.0, 2.2);
              float ratioL = dot(ratioC, vec3(0.3, 0.55, 0.15));
              vec3 modulated = photo * mix(vec3(ratioL), ratioC, 0.25);
              vec3 floorCol = det * (0.55 + 0.9 * luma);
              float replace = gLayerW[${LAYER.forest}] / wsum * 0.75;
              diffuseColor.rgb = mix(photo, mix(modulated, floorCol, replace), gNear);
            }
          }
          #endif
          // Wet band just above the waterline: darker and a bit shiny.
          float wet = (1.0 - smoothstep(waterLevel + 0.05, waterLevel + 0.9, vWorld.y)) * step(waterLevel - 0.05, vWorld.y);
          diffuseColor.rgb *= 1.0 - 0.35 * wet;
          diffuseColor.rgb *= mix(0.55, 1.05, gAO);
        }
        // Planner paint. Cell value: area type index + 1 in the low 7 bits; bit 7 = trees removed.
        // Cleared cells replace the photo (which still shows the old trees) with grass, crop rows,
        // garden beds or pond water; uncleared types are tinted.
        {
          vec2 pUV = (vWorld.xz + 0.5 * planSize) / planSize;
          int praw = int(texture2D(planMask, pUV).r * 255.0 + 0.5);
          bool cleared = praw >= 128;
          int pi = cleared ? praw - 128 : praw;
          if (pi > 0 && pi < ${N}) {
            vec2 p = vWorld.xz;
            if (cleared) {
              #ifdef USE_DETAIL
              vec3 grassC = dCol(${LAYER.grass}, p) * 0.9;
              vec3 dirtC = dCol(${LAYER.dirt}, p) * 0.55;
              vec3 meadowC = dCol(${LAYER.meadow}, p);
              #else
              float n = 0.5 * gNoise(p * 0.6) + 0.3 * gNoise(p * 0.13) + 0.2 * gNoise(p * 2.7);
              vec3 grassC = mix(vec3(0.075, 0.16, 0.035), vec3(0.20, 0.30, 0.06), n);
              vec3 dirtC = vec3(0.11, 0.07, 0.035);
              vec3 meadowC = grassC;
              #endif
              vec3 c = grassC;
              if (pi == ${idx("farmland")}) {
                float row = smoothstep(0.35, 0.65, abs(fract(p.x / 1.5) - 0.5) * 2.0);
                c = mix(dirtC, grassC * vec3(0.9, 1.05, 0.7), row);
              } else if (pi == ${idx("garden")}) {
                float bed = step(0.45, fract(p.x / 2.4));
                c = mix(dirtC * 0.9, grassC * (0.8 + 0.4 * gNoise(p * 3.0)), bed);
              } else if (pi == ${idx("pond")}) {
                c = mix(vec3(0.025, 0.07, 0.10), vec3(0.04, 0.11, 0.15), gNoise(p * 0.3));
              } else if (pi == ${idx("clearOnly")} || pi == ${idx("pasture")}) {
                c = mix(grassC, meadowC, 0.5 * gNoise(p * 0.08));
              }
              diffuseColor.rgb = mix(c, planColors[pi], 0.08) * mix(0.6, 1.05, gAO);
            } else {
              diffuseColor.rgb = mix(diffuseColor.rgb, planColors[pi], planOpacity[pi]);
            }
          }
        }
        // Ground grid: 5 m lines with heavier 25 m lines, draped on the terrain so they bend with it.
        // Lines are coloured by the slope under them: green under 5 %, yellow around 10 %, orange 15 %,
        // red 20 % and steeper. Either on land cleared in the planner or everywhere.
        if (gridMode > 0.5) {
          vec2 gUV2 = (vWorld.xz + 0.5 * planSize) / planSize;
          bool clearedHere = int(texture2D(planMask, gUV2).r * 255.0 + 0.5) >= 128;
          if (gridMode > 1.5 || clearedHere) {
            vec2 p5 = vWorld.xz / 5.0, p25 = vWorld.xz / 25.0;
            vec2 d5 = abs(fract(p5 - 0.5) - 0.5) / max(fwidth(p5), vec2(1e-4));
            vec2 d25 = abs(fract(p25 - 0.5) - 0.5) / max(fwidth(p25), vec2(1e-4));
            float l5 = 1.0 - min(min(d5.x, d5.y), 1.0);
            float l25 = 1.0 - min(min(d25.x, d25.y) / 1.8, 1.0);
            float gd = length(vWorld - cameraPosition);
            float w = max(l5 * 0.55 * (1.0 - smoothstep(180.0, 500.0, gd)), l25 * 0.8 * (1.0 - smoothstep(1200.0, 3000.0, gd)));
            float ny = clamp(normalize(vWorldN).y, 0.05, 1.0);
            float slope = sqrt(1.0 - ny * ny) / ny;
            vec3 gc = mix(vec3(0.25, 0.95, 0.35), vec3(1.0, 0.92, 0.2), smoothstep(0.04, 0.10, slope));
            gc = mix(gc, vec3(1.0, 0.55, 0.1), smoothstep(0.10, 0.15, slope));
            gc = mix(gc, vec3(1.0, 0.18, 0.12), smoothstep(0.15, 0.20, slope));
            diffuseColor.rgb = mix(diffuseColor.rgb, gc, w);
          }
        }`)
        .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        #ifdef USE_DETAIL
        if (gNear > 0.0) {
          vec3 dn = vec3(0.0);
          float ws = 0.0;
          for (int i = 0; i < ${DETAIL.length}; i++) if (gLayerW[i] > 0.05) { dn += gLayerW[i] * dNrm(i, vWorld.xz); ws += gLayerW[i]; }
          if (ws > 0.0) {
            dn /= ws;
            // Detail normals are in a flat ground frame (x east, y south); tilt the surface normal.
            vec3 tiltWorld = vec3(dn.x, 0.0, -dn.y) * 0.9 * gNear;
            normal = normalize(normal + (viewMatrix * vec4(tiltWorld, 0.0)).xyz);
          }
        }
        #endif`)
        .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        {
          float wetR = (1.0 - smoothstep(waterLevel + 0.05, waterLevel + 0.9, vWorld.y)) * step(waterLevel - 0.05, vWorld.y);
          roughnessFactor = mix(roughnessFactor, 0.35, wetR);
        }`);
    };
    material.customProgramCacheKey = () => `terrain-${useDetail}`;
    return material;
  }
}

// ------------------------------------------------------------------------------------------------
// Sky, sun and image-based lighting. The sky is a physical (Preetham) model; the same sky, rendered
// to an environment map, lights every standard material, so the light matches the time of day.

export const SKY = { gain: 0.36, envGain: 0.14 };
const SKY_PARAMS = { rayleigh: 1.3, mieCoefficient: 0.009, mieDirectionalG: 0.82, cloudCoverage: 0.32, cloudDensity: 0.45, cloudElevation: 0.55 };
function newSky(gain) {
  const sky = new Sky();
  const u = sky.material.uniforms;
  for (const [k, v] of Object.entries(SKY_PARAMS)) if (u[k]) u[k].value = v;
  // The sky model's radiance is far brighter than the rest of the scene; scale it down.
  u.skyGain = { value: gain };
  sky.material.fragmentShader = "uniform float skyGain;\n" + sky.material.fragmentShader.replace(
    "gl_FragColor = vec4( texColor, 1.0 );", "gl_FragColor = vec4( texColor * skyGain, 1.0 );");
  sky.material.needsUpdate = true;
  return sky;
}
export function makeSky({ renderer, scene }) {
  const sky = newSky(SKY.gain);
  sky.scale.setScalar(150000);
  const u = sky.material.uniforms;
  scene.add(sky);
  // Environment map from a sky-only scene (no sun disc, so the light isn't spiky).
  const envScene = new THREE.Scene();
  const envSky = newSky(SKY.envGain);
  envSky.material.uniforms.showSunDisc.value = 0;
  envSky.scale.setScalar(1000);
  envScene.add(envSky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT = null;
  function update(sunDir) {
    u.sunPosition.value.copy(sunDir);
    envSky.material.uniforms.sunPosition.value.copy(sunDir);
    const next = pmrem.fromScene(envScene, 0, 1, 2000);
    scene.environment = next.texture;
    envRT?.dispose();
    envRT = next;
  }
  return { sky, update };
}

// Approximate colour of the sky at the horizon for the fog, from the sun's height.
export function horizonColour(sunElevation, out = new THREE.Color()) {
  const day = new THREE.Color(0xc6d6e4), dusk = new THREE.Color(0xe7b98f), night = new THREE.Color(0x1c2533);
  const k = THREE.MathUtils.clamp(sunElevation / 0.35, 0, 1);
  const d = THREE.MathUtils.clamp((sunElevation + 0.08) / 0.12, 0, 1);
  return out.copy(night).lerp(dusk, d).lerp(day, k);
}

// ------------------------------------------------------------------------------------------------
// Water: reflective surface with moving waves, lighter in the shallows, foam at the shoreline.

export async function makeWater({ W, H, waterLevel, groundTex, sunDir, quality, fog }) {
  const normals = await new THREE.TextureLoader().loadAsync("textures/waternormals.jpg");
  normals.wrapS = normals.wrapT = THREE.RepeatWrapping;
  const water = new Water(new THREE.PlaneGeometry(W, H), {
    textureWidth: quality.waterRes, textureHeight: quality.waterRes,
    waterNormals: normals, sunDirection: sunDir.clone(), sunColor: 0xfff2dd, waterColor: 0x14384a,
    distortionScale: 2.2, fog,
  });
  water.rotation.x = -Math.PI / 2;
  water.position.y = waterLevel;
  water.material.uniforms.size.value = 2.6;
  water.material.uniforms.groundTex = { value: groundTex };
  water.material.uniforms.groundSize = { value: new THREE.Vector2(W, H) };
  water.material.uniforms.floodRise = { value: 0 }; // metres above the normal level (flood slider)
  water.material.fragmentShader = water.material.fragmentShader
    .replace("uniform vec3 waterColor;", "uniform vec3 waterColor;\nuniform sampler2D groundTex;\nuniform vec2 groundSize;\nuniform float floodRise;")
    .replace("vec3 outgoingLight = albedo;", `vec3 outgoingLight = albedo;
      {
        vec2 gUV = (worldPosition.xz + 0.5 * groundSize) / groundSize;
        float shore = texture2D(groundTex, gUV).g * 255.0;          // metres to the nearest shore
        // The shore distances are for the normal river; when flooded, skip the shallows and foam.
        float normalLevel = 1.0 - step(0.2, floodRise);
        float shallow = (1.0 - smoothstep(0.0, 35.0, shore)) * normalLevel;
        // River water is dark and tea-tinted; the raw reflection reads too milky against a pale sky.
        outgoingLight *= vec3(0.62, 0.70, 0.74);
        outgoingLight = mix(outgoingLight, outgoingLight * 0.75 + vec3(0.05, 0.065, 0.045), shallow * 0.55);
        // A little steady foam right at the shoreline (no pulsing).
        float foam = (1.0 - smoothstep(0.3, 1.5, shore)) * smoothstep(0.55, 0.9, noise.y * 0.5 + 0.5) * normalLevel;
        outgoingLight = mix(outgoingLight, vec3(0.7, 0.74, 0.72), foam * 0.2);
      }`);
  // The two large-scale ripple layers in three.js's Water drift at tens of metres a second at this
  // map's scale, which shows as a bright haze sweeping across the river every few seconds. Slow them
  // right down; the small ripples keep their speed.
  const fs0 = water.material.fragmentShader;
  water.material.fragmentShader = fs0
    .replace("+ time * vec2( 1.0 / 101.0, 1.0 / 97.0 )", "+ time * 0.03 * vec2( 1.0 / 101.0, 1.0 / 97.0 )")
    .replace("- time * vec2( 1.0 / 109.0, - 1.0 / 113.0 )", "- time * 0.1 * vec2( 1.0 / 109.0, - 1.0 / 113.0 )");
  if (water.material.fragmentShader === fs0) console.warn("water: ripple layers not found (three.js Water changed?)");
  water.material.needsUpdate = true;
  // Reflections are the costly part: render them every Nth frame on lower settings.
  const render = water.onBeforeRender;
  let frame = 0;
  water.onBeforeRender = function (...args) {
    if (frame++ % quality.waterEvery === 0) render.apply(this, args);
  };
  return water;
}
