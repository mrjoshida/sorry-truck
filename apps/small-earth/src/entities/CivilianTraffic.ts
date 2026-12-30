import * as THREE from 'three';
import { initSharedAssetLoader } from '@sorry-truck/shared/assets/AssetLoader';
import { versionedAssetUrl } from '@sorry-truck/shared/assets/BuildVersion';
import type { GraphicsQuality } from '@sorry-truck/shared/core/GraphicsQuality';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PLANET_RADIUS, parallelTransportForwardInto, writeSurfaceQuaternion, writeSurfaceTransform } from '../world/PlanetMath';
import { getScenicBeltwayNormals, getScenicBeltwayPoint } from '../world/RoadNetwork';
import type { ParticleSystem } from '@sorry-truck/shared/render/ParticleSystem';

type VehicleArchetype = 'hatchback' | 'pickup' | 'sedan';

interface GlbVehicleAssets {
  bodyGeo: THREE.BufferGeometry;
  trimGeo: THREE.BufferGeometry;
  hoodGeo: THREE.BufferGeometry;
  parkedBodyGeo: THREE.BufferGeometry;
  trimMat: THREE.MeshStandardMaterial;
  detachLocalPos: THREE.Vector3;
  hitLabel: string;
  dollars: number;
}

interface ArchetypeAssets {
  bodyGeo: THREE.BufferGeometry;
  glassGeo: THREE.BufferGeometry;
  trimGeo: THREE.BufferGeometry;
  lightsGeo: THREE.BufferGeometry;
  detachGeo: THREE.BufferGeometry;
  detachLocalPos: THREE.Vector3;
  hitLabel: string;
  dollars: number;
}

interface TrafficCar {
  mesh: THREE.Group;
  attachedDetach: THREE.Mesh;
  looseDetach: THREE.Mesh;
  detachLocalPos: THREE.Vector3;
  detachPos: THREE.Vector3;
  detachVel: THREE.Vector3;
  detachActive: boolean;
  detachSpinX: number;
  detachSpinZ: number;
  hitLabel: string;
  dollars: number;
  lane: 'equator' | 'ridgeway' | 'coastal';
  initialAngle: number;
  angle: number;
  dir: number;
  offset: number;
  laneOffsetMeters: number;
  swerveTimer: number;
  swerveDir: number;
  swerveOffsetM: number;
  swerveRollRad: number;
  speed: number;
  pos: THREE.Vector3;
  hitCooldown: number;
  knockVel: THREE.Vector3;
  knockTimer: number;
  tumbleRateX: number;
  tumbleRateY: number;
  tumbleRateZ: number;
}

export interface TrafficHit {
  pos: THREE.Vector3;
  up: THREE.Vector3;
  dollars: number;
  label: string;
}

const CAR_COLORS = [0x9e2b25, 0x2f5d50, 0x455a75, 0xc7a74a, 0xd8dce0, 0x3b3e45];
const ARCHETYPES: VehicleArchetype[] = ['hatchback', 'pickup', 'sedan'];
const TRAFFIC_CULL_DIST_SQ = 64 * 64;

function boxPart(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rotX = 0,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotX !== 0) g.rotateX(rotX);
  g.translate(x, y, z);
  return g;
}

function wheelPart(radius: number, width: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, width, 12);
  g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  const merged = mergeGeometries(normalized, false);
  for (const p of normalized) p.dispose();
  if (!merged) {
    throw new Error('CivilianTraffic: failed to merge archetype geometries');
  }
  return merged;
}

function paintGeometry(geo: THREE.BufferGeometry, colorHex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  const count = g.getAttribute('position').count;
  const col = new THREE.Color(colorHex);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

function packVehicleParts(
  wheelSet: { wheelsGeo: THREE.BufferGeometry; rimsGeo: THREE.BufferGeometry; wellsGeo: THREE.BufferGeometry },
  bumpersGeo: THREE.BufferGeometry,
  headlightsGeo: THREE.BufferGeometry,
  taillightsGeo: THREE.BufferGeometry,
  bedLinerGeo: THREE.BufferGeometry | null,
): { trimGeo: THREE.BufferGeometry; lightsGeo: THREE.BufferGeometry } {
  const trimParts = [
    paintGeometry(wheelSet.wheelsGeo, 0x14161a),
    paintGeometry(wheelSet.rimsGeo, 0xb8c0cc),
    paintGeometry(wheelSet.wellsGeo, 0x0c0e11),
    paintGeometry(bumpersGeo, 0x262a31),
  ];
  if (bedLinerGeo) trimParts.push(paintGeometry(bedLinerGeo, 0x1d2024));
  const lightsGeo = mergeParts([
    paintGeometry(headlightsGeo, 0xffe8a3),
    paintGeometry(taillightsGeo, 0xff2028),
  ]);
  return {
    trimGeo: mergeParts(trimParts),
    lightsGeo,
  };
}

function buildWheelsSet(
  radius: number,
  width: number,
  halfTrack: number,
  frontZ: number,
  rearZ: number,
): {
  wheelsGeo: THREE.BufferGeometry;
  rimsGeo: THREE.BufferGeometry;
  wellsGeo: THREE.BufferGeometry;
} {
  const wheels: THREE.BufferGeometry[] = [];
  const rims: THREE.BufferGeometry[] = [];
  const wells: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    for (const wz of [frontZ, rearZ]) {
      wheels.push(wheelPart(radius, width, sx * halfTrack, radius, wz));
      rims.push(wheelPart(radius * 0.54, width + 0.03, sx * halfTrack, radius, wz));
      wells.push(boxPart(width + 0.08, radius * 1.25, radius * 2.38, sx * (halfTrack - 0.09), radius * 1.18, wz));
    }
  }
  return {
    wheelsGeo: mergeParts(wheels),
    rimsGeo: mergeParts(rims),
    wellsGeo: mergeParts(wells),
  };
}

