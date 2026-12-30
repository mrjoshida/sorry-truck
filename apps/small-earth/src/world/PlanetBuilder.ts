import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { GraphicsQuality } from '@sorry-truck/shared/core/GraphicsQuality';
import { PLANET_RADIUS } from './PlanetMath';
import {
  ROAD_EQUATORIAL_HALF_WIDTH,
  ROAD_ID_EQUATORIAL,
  ROAD_ID_RIDGEWAY,
  ROAD_ID_ROUNDABOUT,
  ROAD_SCENIC_HALF_WIDTH,
  ROUNDABOUT_INNER_RADIUS,
  ROUNDABOUT_OUTER_RADIUS,
  getScenicBeltwayNormals,
  getScenicBeltwayPoint,
  type RoadSample,
  sampleRoadInto,
} from './RoadNetwork';

const TEX_W = 2048;
const TEX_H = 1024;
const NOISE_SIZE = 64;
const NOISE_MASK = NOISE_SIZE - 1;
const NOISE_SHIFT = 6; // 1 << 6 === 64

// Compact L1-cache-resident (16 KB) seamless smooth value-noise grid
const NOISE_LOW = new Float32Array(NOISE_SIZE * NOISE_SIZE);
{
  let seed = 133791;
  const raw = new Float32Array(NOISE_SIZE * NOISE_SIZE);
  for (let i = 0; i < raw.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    raw[i] = (seed >>> 16) / 65535;
  }
  const tmp = new Float32Array(raw.length);
  for (let pass = 0; pass < 2; pass++) {
    const src = pass === 0 ? raw : tmp;
    const dst = pass === 0 ? tmp : NOISE_LOW;
    for (let y = 0; y < NOISE_SIZE; y++) {
      const y0 = ((y - 1) & NOISE_MASK) << NOISE_SHIFT;
      const y1 = y << NOISE_SHIFT;
      const y2 = ((y + 1) & NOISE_MASK) << NOISE_SHIFT;
      for (let x = 0; x < NOISE_SIZE; x++) {
        const x0 = (x - 1) & NOISE_MASK;
        const x2 = (x + 1) & NOISE_MASK;
        const sum =
          src[y0 | x0] + src[y0 | x] + src[y0 | x2] +
          src[y1 | x0] + src[y1 | x] * 2 + src[y1 | x2] +
          src[y2 | x0] + src[y2 | x] + src[y2 | x2];
        dst[y1 | x] = pass === 0 ? sum * 0.1 : (sum * 0.1 - 0.5) * 4.4;
      }
    }
  }
}

/** Smooth bilinear wrap lookup on the 64x64 seamless noise table. */
function sampleNoise2D(fx: number, fy: number): number {
  const x0 = fx | 0;
  const y0 = fy | 0;
  const tx = fx - x0;
  const ty = fy - y0;
  const xi0 = x0 & NOISE_MASK;
  const yi0 = (y0 & NOISE_MASK) << NOISE_SHIFT;
  const xi1 = (x0 + 1) & NOISE_MASK;
  const yi1 = ((y0 + 1) & NOISE_MASK) << NOISE_SHIFT;
  const a = NOISE_LOW[yi0 | xi0];
  const b = NOISE_LOW[yi0 | xi1];
  const c = NOISE_LOW[yi1 | xi0];
  const d = NOISE_LOW[yi1 | xi1];
  const top = a + (b - a) * tx;
  const bot = c + (d - c) * tx;
  return top + (bot - top) * ty;
}

/** Fast smooth triplanar 3D noise (zero striping, zero polar pinch, L1-cache friendly). */
function triplanarNoise(ux: number, uy: number, uz: number, scale: number): number {
  const s = scale * NOISE_SIZE;
  const sx = ux * s + 128;
  const sy = uy * s + 128;
  const sz = uz * s + 128;
  return (
    sampleNoise2D(sx, sy) +
    sampleNoise2D(sz, sy + 19.3) +
    sampleNoise2D(sx + 37.1, sz)
  ) * 0.333333;
}

function unitFromLatLon(lat: number, lon: number): [number, number, number] {
  const c = Math.cos(lat);
  return [c * Math.cos(lon), Math.sin(lat), c * Math.sin(lon)];
}

// 3D coastal harbor bay nestled smoothly south of the suspension bridge & coastal loop
// (shore radius ~21m stays clear of the meandering Coastal Switchback shoulder!)
export const HARBOR_LAT = -0.62;
export const HARBOR_LON = -1.04;
export const HARBOR_WATER_ANGLE = 0.19;
const HARBOR_CENTER = unitFromLatLon(HARBOR_LAT, HARBOR_LON);
const HARBOR_COS_WATER = Math.cos(HARBOR_WATER_ANGLE);
const HARBOR_COS_FOAM_OUTER = Math.cos(0.172);
const HARBOR_COS_SHORE = Math.cos(0.232);

const RIDGEWAY_NORMAL = getScenicBeltwayNormals()[0];

interface FarmlandPatch {
  cx: number;
  cy: number;
  cz: number;
  rx: number;
  ry: number;
  rz: number;
}