function createArchetypeAssets(archetype: VehicleArchetype): ArchetypeAssets {
  if (archetype === 'hatchback') {
    const wheelSet = buildWheelsSet(0.34, 0.24, 0.88, -1.16, 1.16);
    const bodyGeo = mergeParts([
      boxPart(1.82, 0.62, 3.65, 0, 0.65, 0), // lower body
      boxPart(1.86, 0.16, 1.54, 0, 0.40, 0), // rocker skirts
      boxPart(1.62, 0.66, 2.15, 0, 1.28, 0.56), // tall boxy rear cabin
      boxPart(1.56, 0.10, 0.28, 0, 1.62, 1.66), // rear hatch spoiler lip
    ]);
    const glassGeo = mergeParts([
      boxPart(1.52, 0.60, 0.08, 0, 1.26, -0.58, -0.44), // front windshield (-Z)
      boxPart(1.48, 0.54, 0.08, 0, 1.27, 1.63, 0.22), // rear hatch glass (+Z)
      boxPart(1.66, 0.42, 1.84, 0, 1.29, 0.56), // side windows
    ]);
    const bumpersGeo = mergeParts([
      boxPart(1.90, 0.24, 0.24, 0, 0.44, -1.86), // front bumper
      boxPart(1.90, 0.24, 0.24, 0, 0.44, 1.86), // rear bumper
    ]);
    const headlightsGeo = mergeParts([
      boxPart(0.36, 0.18, 0.10, -0.62, 0.72, -1.84),
      boxPart(0.36, 0.18, 0.10, 0.62, 0.72, -1.84),
    ]);
    const taillightsGeo = mergeParts([
      boxPart(0.42, 0.20, 0.10, -0.62, 0.78, 1.84),
      boxPart(0.42, 0.20, 0.10, 0.62, 0.78, 1.84),
      boxPart(0.56, 0.06, 0.08, 0, 1.56, 1.67), // CHMSL high brake bar
    ]);
    // Detachable hood + front grille lip (centered at local origin for clean tumbling!)
    const detachGeo = mergeParts([
      boxPart(1.68, 0.11, 1.12, 0, 0, 0, 0.08),
      boxPart(1.50, 0.18, 0.12, 0, -0.14, -0.58),
    ]);
    const packed = packVehicleParts(wheelSet, bumpersGeo, headlightsGeo, taillightsGeo, null);
    return {
      bodyGeo,
      glassGeo,
      ...packed,
      detachGeo,
      detachLocalPos: new THREE.Vector3(0, 0.99, -1.24),
      hitLabel: 'HATCHBACK LAUNCHED!',
      dollars: 8500,
    };
  }

  if (archetype === 'pickup') {
    const wheelSet = buildWheelsSet(0.40, 0.28, 0.98, -1.48, 1.38);
    const bodyGeo = mergeParts([
      boxPart(1.68, 0.28, 4.30, 0, 0.48, 0.05), // lower frame rail
      boxPart(1.98, 0.78, 1.48, 0, 0.90, -1.48), // engine bay (-Z)
      boxPart(1.98, 0.78, 1.42, 0, 0.90, -0.22), // lower cab doors
      boxPart(1.94, 0.84, 1.42, 0, 1.56, -0.22), // upright cab greenhouse
      boxPart(0.24, 0.68, 1.98, -0.88, 0.96, 1.42), // cargo bed left wall
      boxPart(0.24, 0.68, 1.98, 0.88, 0.96, 1.42), // cargo bed right wall
      boxPart(1.88, 0.68, 0.18, 0, 0.96, 0.48), // cargo bed front bulkhead
      boxPart(1.96, 0.66, 0.16, 0, 0.95, 2.36), // rear tailgate (+Z)
    ]);
    const bedLinerGeo = mergeParts([
      boxPart(1.56, 0.16, 1.88, 0, 0.68, 1.42), // spray-in bed floor
      boxPart(1.56, 0.54, 0.06, 0, 0.94, 2.26), // inner tailgate liner
    ]);
    const glassGeo = mergeParts([
      boxPart(1.76, 0.62, 0.08, 0, 1.62, -0.94, -0.32), // front windshield (-Z)
      boxPart(1.52, 0.48, 0.08, 0, 1.62, 0.49), // rear cab window
      boxPart(1.98, 0.46, 1.10, 0, 1.62, -0.22), // side cab windows
    ]);
    const bumpersGeo = mergeParts([
      boxPart(2.08, 0.30, 0.28, 0, 0.50, -2.28), // heavy front bumper
      boxPart(2.08, 0.28, 0.26, 0, 0.50, 2.48), // heavy rear bumper
      boxPart(0.26, 0.07, 2.02, -0.88, 1.32, 1.42), // left bed rail cap
      boxPart(0.26, 0.07, 2.02, 0.88, 1.32, 1.42), // right bed rail cap
      boxPart(1.98, 0.07, 0.18, 0, 1.30, 2.36), // tailgate top cap
    ]);
    const headlightsGeo = mergeParts([
      boxPart(0.42, 0.24, 0.10, -0.68, 0.92, -2.24),
      boxPart(0.42, 0.24, 0.10, 0.68, 0.92, -2.24),
    ]);
    const taillightsGeo = mergeParts([
      boxPart(0.22, 0.44, 0.10, -0.86, 0.96, 2.46),
      boxPart(0.22, 0.44, 0.10, 0.86, 0.96, 2.46),
    ]);
    // Detachable pickup hood + front grille plate
    const detachGeo = mergeParts([
      boxPart(1.82, 0.13, 1.34, 0, 0, 0, 0.05),
      boxPart(1.74, 0.28, 0.12, 0, -0.22, -0.72),
    ]);
    const packed = packVehicleParts(wheelSet, bumpersGeo, headlightsGeo, taillightsGeo, bedLinerGeo);
    return {
      bodyGeo,
      glassGeo,
      ...packed,
      detachGeo,
      detachLocalPos: new THREE.Vector3(0, 1.33, -1.52),
      hitLabel: 'PICKUP FLIPPED!',
      dollars: 10500,
    };
  }

  // Classic 3-box sedan
  const wheelSet = buildWheelsSet(0.35, 0.24, 0.90, -1.28, 1.28);
  const bodyGeo = mergeParts([
    boxPart(1.86, 0.62, 4.25, 0, 0.66, 0), // lower sedan body
    boxPart(1.64, 0.58, 1.98, 0, 1.24, 0.08), // central cabin greenhouse
    boxPart(1.74, 0.08, 0.22, 0, 0.99, 1.96), // trunk lip
  ]);
  const glassGeo = mergeParts([
    boxPart(1.54, 0.58, 0.08, 0, 1.22, -0.96, -0.52), // sloped front windshield (-Z)
    boxPart(1.52, 0.56, 0.08, 0, 1.22, 1.12, 0.50), // sloped rear window (+Z)
    boxPart(1.68, 0.40, 1.72, 0, 1.25, 0.08), // side windows
  ]);
  const bumpersGeo = mergeParts([
    boxPart(1.94, 0.24, 0.26, 0, 0.44, -2.18), // front bumper
    boxPart(1.94, 0.24, 0.26, 0, 0.44, 2.18), // rear bumper
  ]);
  const headlightsGeo = mergeParts([
    boxPart(0.38, 0.18, 0.10, -0.64, 0.72, -2.14),
    boxPart(0.38, 0.18, 0.10, 0.64, 0.72, -2.14),
  ]);
  const taillightsGeo = mergeParts([
    boxPart(0.48, 0.18, 0.10, -0.60, 0.74, 2.14),
    boxPart(0.48, 0.18, 0.10, 0.60, 0.74, 2.14),
  ]);
  const detachGeo = mergeParts([
    boxPart(1.68, 0.11, 1.18, 0, 0, 0, 0.07),
    boxPart(1.56, 0.18, 0.12, 0, -0.14, -0.62),
  ]);
  const packed = packVehicleParts(wheelSet, bumpersGeo, headlightsGeo, taillightsGeo, null);
  return {
    bodyGeo,
    glassGeo,
    ...packed,
    detachGeo,
    detachLocalPos: new THREE.Vector3(0, 1.00, -1.48),
    hitLabel: 'SEDAN TUMBLED!',
    dollars: 9000,
  };
}

export interface SharedVehicleKit {
  bodyMats: THREE.MeshStandardMaterial[];
  glassMat: THREE.MeshStandardMaterial;
  trimMat: THREE.MeshStandardMaterial;
  lightsMat: THREE.MeshBasicMaterial;
  parkedHullGeos: Map<string, THREE.BufferGeometry>;
  assetMap: Map<VehicleArchetype, ArchetypeAssets>;
  glbAssets: Map<VehicleArchetype, GlbVehicleAssets>;
  glbLoaded: boolean;
}

const ARCHETYPE_GLB_ROOTS: Record<VehicleArchetype, string> = {
  hatchback: 'CivHatchback',
  pickup: 'CivPickup',
  sedan: 'CivSedan',
};

const ARCHETYPE_META: Record<VehicleArchetype, { hitLabel: string; dollars: number }> = {
  hatchback: { hitLabel: 'HATCHBACK LAUNCHED!', dollars: 8500 },
  pickup: { hitLabel: 'PICKUP FLIPPED!', dollars: 10500 },
  sedan: { hitLabel: 'SEDAN TUMBLED!', dollars: 9000 },
};

function computeRelativeMatrix(node: THREE.Object3D, ancestor: THREE.Object3D): THREE.Matrix4 {
  const mat = new THREE.Matrix4();
  let cur: THREE.Object3D | null = node;
  while (cur && cur !== ancestor) {
    cur.updateMatrix();
    mat.premultiply(cur.matrix);
    cur = cur.parent;
  }
  return mat;
}