function computeFarmlandPatch(beltIdx: number, angleRad: number, side: 1 | -1, offsetM: number): FarmlandPatch {
  const p = getScenicBeltwayPoint(beltIdx, angleRad);
  const pNext = getScenicBeltwayPoint(beltIdx, angleRad + 0.025);
  const n = getScenicBeltwayNormals()[beltIdx];
  const fwd = pNext.clone().sub(p);
  fwd.addScaledVector(p, -fwd.dot(p));
  if (fwd.lengthSq() < 1e-8) fwd.crossVectors(n, p);
  fwd.normalize();
  const right = new THREE.Vector3().crossVectors(fwd, p).normalize();
  const center = p
    .clone()
    .multiplyScalar(PLANET_RADIUS)
    .addScaledVector(right, side * offsetM)
    .normalize();
  return {
    cx: center.x,
    cy: center.y,
    cz: center.z,
    rx: right.x,
    ry: right.y,
    rz: right.z,
  };
}

// Golden-ochre tilled farmland fields aligned beneath all 3 rural barn clusters
const FARMLAND_PATCHES: readonly FarmlandPatch[] = [
  computeFarmlandPatch(0, 1.18, 1, 19.5),
  computeFarmlandPatch(1, 3.82, -1, 19.5),
  computeFarmlandPatch(0, 4.55, -1, 19.5),
];
const FARMLAND_COS_INNER = Math.cos(0.125);
const FARMLAND_COS_OUTER = Math.cos(0.178);

function horizLen(x: number, z: number): number {
  return Math.hypot(x, z);
}

const HARBOR_HORIZ = horizLen(HARBOR_CENTER[0], HARBOR_CENTER[2]);
const FP0_HORIZ = horizLen(FARMLAND_PATCHES[0].cx, FARMLAND_PATCHES[0].cz);
const FP1_HORIZ = horizLen(FARMLAND_PATCHES[1].cx, FARMLAND_PATCHES[1].cz);
const FP2_HORIZ = horizLen(FARMLAND_PATCHES[2].cx, FARMLAND_PATCHES[2].cz);
const DOWN_HORIZ = horizLen(
  Math.cos(0.0) * Math.cos(2.1),
  Math.cos(0.0) * Math.sin(2.1),
);
const GAS_HORIZ = horizLen(
  Math.cos(0.02) * Math.cos(0.6),
  Math.cos(0.02) * Math.sin(0.6),
);
const OAK_HORIZ = horizLen(
  Math.cos(0.0) * Math.cos(-2.25),
  Math.cos(0.0) * Math.sin(-2.25),
);

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

// Concrete apron pads under Downtown Main Street, Gas Station/Diner, and Oak Plaza
const APRON_DOWNTOWN = unitFromLatLon(0.0, 2.1);
const APRON_GAS = unitFromLatLon(0.02, 0.6);
const APRON_OAK_PLAZA = unitFromLatLon(0.0, -2.25);

export interface PlanetTexturePixels {
  width: number;
  height: number;
  color: Uint8ClampedArray<ArrayBuffer>;
  rough: Uint8ClampedArray<ArrayBuffer>;
  bump: Uint8ClampedArray<ArrayBuffer>;
  elapsedMs: number;
}

/**
 * Builds the 110m spherical Small Earth terrain mesh with crisp 2048x1024
 * albedo, roughness, and bump maps evaluated directly in 3D unit-sphere space
 * via `sampleRoadInto` (zero polar pinches, zero twisted seams!).
 */