function normalizeGeoForMerge(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  // Strip attributes not shared between BodyPaint and BreakawayHood before merging parked hull
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

/**
 * Load stylized-PBR civilian vehicle archetypes from `/assets/models/civilian_cars.glb`
 * into the shared vehicle kit so both moving traffic (3 meshes/car) and parked cars
 * (2 meshes/car) reuse one compact geometry & material pool. Falls back cleanly on error.
 */
export async function loadCivilianCarsIntoKit(
  kit: SharedVehicleKit,
  url = versionedAssetUrl('/assets/models/civilian_cars.glb'),
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const loader = initSharedAssetLoader();
    const gltf = await loader.loadAsync(url);
    const root = gltf.scene;
    root.updateMatrixWorld(true);

    let sharedTrimMat: THREE.MeshStandardMaterial | null = null;
    const loaded = new Map<VehicleArchetype, GlbVehicleAssets>();

    for (const archetype of ARCHETYPES) {
      const rootName = ARCHETYPE_GLB_ROOTS[archetype];
      const vehRoot = root.getObjectByName(rootName);
      if (!vehRoot) continue;

      let bodyMesh: THREE.Mesh | null = null;
      let trimMesh: THREE.Mesh | null = null;
      let hoodMesh: THREE.Mesh | null = null;
      vehRoot.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return;
        const m = obj as THREE.Mesh;
        if (m.name.endsWith('_BodyPaint')) bodyMesh = m;
        else if (m.name.endsWith('_TrimAndWheels')) trimMesh = m;
        else if (m.name.endsWith('_BreakawayHood')) hoodMesh = m;
      });
      if (!bodyMesh || !trimMesh || !hoodMesh) continue;

      const bm = bodyMesh as THREE.Mesh;
      const tm = trimMesh as THREE.Mesh;
      const hm = hoodMesh as THREE.Mesh;

      const bodyLocal = computeRelativeMatrix(bm, vehRoot);
      const bodyGeo = bm.geometry.clone();
      bodyGeo.applyMatrix4(bodyLocal);
      bodyGeo.computeBoundingSphere();

      const trimLocal = computeRelativeMatrix(tm, vehRoot);
      const trimGeo = tm.geometry.clone();
      trimGeo.applyMatrix4(trimLocal);
      trimGeo.computeBoundingSphere();

      const hoodLocal = computeRelativeMatrix(hm, vehRoot);
      const detachLocalPos = new THREE.Vector3();
      const hoodQuat = new THREE.Quaternion();
      const hoodScale = new THREE.Vector3();
      hoodLocal.decompose(detachLocalPos, hoodQuat, hoodScale);
      const hoodRotScale = new THREE.Matrix4().compose(new THREE.Vector3(), hoodQuat, hoodScale);
      const hoodGeo = hm.geometry.clone();
      hoodGeo.applyMatrix4(hoodRotScale);
      hoodGeo.computeBoundingSphere();

      // Merge BodyPaint + BreakawayHood once per archetype for 2-draw-call parked cars
      const hoodPlaced = hoodGeo.clone();
      hoodPlaced.translate(detachLocalPos.x, detachLocalPos.y, detachLocalPos.z);
      const parkedBodyGeo = mergeGeometries(
        [normalizeGeoForMerge(bodyGeo), normalizeGeoForMerge(hoodPlaced)],
        false,
      );
      hoodPlaced.dispose();
      if (!parkedBodyGeo) {
        bodyGeo.dispose();
        trimGeo.dispose();
        hoodGeo.dispose();
        continue;
      }
      parkedBodyGeo.computeBoundingSphere();

      if (!sharedTrimMat) {
        const rawTrimMat = tm.material as THREE.MeshStandardMaterial;
        sharedTrimMat = rawTrimMat.clone();
        sharedTrimMat.vertexColors = Boolean(trimGeo.getAttribute('color'));
        sharedTrimMat.needsUpdate = true;
      }

      // Sync shared colorway body materials to match Blender BodyPaintMat satin sheen
      const meta = ARCHETYPE_META[archetype];
      loaded.set(archetype, {
        bodyGeo,
        trimGeo,
        hoodGeo,
        parkedBodyGeo,
        trimMat: sharedTrimMat,
        detachLocalPos,
        hitLabel: meta.hitLabel,
        dollars: meta.dollars,
      });
    }

    if (loaded.size === ARCHETYPES.length) {
      kit.glbAssets.clear();
      for (const [arch, assets] of loaded.entries()) {
        kit.glbAssets.set(arch, assets);
      }
      for (const mat of kit.bodyMats) {
        mat.roughness = 0.34;
        mat.metalness = 0.28;
      }
      kit.glbLoaded = true;
      return true;
    }
    return false;
  } catch (err) {
    console.warn('CivilianTraffic: civilian_cars.glb unavailable, using procedural fallback', err);
    return false;
  }
}

/** Shared detailed pickup/hatchback/sedan geometry + material pool reused by traffic & parked cars. */
export function createSharedVehicleKit(): SharedVehicleKit {
  const bodyMats = CAR_COLORS.map(
    (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.34, metalness: 0.28 }),
  );
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x1a2533, roughness: 0.14, metalness: 0.62 });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.32,
  });
  const lightsMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    toneMapped: false,
  });
  const assetMap = new Map<VehicleArchetype, ArchetypeAssets>();
  for (const arch of ARCHETYPES) {
    assetMap.set(arch, createArchetypeAssets(arch));
  }
  return {
    bodyMats,
    glassMat,
    trimMat,
    lightsMat,
    parkedHullGeos: new Map(),
    assetMap,
    glbAssets: new Map(),
    glbLoaded: false,
  };
}

export function applyVehicleKitGraphicsQuality(kit: SharedVehicleKit, quality: GraphicsQuality): void {
  const isUltra = quality === 'ultra';
  for (const mat of kit.bodyMats) {
    mat.envMapIntensity = isUltra ? 2.0 : 1.0;
    mat.roughness = isUltra ? 0.16 : 0.34;
    mat.metalness = isUltra ? 0.42 : 0.28;
  }
  kit.glassMat.envMapIntensity = isUltra ? 2.3 : 1.0;
  kit.glassMat.roughness = isUltra ? 0.06 : 0.14;
  kit.trimMat.envMapIntensity = isUltra ? 1.65 : 1.0;
  for (const glb of kit.glbAssets.values()) {
    glb.trimMat.envMapIntensity = isUltra ? 1.65 : 1.0;
  }
}

/** Build a 3-draw-call GLB traffic car (or 5-draw-call procedural fallback) reusing shared geometries. */
export function buildSharedVehicleGroup(
  kit: SharedVehicleKit,
  colorIdx: number,
  archetypeIdx = colorIdx,
  includeAttachedDetach = true,
): {
  group: THREE.Group;
  detachGeo: THREE.BufferGeometry;
  detachLocalPos: THREE.Vector3;
  hitLabel: string;
  dollars: number;
  bodyMat: THREE.MeshStandardMaterial;
  attachedDetach: THREE.Mesh;
} {
  const archetype = ARCHETYPES[((archetypeIdx % ARCHETYPES.length) + ARCHETYPES.length) % ARCHETYPES.length];
  const bodyMat = kit.bodyMats[((colorIdx % kit.bodyMats.length) + kit.bodyMats.length) % kit.bodyMats.length];

  const glb = kit.glbAssets.get(archetype);
  if (kit.glbLoaded && glb) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(glb.bodyGeo, bodyMat);
    body.castShadow = false;
    body.receiveShadow = true;

    const trim = new THREE.Mesh(glb.trimGeo, glb.trimMat);
    trim.castShadow = false;
    trim.receiveShadow = true;

    const attachedDetach = new THREE.Mesh(glb.hoodGeo, bodyMat);
    attachedDetach.position.copy(glb.detachLocalPos);
    attachedDetach.visible = includeAttachedDetach;

    g.add(body, trim, attachedDetach);
    return {
      group: g,
      detachGeo: glb.hoodGeo,
      detachLocalPos: glb.detachLocalPos,
      hitLabel: glb.hitLabel,
      dollars: glb.dollars,
      bodyMat,
      attachedDetach,
    };
  }

  const assets = kit.assetMap.get(archetype)!;
  const g = new THREE.Group();
  const body = new THREE.Mesh(assets.bodyGeo, bodyMat);
  body.castShadow = false;
  body.receiveShadow = true;

  const glass = new THREE.Mesh(assets.glassGeo, kit.glassMat);
  const trim = new THREE.Mesh(assets.trimGeo, kit.trimMat);
  const lights = new THREE.Mesh(assets.lightsGeo, kit.lightsMat);

  const attachedDetach = new THREE.Mesh(assets.detachGeo, bodyMat);
  attachedDetach.position.copy(assets.detachLocalPos);
  attachedDetach.visible = includeAttachedDetach;

  g.add(body, glass, trim, lights, attachedDetach);
  return {
    group: g,
    detachGeo: assets.detachGeo,
    detachLocalPos: assets.detachLocalPos,
    hitLabel: assets.hitLabel,
    dollars: assets.dollars,
    bodyMat,
    attachedDetach,
  };
}

/** Build an ultra-lean 2-draw-call parked curbside car (GLB-backed when loaded, procedural fallback otherwise). */
export function buildMergedParkedCarGroup(
  kit: SharedVehicleKit,
  colorIdx: number,
  archetypeIdx = colorIdx,
): THREE.Group {
  const cIdx = ((colorIdx % CAR_COLORS.length) + CAR_COLORS.length) % CAR_COLORS.length;
  const aIdx = ((archetypeIdx % ARCHETYPES.length) + ARCHETYPES.length) % ARCHETYPES.length;
  const archetype = ARCHETYPES[aIdx];

  const glb = kit.glbAssets.get(archetype);
  if (kit.glbLoaded && glb) {
    const g = new THREE.Group();
    const hull = new THREE.Mesh(glb.parkedBodyGeo, kit.bodyMats[cIdx]);
    hull.castShadow = false;
    hull.receiveShadow = true;
    const trim = new THREE.Mesh(glb.trimGeo, glb.trimMat);
    trim.castShadow = false;
    trim.receiveShadow = true;
    g.add(hull, trim);
    return g;
  }

  const assets = kit.assetMap.get(archetype)!;
  const key = `${archetype}:${cIdx}`;
  let hullGeo = kit.parkedHullGeos.get(key);
  if (!hullGeo) {
    const detachMoved = assets.detachGeo.clone();
    detachMoved.translate(assets.detachLocalPos.x, assets.detachLocalPos.y, assets.detachLocalPos.z);
    hullGeo = mergeParts([
      paintGeometry(assets.bodyGeo.clone(), CAR_COLORS[cIdx]),
      paintGeometry(detachMoved, CAR_COLORS[cIdx]),
      paintGeometry(assets.glassGeo.clone(), 0x1a2533),
      assets.trimGeo.clone(),
    ]);
    kit.parkedHullGeos.set(key, hullGeo);
  }
  const g = new THREE.Group();
  const hull = new THREE.Mesh(hullGeo, kit.trimMat);
  hull.castShadow = false;
  hull.receiveShadow = true;
  const lights = new THREE.Mesh(assets.lightsGeo, kit.lightsMat);
  g.add(hull, lights);
  return g;
}