export function buildSmallEarth(
  scene: THREE.Scene,
  world: RAPIER.World,
  rapier: typeof RAPIER,
): THREE.Mesh {
  const { colorTex, roughTex, bumpTex } = createSmallEarthTextures();

  const geo = new THREE.SphereGeometry(PLANET_RADIUS, 112, 72);
  const ultraUniforms = {
    uUltra: { value: 0.0 },
  };
  const mat = new THREE.MeshStandardMaterial({
    map: colorTex,
    roughnessMap: roughTex,
    bumpMap: bumpTex,
    bumpScale: 0.26,
    roughness: 0.88,
    metalness: 0.16,
  });

  // World-space triplanar micro-detail shader (active only when uUltra > 0.5)
  // Eliminates blurry 3px/m equirectangular closeups on asphalt roads, grass meadows, and sand!
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uUltra = ultraUniforms.uUltra;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vPlanetWorldPos;
         varying vec3 vPlanetWorldNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 pWp = modelMatrix * vec4(transformed, 1.0);
         vPlanetWorldPos = pWp.xyz;
         vPlanetWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uUltra;
         varying vec3 vPlanetWorldPos;
         varying vec3 vPlanetWorldNormal;
         float pHash(vec2 p) {
           p = fract(p * vec2(127.1, 311.7));
           p += dot(p, p + 34.5);
           return fract(p.x * p.y);
         }
         float pNoise(vec2 p) {
           vec2 i = floor(p);
           vec2 f = fract(p);
           f = f * f * (3.0 - 2.0 * f);
           return mix(
             mix(pHash(i), pHash(i + vec2(1.0, 0.0)), f.x),
             mix(pHash(i + vec2(0.0, 1.0)), pHash(i + vec2(1.0, 1.0)), f.x),
             f.y
           );
         }
         float triDetail(vec3 wp, vec3 wn, float scale) {
           vec3 blend = max(abs(wn), vec3(1e-4));
           blend = pow(blend, vec3(4.0));
           blend /= max(0.0001, blend.x + blend.y + blend.z);
           float nx = pNoise(wp.yz * scale);
           float ny = pNoise(wp.xz * scale);
           float nz = pNoise(wp.xy * scale);
           return nx * blend.x + ny * blend.y + nz * blend.z;
         }
         float slabSeam(vec2 p) {
           vec2 f = abs(sin(p * 0.72));
           return 1.0 - smoothstep(0.0, 0.075, min(f.x, f.y));
         }
         float triSlabJoint(vec3 wp, vec3 wn) {
           vec3 blend = max(abs(wn), vec3(1e-4));
           blend = pow(blend, vec3(4.0));
           blend /= max(0.0001, blend.x + blend.y + blend.z);
           return slabSeam(wp.yz) * blend.x + slabSeam(wp.xz) * blend.y + slabSeam(wp.xy) * blend.z;
         }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
         float pIsAsphalt = 0.0;
         float pIsConcrete = 0.0;
         float pIsGrass = 0.0;
         float pWetPatch = 0.0;
         if (uUltra > 0.5) {
           float dCoarse = triDetail(vPlanetWorldPos, vPlanetWorldNormal, 0.55);
           float dMed = triDetail(vPlanetWorldPos, vPlanetWorldNormal, 2.4);
           float dFine = triDetail(vPlanetWorldPos, vPlanetWorldNormal, 9.5);
           // diffuseColor.rgb is linear RGB (colorTex uses SRGBColorSpace)
           vec3 baseC = diffuseColor.rgb;
           float maxC = max(baseC.r, max(baseC.g, baseC.b));
           float minC = min(baseC.r, min(baseC.g, baseC.b));
           float chroma = maxC - minC;
           float luma = dot(baseC, vec3(0.299, 0.587, 0.114));
           pIsGrass = smoothstep(0.004, 0.024, baseC.g - max(baseC.r, baseC.b) * 0.90);
           // Asphalt (32,37,48 -> linear luma ~0.018, chroma ~0.016); harbor water has chroma >= 0.049
           pIsAsphalt = (1.0 - smoothstep(0.022, 0.045, chroma)) * (1.0 - smoothstep(0.030, 0.052, luma)) * (1.0 - pIsGrass);
           // Concrete aprons (66,72,84 -> luma ~0.064) & curbs (114..132 -> luma 0.187..0.266, chroma 0.062..0.102)
           pIsConcrete = (1.0 - smoothstep(0.075, 0.125, chroma))
                       * smoothstep(0.042, 0.060, luma)
                       * (1.0 - smoothstep(0.32, 0.45, luma))
                       * (1.0 - pIsAsphalt)
                       * (1.0 - pIsGrass);
           // Crisp two-scale asphalt aggregate pebble grit + broken damp puddle sheen (cached for roughness pass)
           pWetPatch = triDetail(vPlanetWorldPos, vPlanetWorldNormal, 0.42) * 0.55
                     + triDetail(vPlanetWorldPos, vPlanetWorldNormal, 1.35) * 0.30
                     + triDetail(vPlanetWorldPos, vPlanetWorldNormal, 3.60) * 0.15;
           float wetRing = smoothstep(0.48, 0.66, pWetPatch);
           float asphaltGrit = ((dFine - 0.5) * 0.18 + (dMed - 0.5) * 0.13) * pIsAsphalt;
           // Triplanar troweled concrete grain + expansion-joint seams (safe on equator aprons)
           float jointMask = triSlabJoint(vPlanetWorldPos, vPlanetWorldNormal);
           float concreteDetail = ((dFine - 0.5) * 0.11 + (dMed - 0.5) * 0.09) * pIsConcrete;
           // Lush organic macro meadow patches (moss / olive / warm ochre) without noisy moire
           float grassDetail = ((dFine - 0.5) * 0.07 + (dMed - 0.5) * 0.12 + (dCoarse - 0.5) * 0.22) * pIsGrass;
           // General sand/earth fine grain
           float otherGrain = ((dFine - 0.5) * 0.08 + (dMed - 0.5) * 0.08) * max(0.0, 1.0 - max(pIsAsphalt, max(pIsConcrete, pIsGrass)));
           float micro = 1.0 + asphaltGrit + concreteDetail + grassDetail + otherGrain;
           diffuseColor.rgb = clamp(diffuseColor.rgb * micro, 0.0, 1.0);
           diffuseColor.rgb *= mix(1.0, 0.86, wetRing * pIsAsphalt);
           diffuseColor.rgb *= mix(1.0, 0.86, jointMask * pIsConcrete * 0.65);
           // Subtle warm-ochre / deep-moss tonal breakup on grass hills
           vec3 meadowTint = mix(vec3(0.90, 0.98, 0.88), vec3(1.07, 0.98, 0.85), dCoarse);
           diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * meadowTint, pIsGrass * 0.58);
           // Deepen damp asphalt slightly so yellow markings & headlights pop with cinema contrast
           diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.84, pIsAsphalt * 0.62);
         }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         if (uUltra > 0.5) {
           // Reuse linear-space surface masks & pWetPatch computed before diffuse mutations
           float puddle = smoothstep(0.54, 0.78, pWetPatch);
           float asphaltRough = mix(0.90, 0.18, puddle);
           roughnessFactor = mix(roughnessFactor, asphaltRough, pIsAsphalt);
           // Varied dampness sheen across concrete aprons & curbs (dry 0.84 vs damp 0.50)
           float concreteDamp = smoothstep(0.42, 0.72, pWetPatch);
           roughnessFactor = mix(roughnessFactor, mix(0.84, 0.50, concreteDamp), pIsConcrete);
           // Push grass to truly matte velvety turf (0.95) with zero glittery specular
           roughnessFactor = mix(roughnessFactor, 0.95, pIsGrass);
         }`,
      );
  };
  mat.userData.ultraUniforms = ultraUniforms;

  const planetMesh = new THREE.Mesh(geo, mat);
  planetMesh.receiveShadow = true;
  planetMesh.name = 'SmallEarthSurface';
  scene.add(planetMesh);

  // Exact analytical Rapier sphere collider (zero triangle-edge snags on the highway!)
  const bodyDesc = rapier.RigidBodyDesc.fixed();
  const body = world.createRigidBody(bodyDesc);
  const colDesc = rapier.ColliderDesc.ball(PLANET_RADIUS)
    .setFriction(0.65)
    .setRestitution(0.05);
  world.createCollider(colDesc, body);

  return planetMesh;
}

/** Boosts terrain texture anisotropy & bump crispness in ULTRA graphics mode. */
export function applyPlanetGraphicsQuality(
  planetMesh: THREE.Mesh,
  quality: GraphicsQuality,
  maxAnisotropy = 8,
): void {
  const mat = planetMesh.material as THREE.MeshStandardMaterial;
  const isUltra = quality === 'ultra';
  const aniso = isUltra ? Math.max(4, maxAnisotropy) : 4;
  if (mat.map) {
    mat.map.anisotropy = aniso;
    mat.map.needsUpdate = true;
  }
  if (mat.roughnessMap) {
    mat.roughnessMap.anisotropy = aniso;
    mat.roughnessMap.needsUpdate = true;
  }
  if (mat.bumpMap) {
    mat.bumpMap.anisotropy = aniso;
    mat.bumpMap.needsUpdate = true;
  }
  mat.bumpScale = isUltra ? 0.14 : 0.26;
  mat.roughness = isUltra ? 0.90 : 0.88;
  mat.metalness = isUltra ? 0.06 : 0.16;
  mat.envMapIntensity = isUltra ? 0.92 : 1.0;
  const ultraUniforms = mat.userData.ultraUniforms as { uUltra: { value: number } } | undefined;
  if (ultraUniforms) {
    ultraUniforms.uUltra.value = isUltra ? 1.0 : 0.0;
  }
  mat.needsUpdate = true;
}

/**
 * Pure pixel-buffer generator for Small Earth textures (works headless in Node/Vitest too!).
 * Uses precomputed SphereGeometry trig tables (matching Three.js exact UV orientation:
 * `x = -cos(phi)*sin(theta)`, `y = cos(theta)`, `z = sin(phi)*sin(theta)`) and direct
 * `Uint8ClampedArray` writes so 2048x1024 PNW biome generation finishes well under 130ms.
 */
export function generatePlanetTexturePixels(
  width = TEX_W,
  height = TEX_H,
): PlanetTexturePixels {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const pixelCount = width * height;
  const color = new Uint8ClampedArray(pixelCount * 4);
  const rough = new Uint8ClampedArray(pixelCount * 4);
  const bump = new Uint8ClampedArray(pixelCount * 4);
  const color32 = IS_LITTLE_ENDIAN ? new Uint32Array(color.buffer) : null;
  const rough32 = IS_LITTLE_ENDIAN ? new Uint32Array(rough.buffer) : null;
  const bump32 = IS_LITTLE_ENDIAN ? new Uint32Array(bump.buffer) : null;

  // Precompute exact Three.js SphereGeometry row/column trig lookup tables
  const sinTheta = new Float32Array(height);
  const cosTheta = new Float32Array(height);
  for (let y = 0; y < height; y++) {
    const theta = ((y + 0.5) / height) * Math.PI;
    sinTheta[y] = Math.sin(theta);
    cosTheta[y] = Math.cos(theta);
  }

  const negCosPhi = new Float32Array(width);
  const sinPhi = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const phi = ((x + 0.5) / width) * Math.PI * 2;
    negCosPhi[x] = -Math.cos(phi);
    sinPhi[x] = Math.sin(phi);
  }

  const sample: RoadSample = {
    onRoad: false,
    isShoulder: false,
    isCenterline: false,
    isDash: false,
    isRoundabout: false,
    roadId: 0,
    distMeters: 999,
  };

  const hcx = HARBOR_CENTER[0];
  const hcy = HARBOR_CENTER[1];
  const hcz = HARBOR_CENTER[2];

  const rnx = RIDGEWAY_NORMAL.x;
  const rny = RIDGEWAY_NORMAL.y;
  const rnz = RIDGEWAY_NORMAL.z;

  const fp0 = FARMLAND_PATCHES[0];
  const fp1 = FARMLAND_PATCHES[1];
  const fp2 = FARMLAND_PATCHES[2];

  const adx = APRON_DOWNTOWN[0];
  const ady = APRON_DOWNTOWN[1];
  const adz = APRON_DOWNTOWN[2];

  const agx = APRON_GAS[0];
  const agy = APRON_GAS[1];
  const agz = APRON_GAS[2];

  const aox = APRON_OAK_PLAZA[0];
  const aoy = APRON_OAK_PLAZA[1];
  const aoz = APRON_OAK_PLAZA[2];

  const farmSpan = FARMLAND_COS_INNER - FARMLAND_COS_OUTER;
  const foamSpan = HARBOR_COS_FOAM_OUTER - HARBOR_COS_WATER;
  const shoreSpan = HARBOR_COS_WATER - HARBOR_COS_SHORE;

  for (let y = 0; y < height; y++) {
    const st = sinTheta[y];
    const uy = cosTheta[y];
    const absUy = Math.abs(uy);
    const frostBlend = absUy > 0.78 ? Math.min(1, (absUy - 0.78) / 0.2) : 0;
    const rowOff = y * width;
    const syLow = uy * 12 + 128;
    const syMed = uy * 36 + 128;
    const yL0 = syLow | 0;
    const tyL = syLow - yL0;
    const yLRow0 = (yL0 & NOISE_MASK) << NOISE_SHIFT;
    const yLRow1 = ((yL0 + 1) & NOISE_MASK) << NOISE_SHIFT;

    const yM0 = syMed | 0;
    const yMRow0 = (yM0 & NOISE_MASK) << NOISE_SHIFT;

    // Row-level spherical cap culling skips per-pixel dot products for ~85-95% of pixels
    const hyTerm = uy * hcy;
    const rowHarbor = hyTerm + st * HARBOR_HORIZ > HARBOR_COS_SHORE - 0.02;
    const fp0y = uy * fp0.cy;
    const rowFp0 = fp0y + st * FP0_HORIZ > FARMLAND_COS_OUTER;
    const fp1y = uy * fp1.cy;
    const rowFp1 = fp1y + st * FP1_HORIZ > FARMLAND_COS_OUTER;
    const fp2y = uy * fp2.cy;
    const rowFp2 = fp2y + st * FP2_HORIZ > FARMLAND_COS_OUTER;
    const rowAnyFarm = rowFp0 || rowFp1 || rowFp2;
    const downY = uy * ady;
    const rowDown = downY + st * DOWN_HORIZ > 0.92;
    const gasY = uy * agy;
    const rowGas = gasY + st * GAS_HORIZ > 0.96;
    const oakY = uy * aoy;
    const rowOak = oakY + st * OAK_HORIZ > 0.956;
    const rowAnyApron = rowDown || rowGas || rowOak;
    const ridgeY = uy * rny;

    for (let x = 0; x < width; x++) {
      const ux = negCosPhi[x] * st;
      const uz = sinPhi[x] * st;
      const pIdx = rowOff + x;

      sampleRoadInto(ux, uy, uz, sample);

      // Single L1-cache smooth bilinear lookup (zero diagonal banding, ultra fast!)
      const sxL = ux * 12 + 128;
      const szL = uz * 12 + 128;
      const xL0 = sxL | 0;
      const txL = sxL - xL0;
      const xiL0 = xL0 & NOISE_MASK;
      const xiL1 = (xL0 + 1) & NOISE_MASK;
      const lxy0 = NOISE_LOW[yLRow0 | xiL0];
      const lxy = lxy0 + (NOISE_LOW[yLRow0 | xiL1] - lxy0) * txL;
      const lb0 = NOISE_LOW[yLRow1 | xiL0];
      const lxyB = lb0 + (NOISE_LOW[yLRow1 | xiL1] - lb0) * txL;
      const ziL0 = (szL | 0) & NOISE_MASK;
      const nLow = (lxy + (lxyB - lxy) * tyL) * 0.72 + NOISE_LOW[(ziL0 << NOISE_SHIFT) | xiL0] * 0.42;

      // Properly avalanched integer hash (zero linear diagonal plane striping!)
      let hv = Math.imul(x, 374761393) + Math.imul(y, 668265263);
      hv = Math.imul(hv ^ (hv >>> 13), 1274126177);
      const hash = ((hv ^ (hv >>> 16)) >>> 24) * 0.003921569;

      let r: number;
      let g: number;
      let b: number;
      let rg: number;
      let bm: number;

      if (sample.onRoad) {
        const nMed = sampleNoise2D(ux * 36 + 128, uz * 36 + 128);
        // Weathered charcoal-basalt asphalt (#202530)
        const grain = (hash - 0.5) * 12;
        const nPatch = triplanarNoise(ux, uy, uz, 1.45);

        r = 32 + grain + nPatch * 4;
        g = 37 + grain + nPatch * 5;
        b = 48 + grain + nPatch * 6;
        rg = 90 + grain * 0.6;
        bm = 112 + grain * 0.9;

        const d = sample.distMeters;
        if (sample.isRoundabout) {
          // Glossy worn rotary tire rut around r ~ 8.85m
          const rutDist = Math.abs(d - 8.85);
          if (rutDist < 1.9 && rutDist > 0.55) {
            r -= 8;
            g -= 9;
            b -= 10;
            rg = 42;
          }
          // Subtle inner concrete planter rim halo & outer warm-ochre border ring
          if (d >= 12.8 && d <= 13.12) {
            r = 198;
            g = 182;
            b = 148;
            rg = 128;
            bm = 122;
          } else if (sample.isDash) {
            r = 229;
            g = 205;
            b = 160;
            rg = 116;
            bm = 128;
          } else if (d < 4.55) {
            r += 9;
            g += 9;
            b += 10;
          }
        } else if (sample.roadId === ROAD_ID_EQUATORIAL) {
          // Worn tire-track ruts across all 4 divided highway lanes
          if (Math.abs(d - 2.15) < 0.72 || Math.abs(d - 5.6) < 0.72) {
            r -= 10;
            g -= 11;
            b -= 12;
            rg = 38;
          }
          // Outer rumble strips along highway shoulders
          if (d >= 7.02 && d <= 7.4) {
            const rumble = ((((Math.atan2(uz, ux) * 320) | 0) & 1) === 0);
            bm = rumble ? 196 : 60;
            r += rumble ? 4 : -6;
            g += rumble ? 4 : -6;
            b += rumble ? 4 : -6;
          }
          // Warm weathered ochre-parchment edge fog lines
          if (Math.abs(d - 6.75) < 0.16) {
            r = 204;
            g = 186;
            b = 148;
            rg = 126;
            bm = 124;
          }
        } else {
          // Scenic 2-lane loop worn tracks & faded warm edge lines
          if (Math.abs(d - 2.85) < 0.78) {
            r -= 9;
            g -= 10;
            b -= 11;
            rg = 42;
          }
          if (Math.abs(d - 5.15) < 0.15) {
            r = 198;
            g = 182;
            b = 148;
            rg = 128;
            bm = 122;
          }
          // Subtle alpine grit dust along Scenic Ridgeway shoulders
          if (sample.roadId === ROAD_ID_RIDGEWAY && d > 4.2) {
            const grit = Math.min(0.28, (d - 4.2) * 0.18);
            r = r * (1 - grit) + 92 * grit;
            g = g * (1 - grit) + 104 * grit;
            b = b * (1 - grit) + 116 * grit;
          }
        }

        // Mirror-glossy rain puddles reflecting twilight indigo sky
        const puddle = nMed * 0.68 + nPatch * 0.45;
        if (puddle > 0.32 && !sample.isCenterline && !sample.isDash) {
          const pAlpha = Math.min(0.65, (puddle - 0.32) * 2.15);
          r = r * (1 - pAlpha) + 16 * pAlpha;
          g = g * (1 - pAlpha) + 29 * pAlpha;
          b = b * (1 - pAlpha) + 46 * pAlpha;
          rg = rg * (1 - pAlpha) + 14 * pAlpha;
          bm = bm * (1 - pAlpha) + 84 * pAlpha;
        }

        // Organic sparse tar-sealed micro-cracks
        if (Math.abs(nPatch + nMed * 0.25) < 0.022 && !sample.isCenterline && !sample.isDash) {
          r *= 0.52;
          g *= 0.52;
          b *= 0.56;
          rg = 52;
          bm = 44;
        }

        // Warm ochre lane markings (double yellow median / scenic dashed ochre / warm cream dashes)
        if (sample.isCenterline) {
          r = 229;
          g = 164;
          b = 50;
          rg = 108;
          bm = 132;
        } else if (sample.isDash) {
          r = 229;
          g = 205;
          b = 160;
          rg = 114;
          bm = 128;
        }
      } else if (sample.isRoundabout) {
        // Roundabout inner central landscaped rotary island (r < 4.2m)
        const d = sample.distMeters;
        const nMed = sampleNoise2D(ux * 36 + 128, uy * 36 + 128);
        if (sample.isShoulder || d >= ROUNDABOUT_INNER_RADIUS - 0.62) {
          // Cool dusk slate-concrete island curb rim
          const gVal = (hash - 0.5) * 14;
          r = 122 + gVal;
          g = 128 + gVal;
          b = 140 + gVal;
          rg = 168;
          bm = 222;
        } else if (d >= ROUNDABOUT_INNER_RADIUS - 1.02) {
          // Warm cedar cobblestone planter ring
          const cob = (hash - 0.5) * 20;
          r = 102 + cob;
          g = 86 + cob;
          b = 68 + cob;
          rg = 202;
          bm = 176;
        } else {
          // Deep mossy emerald rotary park turf
          const turf = (hash - 0.5) * 12 + nMed * 8;
          r = 38 + turf;
          g = 73 + turf;
          b = 51 + turf;
          rg = 224;
          bm = 138;
        }
      } else if (sample.isShoulder) {
        // Concrete curb along road edge + damp basalt verge outside curb
        const baseEdge =
          sample.roadId === ROAD_ID_ROUNDABOUT
            ? ROUNDABOUT_OUTER_RADIUS
            : sample.roadId === ROAD_ID_EQUATORIAL
              ? ROAD_EQUATORIAL_HALF_WIDTH
              : ROAD_SCENIC_HALF_WIDTH;
        const offset = sample.distMeters - baseEdge;
        const gVal = (hash - 0.5) * 14;
        if (offset < 0.72) {
          r = sample.roadId === ROAD_ID_RIDGEWAY ? 132 + gVal : 114 + gVal;
          g = sample.roadId === ROAD_ID_RIDGEWAY ? 142 + gVal : 120 + gVal;
          b = sample.roadId === ROAD_ID_RIDGEWAY ? 156 + gVal : 132 + gVal;
          rg = 168;
          bm = 212;
        } else if (sample.roadId === ROAD_ID_RIDGEWAY) {
          // Frosted alpine granite shoulder gravel
          r = 96 + gVal;
          g = 108 + gVal;
          b = 122 + gVal;
          rg = 208;
          bm = 176;
        } else {
          r = 62 + gVal;
          g = 68 + gVal;
          b = 66 + gVal;
          rg = 220;
          bm = 156;
        }
      } else {
        // Coastal Harbor Bay in true 3D spherical coords (deep mist-teal #123147)
        const nMed = NOISE_LOW[yMRow0 | ((ux * 36 + 128) & NOISE_MASK)];
        const hDot = rowHarbor ? ux * hcx + hyTerm + uz * hcz + nMed * 0.011 : -2;
        if (hDot > HARBOR_COS_WATER) {
          const wave = triplanarNoise(ux, uy, uz, 1.35) * 0.5 + 0.5;
          r = 14 + wave * 10;
          g = 43 + wave * 16;
          b = 65 + wave * 20;
          rg = 16 + wave * 10;
          bm = 114 + wave * 10;

          // Concentric shoreline mist-foam rings hugging the cove rim
          if (hDot < HARBOR_COS_FOAM_OUTER) {
            const tFoam = (hDot - HARBOR_COS_WATER) / foamSpan;
            const ring = Math.sin(tFoam * 15.0 + nMed * 2.2);
            const foamAmt = (1.0 - tFoam) * (ring > 0.15 ? (ring - 0.15) * 1.176 : 0);
            const fEdge = tFoam < 0.22 ? 1.0 - tFoam * 4.545 : 0;
            const fa = Math.min(0.88, fEdge * 0.72 > foamAmt * 0.65 ? fEdge * 0.72 : foamAmt * 0.65);
            r = r * (1 - fa) + 188 * fa;
            g = g * (1 - fa) + 216 * fa;
            b = b * (1 - fa) + 224 * fa;
            rg = rg * (1 - fa) + 142 * fa;
          }
        } else if (hDot > HARBOR_COS_SHORE) {
          // Wet warm-sand cove beach transitioning into dry golden sand
          const tShore = (hDot - HARBOR_COS_SHORE) / shoreSpan;
          const grain = (hash - 0.5) * 16 + nMed * 6;
          r = 168 * (1 - tShore) + 110 * tShore + grain;
          g = 138 * (1 - tShore) + 89 * tShore + grain;
          b = 95 * (1 - tShore) + 62 * tShore + grain;
          rg = 212 * (1 - tShore) + 112 * tShore;
          bm = 136 + grain * 0.5;
        } else {
          // Deep mossy Douglas-fir emerald biome (#1c3829 -> #264933 -> #325c39) with topo contour bands
          const elev = nLow * 0.8 + nMed * 0.24;
          const contourPos = (elev + 1.8) * 1.65;
          const bandIdx = contourPos | 0;
          const bandFrac = contourPos - bandIdx;
          const isContourEdge = bandFrac < 0.085 ? 0.12 : 0.0;
          const mossT = bandIdx <= 1 ? 0 : bandIdx === 2 ? 0.5 : 1.0;

          const micro = (hash - 0.5) * 11 + nMed * 5;
          r = 28 + mossT * 22 + micro - isContourEdge * 22;
          g = 56 + mossT * 36 + micro - isContourEdge * 32;
          b = 41 + mossT * 16 + micro - isContourEdge * 20;
          rg = 230 + (hash - 0.5) * 14;
          bm = 130 + (hash - 0.5) * 26 + nMed * 14;

          // Subtle topographic warm fern variation in sunny mid-elevation clearings
          if (elev > 0.35) {
            const fern = (elev - 0.35) * 0.38;
            const fa = fern > 0.32 ? 0.32 : fern;
            r = r * (1 - fa) + 58 * fa;
            g = g * (1 - fa) + 92 * fa;
            b = b * (1 - fa) + 50 * fa;
          }

          // Frosted alpine granite ridges along Scenic Ridgeway (skip dot unless near any road)
          if (sample.distMeters < 26) {
            const absRD = Math.abs(ux * rnx + ridgeY + uz * rnz);
            if (absRD < 0.175) {
              const rockT = Math.min(1, (0.175 - absRD) * 11.76) * Math.min(1, (26 - sample.distMeters) * 0.1);
              const rime = elev > 0.08 ? Math.min(1, (elev - 0.08) * 1.6) : 0;
              const gNoise = (hash - 0.5) * 16 + nMed * 8;
              r = r * (1 - rockT) + (90 + rime * 74 + gNoise) * rockT;
              g = g * (1 - rockT) + (102 + rime * 78 + gNoise) * rockT;
              b = b * (1 - rockT) + (117 + rime * 79 + gNoise) * rockT;
              rg = rg * (1 - rockT) + (198 - rime * 22) * rockT;
              bm = bm * (1 - rockT) + (174 + gNoise * 0.8) * rockT;
            }
          }

          // Warm golden-ochre tilled farmland fields around rural barns (row-culled)
          if (rowAnyFarm) {
            let farmMix = 0;
            let farmProj = 0;
            if (rowFp0) {
              const fd0 = ux * fp0.cx + fp0y + uz * fp0.cz;
              if (fd0 > FARMLAND_COS_OUTER) {
                farmMix = Math.min(1, (fd0 - FARMLAND_COS_OUTER) / farmSpan);
                farmProj = (ux - fp0.cx) * fp0.rx + (uy - fp0.cy) * fp0.ry + (uz - fp0.cz) * fp0.rz;
              }
            }
            if (farmMix === 0 && rowFp1) {
              const fd1 = ux * fp1.cx + fp1y + uz * fp1.cz;
              if (fd1 > FARMLAND_COS_OUTER) {
                farmMix = Math.min(1, (fd1 - FARMLAND_COS_OUTER) / farmSpan);
                farmProj = (ux - fp1.cx) * fp1.rx + (uy - fp1.cy) * fp1.ry + (uz - fp1.cz) * fp1.rz;
              }
            }
            if (farmMix === 0 && rowFp2) {
              const fd2 = ux * fp2.cx + fp2y + uz * fp2.cz;
              if (fd2 > FARMLAND_COS_OUTER) {
                farmMix = Math.min(1, (fd2 - FARMLAND_COS_OUTER) / farmSpan);
                farmProj = (ux - fp2.cx) * fp2.rx + (uy - fp2.cy) * fp2.ry + (uz - fp2.cz) * fp2.rz;
              }
            }
            if (farmMix > 0) {
              const furrow = Math.sin(farmProj * 260) * 0.5 + 0.5;
              const soilGrain = (hash - 0.5) * 12;
              r = r * (1 - farmMix) + (122 + furrow * 64 + soilGrain) * farmMix;
              g = g * (1 - farmMix) + (92 + furrow * 52 + soilGrain * 0.8) * farmMix;
              b = b * (1 - farmMix) + (42 + furrow * 24 + soilGrain * 0.5) * farmMix;
              rg = rg * (1 - farmMix) + 236 * farmMix;
              bm = bm * (1 - farmMix) + (116 + furrow * 48) * farmMix;
            }
          }

          // Frosted alpine granite tint near high-latitude polar uplands (keeps poles > 45/50/55!)
          if (frostBlend > 0) {
            const f = frostBlend * 0.68;
            const rime = (hash - 0.5) * 12 + nMed * 6;
            r = r * (1 - f) + (104 + rime) * f;
            g = g * (1 - f) + (118 + rime) * f;
            b = b * (1 - f) + (134 + rime) * f;
            rg = rg * (1 - f) + 204 * f;
          }

          // Damp slate concrete urban aprons beneath Downtown, Gas Station, and Oak Plaza (row-culled)
          if (rowAnyApron) {
            let cMix = 0;
            if (rowDown) {
              const dDown = ux * adx + downY + uz * adz + nMed * 0.008;
              if (dDown > 0.935) cMix = Math.min(1, (dDown - 0.935) / 0.032) * 0.74;
            }
            if (rowGas) {
              const dGas = ux * agx + gasY + uz * agz + nMed * 0.006;
              if (dGas > 0.972) {
                const gm = Math.min(1, (dGas - 0.972) / 0.015) * 0.7;
                if (gm > cMix) cMix = gm;
              }
            }
            if (rowOak) {
              const dOak = ux * aox + oakY + uz * aoz + nMed * 0.006;
              if (dOak > 0.968) {
                const om = Math.min(1, (dOak - 0.968) / 0.016) * 0.64;
                if (om > cMix) cMix = om;
              }
            }
            if (cMix > 0) {
              const cVal = (hash - 0.5) * 12 + nMed * 6;
              r = r * (1 - cMix) + (66 + cVal) * cMix;
              g = g * (1 - cMix) + (72 + cVal) * cMix;
              b = b * (1 - cMix) + (84 + cVal) * cMix;
              rg = rg * (1 - cMix) + 114 * cMix;
              bm = bm * (1 - cMix) + 122 * cMix;
            }
          }
        }
      }

      if (color32 && rough32 && bump32) {
        const cr = r <= 0 ? 0 : r >= 255 ? 255 : r | 0;
        const cg = g <= 0 ? 0 : g >= 255 ? 255 : g | 0;
        const cb = b <= 0 ? 0 : b >= 255 ? 255 : b | 0;
        const rgi = rg <= 0 ? 0 : rg >= 255 ? 255 : rg | 0;
        const bmi = bm <= 0 ? 0 : bm >= 255 ? 255 : bm | 0;
        color32[pIdx] = 0xff000000 | (cb << 16) | (cg << 8) | cr;
        rough32[pIdx] = 0xff000000 | (rgi << 16) | (rgi << 8) | rgi;
        bump32[pIdx] = 0xff000000 | (bmi << 16) | (bmi << 8) | bmi;
      } else {
        const idx = pIdx * 4;
        color[idx] = r;
        color[idx + 1] = g;
        color[idx + 2] = b;
        color[idx + 3] = 255;
        rough[idx] = rg;
        rough[idx + 1] = rg;
        rough[idx + 2] = rg;
        rough[idx + 3] = 255;
        bump[idx] = bm;
        bump[idx + 1] = bm;
        bump[idx + 2] = bm;
        bump[idx + 3] = 255;
      }
    }
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    width,
    height,
    color,
    rough,
    bump,
    elapsedMs: t1 - t0,
  };
}

function createSmallEarthTextures(): {
  colorTex: THREE.CanvasTexture;
  roughTex: THREE.CanvasTexture;
  bumpTex: THREE.CanvasTexture;
} {
  const pixels = generatePlanetTexturePixels(TEX_W, TEX_H);

  const makeTex = (data: Uint8ClampedArray<ArrayBuffer>, isSRGB: boolean, anisotropy: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    const ctx = canvas.getContext('2d')!;
    const imgData = new ImageData(data, pixels.width, pixels.height);
    ctx.putImageData(imgData, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    if (isSRGB) tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = anisotropy;
    return tex;
  };

  return {
    colorTex: makeTex(pixels.color, true, 8),
    roughTex: makeTex(pixels.rough, false, 4),
    bumpTex: makeTex(pixels.bump, false, 4),
  };
}