export class CivilianTraffic {
  private readonly cars: TrafficCar[] = [];
  private readonly kit: SharedVehicleKit;
  private readonly beltwayNormals: THREE.Vector3[];
  private readonly _up = new THREE.Vector3();
  private readonly _away = new THREE.Vector3();
  private readonly _sparkPos = new THREE.Vector3();
  private readonly _scenicP0 = new THREE.Vector3();
  private readonly _scenicP1 = new THREE.Vector3();
  private readonly _scenicFwd = new THREE.Vector3();
  private readonly _scenicRight = new THREE.Vector3();
  private readonly _swerveRollQuat = new THREE.Quaternion();
  private readonly _axisZ = new THREE.Vector3(0, 0, 1);
  private readonly _hits: TrafficHit[] = [];

  constructor(scene: THREE.Scene, sharedKit?: SharedVehicleKit) {
    this.kit = sharedKit ?? createSharedVehicleKit();
    this.beltwayNormals = getScenicBeltwayNormals();

    // 22 total shared-geometry cruisers: 10 equatorial + 6 Ridgeway + 6 Coastal Switchback
    for (let i = 0; i < 22; i++) {
      const {
        group: g,
        detachGeo,
        detachLocalPos,
        hitLabel,
        dollars,
        bodyMat,
        attachedDetach,
      } = buildSharedVehicleGroup(this.kit, i, i, true);

      // Pre-allocated sibling flying hood/bumper piece shown only while tumbling!
      const looseDetach = new THREE.Mesh(detachGeo, bodyMat);
      looseDetach.visible = false;
      scene.add(looseDetach);

      let lane: 'equator' | 'ridgeway' | 'coastal' = 'equator';
      let angle = 0;
      let dir = i % 2 === 0 ? 1 : -1;
      let laneOffsetMeters = dir > 0 ? 3.8 : -3.8;
      if (i < 10) {
        lane = 'equator';
        angle = (i / 10) * Math.PI * 2 + 0.35;
      } else if (i < 16) {
        lane = 'ridgeway';
        const k = i - 10;
        dir = k % 2 === 0 ? 1 : -1;
        angle = (k / 6) * Math.PI * 2 + 0.42;
        laneOffsetMeters = dir > 0 ? 2.75 : -2.75;
      } else {
        lane = 'coastal';
        const k = i - 16;
        dir = k % 2 === 0 ? 1 : -1;
        angle = (k / 6) * Math.PI * 2 + 0.78;
        laneOffsetMeters = dir > 0 ? 2.75 : -2.75;
      }

      const offset = dir > 0 ? 0.036 : -0.036;
      const car: TrafficCar = {
        mesh: g,
        attachedDetach,
        looseDetach,
        detachLocalPos: detachLocalPos.clone(),
        detachPos: new THREE.Vector3(),
        detachVel: new THREE.Vector3(),
        detachActive: false,
        detachSpinX: 0,
        detachSpinZ: 0,
        hitLabel,
        dollars,
        lane,
        initialAngle: angle,
        angle,
        dir,
        offset,
        laneOffsetMeters,
        swerveTimer: 0,
        swerveDir: 0,
        swerveOffsetM: 0,
        swerveRollRad: 0,
        speed: 0.105 + (i % 4) * 0.018,
        pos: new THREE.Vector3(),
        hitCooldown: 0,
        knockVel: new THREE.Vector3(),
        knockTimer: 0,
        tumbleRateX: 0,
        tumbleRateY: 0,
        tumbleRateZ: 0,
      };
      this.syncCruiseTransform(car);
      scene.add(g);
      this.cars.push(car);
    }
  }

  getKit(): SharedVehicleKit {
    return this.kit;
  }

  reset(): void {
    for (const c of this.cars) {
      c.angle = c.initialAngle;
      c.hitCooldown = 0;
      c.knockTimer = 0;
      c.swerveTimer = 0;
      c.swerveDir = 0;
      c.swerveOffsetM = 0;
      c.swerveRollRad = 0;
      c.knockVel.set(0, 0, 0);
      c.tumbleRateX = 0;
      c.tumbleRateY = 0;
      c.tumbleRateZ = 0;
      c.detachActive = false;
      c.detachVel.set(0, 0, 0);
      c.looseDetach.visible = false;
      c.attachedDetach.visible = true;
      this.syncCruiseTransform(c);
    }
  }

  /** Trigger lateral panic swerve away from explosions, snapped poles, horns, or setpiece collapses. */
  panicSwerveFrom(origin: THREE.Vector3, radius = 26): number {
    const rSq = radius * radius;
    let swerved = 0;
    for (const c of this.cars) {
      if (c.knockTimer > 0) continue;
      if (c.pos.distanceToSquared(origin) > rSq) continue;
      this._up.copy(c.pos).normalize();
      this._scenicFwd.set(0, 0, -1).applyQuaternion(c.mesh.quaternion);
      this._scenicRight.crossVectors(this._scenicFwd, this._up);
      if (this._scenicRight.lengthSq() > 1e-6) this._scenicRight.normalize();
      else this._scenicRight.set(1, 0, 0);
      this._away.copy(c.pos).sub(origin);
      const side = this._away.dot(this._scenicRight) >= 0 ? 1 : -1;
      c.swerveDir = side;
      c.swerveTimer = Math.max(c.swerveTimer, 2.1);
      swerved++;
    }
    return swerved;
  }

  getCarStateForTest(): ReadonlyArray<{ swerveTimer: number; swerveOffsetM: number; swerveRollRad: number }> {
    return this.cars.map((c) => ({
      swerveTimer: c.swerveTimer,
      swerveOffsetM: c.swerveOffsetM,
      swerveRollRad: c.swerveRollRad,
    }));
  }

  update(
    dt: number,
    truckPos: THREE.Vector3,
    truckVel: THREE.Vector3,
    particles: ParticleSystem,
  ): TrafficHit[] {
    const hits = this._hits;
    hits.length = 0;
    const truckSpeed = truckVel.length();

    for (const c of this.cars) {
      if (c.hitCooldown > 0) c.hitCooldown = Math.max(0, c.hitCooldown - dt);

      if (c.detachActive) {
        this._up.copy(c.detachPos).normalize();
        c.detachVel.addScaledVector(this._up, -26 * dt);
        c.detachPos.addScaledVector(c.detachVel, dt);
        if (c.detachPos.lengthSq() < (PLANET_RADIUS + 0.12) * (PLANET_RADIUS + 0.12)) {
          c.detachPos.normalize().multiplyScalar(PLANET_RADIUS + 0.12);
          const radial = c.detachVel.dot(this._up);
          if (radial < 0) {
            c.detachVel.addScaledVector(this._up, -1.48 * radial);
          }
          c.detachVel.multiplyScalar(0.76);
        }
        c.looseDetach.position.copy(c.detachPos);
        c.looseDetach.rotateX(dt * c.detachSpinX);
        c.looseDetach.rotateZ(dt * c.detachSpinZ);
        c.looseDetach.visible = c.detachPos.distanceToSquared(truckPos) < TRAFFIC_CULL_DIST_SQ;
      }

      if (c.knockTimer > 0) {
        c.knockTimer -= dt;
        this._up.copy(c.pos).normalize();
        c.knockVel.addScaledVector(this._up, -26 * dt);
        c.pos.addScaledVector(c.knockVel, dt);
        if (c.pos.lengthSq() < (PLANET_RADIUS + 0.18) * (PLANET_RADIUS + 0.18)) {
          c.pos.normalize().multiplyScalar(PLANET_RADIUS + 0.18);
          const radial = c.knockVel.dot(this._up);
          if (radial < 0) {
            c.knockVel.addScaledVector(this._up, -1.48 * radial);
          }
          c.knockVel.multiplyScalar(0.72);
        }
        c.mesh.position.copy(c.pos);
        c.mesh.rotateX(dt * c.tumbleRateX);
        c.mesh.rotateY(dt * c.tumbleRateY);
        c.mesh.rotateZ(dt * c.tumbleRateZ);
        c.mesh.visible = c.pos.distanceToSquared(truckPos) < TRAFFIC_CULL_DIST_SQ;

        if (c.knockTimer <= 0) {
          c.detachActive = false;
          c.looseDetach.visible = false;
          c.attachedDetach.visible = true;
          c.swerveTimer = 0;
          c.swerveDir = 0;
          c.swerveOffsetM = 0;
          c.swerveRollRad = 0;
          c.angle += 0.6;
          this.syncCruiseTransform(c);
        }
        continue;
      }

      const speedMult = c.swerveTimer > 0 ? 1.32 : 1.0;
      if (c.swerveTimer > 0) {
        c.swerveTimer = Math.max(0, c.swerveTimer - dt);
        const targetOff = c.swerveDir * 2.4 * Math.min(1, c.swerveTimer / 0.65);
        // Lean roof outward away from turn direction like real suspension roll
        const targetRoll = c.swerveDir * 0.16 * Math.min(1, c.swerveTimer / 0.65);
        const alpha = 1 - Math.exp(-7.5 * dt);
        c.swerveOffsetM = THREE.MathUtils.lerp(c.swerveOffsetM, targetOff, alpha);
        c.swerveRollRad = THREE.MathUtils.lerp(c.swerveRollRad, targetRoll, alpha);
      } else if (Math.abs(c.swerveOffsetM) > 0.005 || Math.abs(c.swerveRollRad) > 0.002) {
        const recover = 1 - Math.exp(-4.5 * dt);
        c.swerveOffsetM = THREE.MathUtils.lerp(c.swerveOffsetM, 0, recover);
        c.swerveRollRad = THREE.MathUtils.lerp(c.swerveRollRad, 0, recover);
      } else {
        c.swerveOffsetM = 0;
        c.swerveRollRad = 0;
      }

      c.angle += c.dir * c.speed * speedMult * dt;
      this.syncCruiseTransform(c);

      const dSq = c.pos.distanceToSquared(truckPos);
      c.mesh.visible = dSq < TRAFFIC_CULL_DIST_SQ;

      if (c.hitCooldown <= 0 && dSq < 16.5 && truckSpeed > 5.0) {
        c.hitCooldown = 2.6;
        c.knockTimer = 2.4;
        this._up.copy(c.pos).normalize();
        this._away.copy(c.pos).sub(truckPos).normalize();

        // Bigger dramatic tumble for the vehicle hull!
        c.knockVel
          .copy(truckVel)
          .multiplyScalar(0.92)
          .addScaledVector(this._away, 15.0)
          .addScaledVector(this._up, 15.0);
        c.tumbleRateX = (Math.random() > 0.5 ? 1 : -1) * (6.2 + Math.random() * 2.5);
        c.tumbleRateY = (Math.random() - 0.5) * 4.5;
        c.tumbleRateZ = (Math.random() > 0.5 ? 1 : -1) * (4.8 + Math.random() * 2.4);

        // Detach & fling the vehicle's hood / front bumper piece!
        c.attachedDetach.visible = false;
        c.detachActive = true;
        c.detachPos.copy(c.detachLocalPos).applyQuaternion(c.mesh.quaternion).add(c.pos);
        c.looseDetach.position.copy(c.detachPos);
        c.looseDetach.quaternion.copy(c.mesh.quaternion);
        c.looseDetach.visible = true;
        c.detachVel
          .copy(truckVel)
          .multiplyScalar(0.65)
          .addScaledVector(this._away, 18.0 + Math.random() * 4.0)
          .addScaledVector(this._up, 17.5 + Math.random() * 4.5);
        c.detachSpinX = 9.5 + Math.random() * 4.0;
        c.detachSpinZ = (Math.random() > 0.5 ? 1 : -1) * (7.0 + Math.random() * 4.0);

        this._sparkPos.copy(c.pos).addScaledVector(this._up, 0.9);
        particles.emitSparks(this._sparkPos, this._away, this._up, 14);
        hits.push({
          pos: c.pos.clone(),
          up: this._up.clone(),
          dollars: c.dollars,
          label: c.hitLabel,
        });
      }
    }
    return hits;
  }

  private syncCruiseTransform(c: TrafficCar): void {
    if (c.lane === 'equator') {
      const lat = c.offset + c.dir * (c.swerveOffsetM / PLANET_RADIUS);
      const lon = c.angle;
      const heading = c.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      writeSurfaceTransform(lat, lon, heading, 0, c.pos, c.mesh.quaternion);
      if (Math.abs(c.swerveRollRad) > 0.001) {
        this._swerveRollQuat.setFromAxisAngle(this._axisZ, c.swerveRollRad);
        c.mesh.quaternion.multiply(this._swerveRollQuat);
      }
      c.mesh.position.copy(c.pos);
      return;
    }

    const beltIdx = c.lane === 'ridgeway' ? 0 : 1;
    // Reference beltway plane normal ensures consistent tangent handedness along tilted loops
    const step = c.dir * 0.015;
    getScenicBeltwayPoint(beltIdx, c.angle, this._scenicP0);
    getScenicBeltwayPoint(beltIdx, c.angle + step, this._scenicP1);
    this._scenicFwd.subVectors(this._scenicP1, this._scenicP0);
    this._scenicFwd.addScaledVector(this._scenicP0, -this._scenicFwd.dot(this._scenicP0));
    if (this._scenicFwd.lengthSq() < 1e-8) {
      this._scenicFwd.crossVectors(this.beltwayNormals[beltIdx], this._scenicP0);
    }
    this._scenicFwd.normalize();
    this._scenicRight.crossVectors(this._scenicFwd, this._scenicP0).normalize();

    c.pos
      .copy(this._scenicP0)
      .multiplyScalar(PLANET_RADIUS)
      .addScaledVector(this._scenicRight, c.laneOffsetMeters + c.swerveOffsetM)
      .normalize()
      .multiplyScalar(PLANET_RADIUS);

    this._up.copy(c.pos).normalize();
    parallelTransportForwardInto(this._scenicFwd, this._up, this._scenicFwd);
    c.mesh.position.copy(c.pos);
    writeSurfaceQuaternion(c.pos, this._scenicFwd, c.mesh.quaternion);
    if (Math.abs(c.swerveRollRad) > 0.001) {
      this._swerveRollQuat.setFromAxisAngle(this._axisZ, c.swerveRollRad);
      c.mesh.quaternion.multiply(this._swerveRollQuat);
    }
  }
}
