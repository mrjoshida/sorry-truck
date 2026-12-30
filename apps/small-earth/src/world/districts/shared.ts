import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type RAPIER from '@dimforge/rapier3d-compat';
import { PLANET_RADIUS, surfaceBasis, surfacePoint, surfaceTransformMatrix } from '../PlanetMath';
import {
  ROUNDABOUT_OUTER_RADIUS,
  getRoundaboutCenters,
  getScenicBeltwayNormals,
  getScenicBeltwayPoint,
  isNearRoad,
  isOrientedFootprintClearOfRoads,
  sampleRoadAtUnit,
} from '../RoadNetwork';
import type { PropPhysicsPool } from '../PropPhysicsPool';
import {
  BuildingArchitect,
  type BuildingCollider,
  type BuildingStyle,
} from '../BuildingArchitect';
import type { TreeForest } from '../TreeForest';
import { createSharedVehicleKit, type SharedVehicleKit } from '../../entities/CivilianTraffic';

export type StaticBuildingCollider = BuildingCollider;

export interface RepairBay {
  pos: THREE.Vector3;
  cooldown: number;
  beaconMat: THREE.MeshStandardMaterial;
}

export interface StuntRamp {
  pos: THREE.Vector3;
  forward: THREE.Vector3;
  right: THREE.Vector3;
  cooldown: number;
}

export interface CanopyRig {
  root: THREE.Group;
  roofPivot: THREE.Group;
  restRoofY: number;
  pumpPositions: THREE.Vector3[];
  pos: THREE.Vector3;
  right: THREE.Vector3;
  forward: THREE.Vector3;
  rampCooldown: number;
}

export interface WaterTowerRig {
  root: THREE.Group;
  fallAxisGroup: THREE.Group;
  pivot: THREE.Group;
  floodRing: THREE.Mesh;
  floodMat: THREE.MeshBasicMaterial;
  puddleMesh: THREE.Mesh;
  pos: THREE.Vector3;
  right: THREE.Vector3;
  forward: THREE.Vector3;
  collider: BuildingCollider;
  rapierCollider: RAPIER.Collider;
  fallDir: THREE.Vector3;
  rampCooldown: number;
}

export interface BridgeGantryRig {
  root: THREE.Group;
  gantryPivot: THREE.Group;
  restY: number;
  pos: THREE.Vector3;
  right: THREE.Vector3;
  forward: THREE.Vector3;
  rampDir: THREE.Vector3;
  tiltSign: -1 | 1;
  rampCooldown: number;
  hazardCooldown: number;
}

export interface LighthouseRig {
  root: THREE.Group;
  fallAxisGroup: THREE.Group;
  pivot: THREE.Group;
  fallback: THREE.Object3D;
  flashRing: THREE.Mesh;
  flashMat: THREE.MeshBasicMaterial;
  pos: THREE.Vector3;
  right: THREE.Vector3;
  forward: THREE.Vector3;
  collider: BuildingCollider;
  rapierCollider: RAPIER.Collider;
  fallDir: THREE.Vector3;
  rampCooldown: number;
}

export interface SiloRig {
  id: number;
  root: THREE.Group;
  fallAxisGroup: THREE.Group;
  pivot: THREE.Group;
  fallback: THREE.Object3D;
  chaffDome: THREE.Mesh;
  chaffMat: THREE.MeshBasicMaterial;
  pos: THREE.Vector3;
  right: THREE.Vector3;
  forward: THREE.Vector3;
  collider: BuildingCollider;
  rapierCollider: RAPIER.Collider;
  fallDir: THREE.Vector3;
  dustCooldown: number;
}

export interface BillboardRig {
  id: number;
  root: THREE.Group;
  pivot: THREE.Group;
  pos: THREE.Vector3;
  right: THREE.Vector3;
  forward: THREE.Vector3;
  fallDir: THREE.Vector3;
  fallSign: -1 | 1;
  collider: BuildingCollider;
  rapierCollider: RAPIER.Collider;
  rampCooldown: number;
}

export interface ContainerStackRig {
  id: number;
  mesh: THREE.InstancedMesh;
  bottomIdx: number;
  topIdx: number;
  bottomRestMatrix: THREE.Matrix4;
  topRestMatrix: THREE.Matrix4;
  lat: number;
  lon: number;
  heading: number;
  pos: THREE.Vector3;
  right: THREE.Vector3;
  forward: THREE.Vector3;
  rampDir: THREE.Vector3;
  tiltSign: -1 | 1;
  collider: BuildingCollider;
  rapierCollider: RAPIER.Collider;
  rampCooldown: number;
}

export interface UtilityPoleSnapEvent {
  pos: THREE.Vector3;
  up: THREE.Vector3;
  dollars: number;
  label: string;
}

export interface UtilityPoleController {
  update: (
    dt: number,
    truckPos: THREE.Vector3,
    truckVel: THREE.Vector3,
    truckAlt: number,
    onSnap: (ev: UtilityPoleSnapEvent) => void,
  ) => void;
  triggerBlast: (
    origin: THREE.Vector3,
    radius: number,
    onSnap: (ev: UtilityPoleSnapEvent) => void,
  ) => number;
  reset: () => void;
  getNearestIntactPosition: (origin: THREE.Vector3) => THREE.Vector3 | null;
}

export interface WorldUpdateHandle {
  buildings: StaticBuildingCollider[];
  repairBays: RepairBay[];
  ramps: StuntRamp[];
  streetlampPositions: THREE.Vector3[];
  buildingArchitect: BuildingArchitect;
  treeForest: TreeForest;
  utilityPoles: UtilityPoleController;
  loadWorldProps: () => Promise<void>;
  getCanopyRig: () => CanopyRig | null;
  getWaterTowerRig: () => WaterTowerRig | null;
  getBridgeGantryRig: () => BridgeGantryRig | null;
  getLighthouseRig: () => LighthouseRig | null;
  getSiloRigs: () => SiloRig[];
  getBillboardRigs: () => BillboardRig[];
  getContainerStackRigs: () => ContainerStackRig[];
  updateAnimatedProps: (timeSec: number) => void;
  updateVisibility: (truckPos: THREE.Vector3) => void;
  setReflectorPass: (inReflector: boolean) => void;
  setGraphicsQuality: (quality: 'classic' | 'ultra') => void;
}

export interface PropSlot {
  proxy: THREE.Object3D;
  fallback: THREE.Object3D;
}

export interface InstancedPropBinding {
  mesh: THREE.InstancedMesh;
  proxies: THREE.Object3D[];
  subLocalMatrix: THREE.Matrix4;
  prevVis: Uint8Array;
  prevPos: Float32Array;
}

export interface BarnSlot {
  group: THREE.Group;
  fallback: THREE.Object3D;
  siloPivot: THREE.Group;
  siloFallback: THREE.Object3D;
}

export interface ExtractedSubMesh {
  name: string;
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  localMat: THREE.Matrix4;
}

export function makeSignTexture(
  bg: string,
  border: string,
  line1: string,
  line2: string,
  textColor: string,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 224;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 640, 224);
  ctx.strokeStyle = border;
  ctx.lineWidth = 12;
  ctx.strokeRect(10, 10, 620, 204);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.font = "900 44px 'Arial Black', Impact, 'Bungee', sans-serif";
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = 6;
  const y1 = line2 ? 84 : 112;
  ctx.strokeText(line1, 320, y1, 584);
  ctx.fillStyle = textColor;
  ctx.fillText(line1, 320, y1, 584);
  if (line2) {
    ctx.font = "800 30px 'Space Mono', -apple-system, Helvetica, Arial, sans-serif";
    ctx.fillStyle = border;
    ctx.fillText(line2, 320, 154, 584);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function unitToLatLon(u: THREE.Vector3): { lat: number; lon: number } {
  return {
    lat: Math.asin(THREE.MathUtils.clamp(u.y, -1, 1)),
    lon: Math.atan2(u.z, u.x),
  };
}

export function buildFluffyCloudGeometry(): THREE.BufferGeometry {
  const puffs: THREE.BufferGeometry[] = [];
  const specs: Array<[number, number, number, number, number, number]> = [
    [0, 0.3, 0, 5.8, 2.7, 3.8],
    [-4.8, -0.3, 0.5, 4.1, 2.2, 3.1],
    [4.9, -0.2, -0.3, 4.4, 2.3, 3.2],
    [-2.0, 1.35, -0.5, 3.9, 2.2, 2.9],
    [2.3, 1.1, 0.7, 3.6, 2.0, 2.7],
  ];
  for (const [x, y, z, sx, sy, sz] of specs) {
    const p = new THREE.IcosahedronGeometry(1, 1);
    p.scale(sx, sy, sz);
    p.translate(x, y, z);
    puffs.push(p.index ? p.toNonIndexed() : p);
  }
  const merged = mergeGeometries(puffs, false);
  for (const p of puffs) p.dispose();
  if (!merged) {
    throw new Error('DistrictSpawner: failed to merge cloud puff geometries');
  }
  merged.computeVertexNormals();
  return merged;
}

export function mergePaintedBoxes(
  parts: Array<{ geo: THREE.BufferGeometry; color: number }>,
): THREE.BufferGeometry {
  const colored: THREE.BufferGeometry[] = [];
  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo;
    if (g !== part.geo) part.geo.dispose();
    const count = g.getAttribute('position').count;
    const col = new THREE.Color(part.color);
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      arr[i * 3] = col.r;
      arr[i * 3 + 1] = col.g;
      arr[i * 3 + 2] = col.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    colored.push(g);
  }
  const merged = mergeGeometries(colored, false);
  for (const c of colored) c.dispose();
  if (!merged) {
    throw new Error('DistrictSpawner: failed to merge painted geometries');
  }
  return merged;
}

export function extractSubMeshes(root: THREE.Object3D): ExtractedSubMesh[] {
  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  const out: ExtractedSubMesh[] = [];
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      const localMat = invRoot.clone().multiply(m.matrixWorld);
      out.push({
        name: m.name,
        geo: m.geometry,
        mat: Array.isArray(m.material) ? m.material[0] : m.material,
        localMat,
      });
    }
  });
  return out;
}

export interface DistrictContext {
  scene: THREE.Scene;
  world: RAPIER.World;
  rapier: typeof RAPIER;
  props: PropPhysicsPool;
  buildingArchitect: BuildingArchitect;
  vehicleKit: SharedVehicleKit;
  buildings: StaticBuildingCollider[];
  scenicGroups: Array<{ obj: THREE.Object3D; pos: THREE.Vector3 }>;
  flashingBeacons: THREE.MeshStandardMaterial[];
  repairBays: RepairBay[];
  ramps: StuntRamp[];
  streetlampPositions: THREE.Vector3[];
  roundaboutCenters: THREE.Vector3[];
  beltwayNormals: THREE.Vector3[];
  instancedSlots: Record<'streetlight' | 'hydrant' | 'mailbox' | 'dumpster', PropSlot[]>;
  instancedBindings: InstancedPropBinding[];
  reflectHiddenMeshes: THREE.Object3D[];
  gasPumpSlots: PropSlot[];
  stationCanopyPumps: THREE.Vector3[];
  barnSlots: BarnSlot[];
  siloRigs: SiloRig[];
  billboardRigs: BillboardRig[];
  containerStackRigs: ContainerStackRig[];
  canopyRig: CanopyRig | null;
  canopyAnchorGroup: THREE.Group | null;
  canopyFallback: THREE.Object3D | null;
  canopyPos: THREE.Vector3;
  canopyRight: THREE.Vector3;
  canopyForward: THREE.Vector3;
  waterTowerRig: WaterTowerRig | null;
  bridgeGantryRig: BridgeGantryRig | null;
  lighthouseRig: LighthouseRig | null;
  lighthouseBeaconMat: THREE.MeshStandardMaterial | null;
  zeroScaleMat: THREE.Matrix4;
  tmpInstMat: THREE.Matrix4;
  mats: {
    concrete: THREE.MeshStandardMaterial;
    gasRed: THREE.MeshStandardMaterial;
    bridgeRed: THREE.MeshStandardMaterial;
    glowWhite: THREE.MeshStandardMaterial;
    streetlampGlow: THREE.MeshStandardMaterial;
    metal: THREE.MeshStandardMaterial;
    steelLight: THREE.MeshStandardMaterial;
    cone: THREE.MeshStandardMaterial;
    hydrant: THREE.MeshStandardMaterial;
    mailbox: THREE.MeshStandardMaterial;
    wood: THREE.MeshStandardMaterial;
    dumpster: THREE.MeshStandardMaterial;
    vertexProps: THREE.MeshStandardMaterial;
    glassShelter: THREE.MeshStandardMaterial;
  };
  stats: {
    buildingsPlaced: number;
    buildingsNudged: number;
    buildingsRemoved: number;
  };
  isHarborWater: (lat: number, lon: number) => boolean;
  isNearRoundabout: (lat: number, lon: number, extraMeters?: number) => boolean;
  isUnitClearOfRoads: (u: THREE.Vector3, marginMeters?: number) => boolean;
  isBasisFootprintClear: (
    posUnit: THREE.Vector3,
    fwdHint: THREE.Vector3,
    hx: number,
    hz: number,
    marginMeters?: number,
  ) => boolean;
  overlapsExistingCollider: (lat: number, lon: number, radius: number, extraGap?: number) => boolean;
  findClearPlacement: (
    lat: number,
    lon: number,
    heading: number,
    hx: number,
    hz: number,
    marginMeters?: number,
    maxNudgeMeters?: number,
    avoidColliders?: boolean,
  ) => { lat: number; lon: number; nudged: boolean } | null;
  trySpawnBuilding: (
    lat: number,
    lon: number,
    heading: number,
    w: number,
    h: number,
    d: number,
    style: BuildingStyle,
    maxNudgeMeters?: number,
  ) => { lat: number; lon: number } | null;
  addStaticBoxCollider: (
    lat: number,
    lon: number,
    heading: number,
    hx: number,
    hy: number,
    hz: number,
    landmarkKind?: BuildingCollider['landmarkKind'],
    heightOverride?: number,
    landmarkId?: number,
  ) => { collider: BuildingCollider; rapierCollider: RAPIER.Collider };
  placeOnGlobe: (
    obj: THREE.Object3D,
    lat: number,
    lon: number,
    heading?: number,
    alt?: number,
    cullStatic?: boolean,
  ) => void;
  placeScenicObj: (
    obj: THREE.Object3D,
    posUnit: THREE.Vector3,
    fwdHint: THREE.Vector3,
    alt?: number,
    cullStatic?: boolean,
  ) => void;
  sampleBeltwayFrame: (
    beltIdx: number,
    angleRad: number,
  ) => { p: THREE.Vector3; fwd: THREE.Vector3; right: THREE.Vector3 };
  offsetUnit: (
    p: THREE.Vector3,
    dirA: THREE.Vector3,
    distA: number,
    dirB?: THREE.Vector3,
    distB?: number,
  ) => THREE.Vector3;
  spawnPropIfRoadClear: (lat: number, lon: number, margin: number, fn: () => void) => void;
}

export function createDistrictContext(
  scene: THREE.Scene,
  world: RAPIER.World,
  rapier: typeof RAPIER,
  props: PropPhysicsPool,
  sharedVehicleKit?: SharedVehicleKit,
): DistrictContext {
  const buildingArchitect = new BuildingArchitect(scene, world, rapier);
  const vehicleKit = sharedVehicleKit ?? createSharedVehicleKit();
  const buildings: StaticBuildingCollider[] = [];
  const roundaboutCenters = getRoundaboutCenters();
  const beltwayNormals = getScenicBeltwayNormals();
  const rbClearDistSq = (ROUNDABOUT_OUTER_RADIUS + 2.2) * (ROUNDABOUT_OUTER_RADIUS + 2.2);

  const harborCenterUnit = (() => {
    const lat = -0.62;
    const lon = -1.04;
    const c = Math.cos(lat);
    return new THREE.Vector3(c * Math.cos(lon), Math.sin(lat), c * Math.sin(lon)).normalize();
  })();
  const HARBOR_LAND_COS = Math.cos(0.215);

  const isHarborWater = (lat: number, lon: number): boolean => {
    const c = Math.cos(lat);
    const ux = c * Math.cos(lon);
    const uy = Math.sin(lat);
    const uz = c * Math.sin(lon);
    return ux * harborCenterUnit.x + uy * harborCenterUnit.y + uz * harborCenterUnit.z > HARBOR_LAND_COS;
  };

  const isNearRoundabout = (lat: number, lon: number, extraMeters = 0): boolean => {
    const p = surfacePoint(lat, lon, 0);
    const r = ROUNDABOUT_OUTER_RADIUS + 2.2 + extraMeters;
    const limSq = r * r;
    for (const c of roundaboutCenters) {
      const dx = p.x - c.x * PLANET_RADIUS;
      const dy = p.y - c.y * PLANET_RADIUS;
      const dz = p.z - c.z * PLANET_RADIUS;
      if (dx * dx + dy * dy + dz * dz < Math.max(rbClearDistSq, limSq)) return true;
    }
    return false;
  };

  const isUnitClearOfRoads = (u: THREE.Vector3, marginMeters = 1.2): boolean => {
    const s = sampleRoadAtUnit(u.x, u.y, u.z);
    if (s.onRoad || s.isShoulder || s.isRoundabout) return false;
    const { lat, lon } = unitToLatLon(u);
    return !isNearRoad(lat, lon, marginMeters);
  };

  const isBasisFootprintClear = (
    posUnit: THREE.Vector3,
    fwdHint: THREE.Vector3,
    hx: number,
    hz: number,
    marginMeters = 2.2,
  ): boolean => {
    const pos = posUnit.clone().normalize().multiplyScalar(PLANET_RADIUS);
    const basis = surfaceBasis(pos, fwdHint);
    const offsets: Array<[number, number]> = [
      [0, 0],
      [-1, -1], [1, -1], [-1, 1], [1, 1],
      [-1, 0], [1, 0], [0, -1], [0, 1],
      [-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5],
    ];
    const tmp = new THREE.Vector3();
    for (const [fx, fz] of offsets) {
      tmp
        .copy(pos)
        .addScaledVector(basis.right, fx * hx)
        .addScaledVector(basis.forward, -fz * hz)
        .normalize();
      const s = sampleRoadAtUnit(tmp.x, tmp.y, tmp.z);
      if (s.onRoad || s.isShoulder || s.isRoundabout) return false;
      const { lat, lon } = unitToLatLon(tmp);
      if (isNearRoad(lat, lon, marginMeters)) return false;
    }
    return true;
  };

  const overlapsExistingCollider = (
    lat: number,
    lon: number,
    radius: number,
    extraGap = 1.6,
  ): boolean => {
    const cand = surfacePoint(lat, lon, 0);
    for (const b of buildingArchitect.colliders) {
      const minD = b.radius + radius + extraGap;
      if (cand.distanceToSquared(b.pos) < minD * minD) return true;
    }
    for (const b of buildings) {
      const minD = b.radius + radius + extraGap;
      if (cand.distanceToSquared(b.pos) < minD * minD) return true;
    }
    return false;
  };

  const findClearPlacement = (
    lat: number,
    lon: number,
    heading: number,
    hx: number,
    hz: number,
    marginMeters = 2.2,
    maxNudgeMeters = 36,
    avoidColliders = true,
  ): { lat: number; lon: number; nudged: boolean } | null => {
    const radius = Math.hypot(hx, hz);
    const fits = (cLat: number, cLon: number) =>
      !isHarborWater(cLat, cLon) &&
      isOrientedFootprintClearOfRoads(cLat, cLon, heading, hx, hz, marginMeters) &&
      (!avoidColliders || !overlapsExistingCollider(cLat, cLon, radius));

    if (fits(lat, lon)) return { lat, lon, nudged: false };
    if (maxNudgeMeters <= 0) return null;

    const basePos = surfacePoint(lat, lon, 0);
    const basis = surfaceBasis(basePos, new THREE.Vector3(0, 1, 0));
    const latSign = lat >= 0 ? 1 : -1;
    // Deterministic radial search favoring gentle local shifts (latitudinally away from equator first)
    for (let r = 4; r <= maxNudgeMeters; r += 4) {
      for (let k = 0; k < 16; k++) {
        const ang = (k / 16) * Math.PI * 2;
        const dx = Math.sin(ang) * r;
        const dy = Math.cos(ang) * r * latSign;
        const candUnit = basePos
          .clone()
          .addScaledVector(basis.right, dx)
          .addScaledVector(basis.forward, dy)
          .normalize();
        const { lat: cLat, lon: cLon } = unitToLatLon(candUnit);
        if (Math.abs(cLat) > 1.38) continue;
        if (fits(cLat, cLon)) return { lat: cLat, lon: cLon, nudged: true };
      }
    }
    return null;
  };

  const stats = {
    buildingsPlaced: 0,
    buildingsNudged: 0,
    buildingsRemoved: 0,
  };

  const trySpawnBuilding = (
    lat: number,
    lon: number,
    heading: number,
    w: number,
    h: number,
    d: number,
    style: BuildingStyle,
    maxNudgeMeters = 36,
  ): { lat: number; lon: number } | null => {
    const slot = findClearPlacement(lat, lon, heading, w / 2, d / 2, 2.2, maxNudgeMeters, true);
    if (!slot) {
      stats.buildingsRemoved++;
      return null;
    }
    buildingArchitect.spawnDetailedBuilding(slot.lat, slot.lon, heading, w, h, d, style);
    stats.buildingsPlaced++;
    if (slot.nudged) stats.buildingsNudged++;
    return { lat: slot.lat, lon: slot.lon };
  };

  const addStaticBoxCollider = (
    lat: number,
    lon: number,
    heading: number,
    hx: number,
    hy: number,
    hz: number,
    landmarkKind?: BuildingCollider['landmarkKind'],
    heightOverride?: number,
    landmarkId?: number,
  ): { collider: BuildingCollider; rapierCollider: RAPIER.Collider } => {
    const pos = surfacePoint(lat, lon, hy);
    const mat4 = surfaceTransformMatrix(lat, lon, heading, hy);
    const q = new THREE.Quaternion().setFromRotationMatrix(mat4);
    const rb = world.createRigidBody(
      rapier.RigidBodyDesc.fixed()
        .setTranslation(pos.x, pos.y, pos.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
    );
    const rapierCollider = world.createCollider(
      rapier.ColliderDesc.cuboid(hx, hy, hz).setRestitution(0.25),
      rb,
    );
    const right = new THREE.Vector3().setFromMatrixColumn(mat4, 0).normalize();
    const forward = new THREE.Vector3().setFromMatrixColumn(mat4, 2).negate().normalize();
    const collider: BuildingCollider = {
      pos,
      right,
      forward,
      hx,
      hz,
      radius: Math.hypot(hx, hz),
      height: heightOverride ?? hy * 2,
      landmarkKind,
      landmarkId,
      demolished: false,
    };
    buildings.push(collider);
    return { collider, rapierCollider };
  };

  const scenicGroups: Array<{ obj: THREE.Object3D; pos: THREE.Vector3 }> = [];

  const placeOnGlobe = (
    obj: THREE.Object3D,
    lat: number,
    lon: number,
    heading = 0,
    alt = 0,
    cullStatic = false,
  ) => {
    const m = surfaceTransformMatrix(lat, lon, heading, alt);
    obj.position.setFromMatrixPosition(m);
    obj.quaternion.setFromRotationMatrix(m);
    scene.add(obj);
    if (cullStatic) {
      scenicGroups.push({ obj, pos: obj.position.clone() });
    }
  };

  const placeScenicObj = (
    obj: THREE.Object3D,
    posUnit: THREE.Vector3,
    fwdHint: THREE.Vector3,
    alt = 0,
    cullStatic = false,
  ) => {
    const pos = posUnit.clone().normalize().multiplyScalar(PLANET_RADIUS + alt);
    const basis = surfaceBasis(pos, fwdHint);
    obj.position.copy(pos);
    obj.quaternion.copy(basis.quaternion);
    scene.add(obj);
    if (cullStatic) {
      scenicGroups.push({ obj, pos: pos.clone() });
    }
  };

  const sampleBeltwayFrame = (beltIdx: number, angleRad: number) => {
    const p = getScenicBeltwayPoint(beltIdx, angleRad);
    const pNext = getScenicBeltwayPoint(beltIdx, angleRad + 0.025);
    const fwd = pNext.clone().sub(p);
    fwd.addScaledVector(p, -fwd.dot(p));
    if (fwd.lengthSq() < 1e-8) fwd.crossVectors(beltwayNormals[beltIdx], p);
    fwd.normalize();
    const right = new THREE.Vector3().crossVectors(fwd, p).normalize();
    return { p, fwd, right };
  };

  const offsetUnit = (
    p: THREE.Vector3,
    dirA: THREE.Vector3,
    distA: number,
    dirB?: THREE.Vector3,
    distB = 0,
  ) => {
    const v = p.clone().multiplyScalar(PLANET_RADIUS).addScaledVector(dirA, distA);
    if (dirB && distB !== 0) v.addScaledVector(dirB, distB);
    return v.normalize();
  };

  const spawnPropIfRoadClear = (lat: number, lon: number, margin: number, fn: () => void) => {
    if (isHarborWater(lat, lon) || isNearRoad(lat, lon, margin) || isNearRoundabout(lat, lon, Math.max(0, margin - 1.0))) {
      return;
    }
    fn();
  };

  return {
    scene,
    world,
    rapier,
    props,
    buildingArchitect,
    vehicleKit,
    buildings,
    scenicGroups,
    flashingBeacons: [],
    repairBays: [],
    ramps: [],
    streetlampPositions: [],
    roundaboutCenters,
    beltwayNormals,
    instancedSlots: {
      streetlight: [],
      hydrant: [],
      mailbox: [],
      dumpster: [],
    },
    instancedBindings: [],
    reflectHiddenMeshes: [],
    gasPumpSlots: [],
    stationCanopyPumps: [],
    barnSlots: [],
    siloRigs: [],
    billboardRigs: [],
    containerStackRigs: [],
    canopyRig: null,
    canopyAnchorGroup: null,
    canopyFallback: null,
    canopyPos: new THREE.Vector3(),
    canopyRight: new THREE.Vector3(),
    canopyForward: new THREE.Vector3(),
    waterTowerRig: null,
    bridgeGantryRig: null,
    lighthouseRig: null,
    lighthouseBeaconMat: null,
    zeroScaleMat: new THREE.Matrix4().makeScale(0, 0, 0),
    tmpInstMat: new THREE.Matrix4(),
    mats: {
      concrete: new THREE.MeshStandardMaterial({
        color: 0xa7aeb8,
        roughness: 0.78,
        metalness: 0.08,
      }),
      gasRed: new THREE.MeshStandardMaterial({
        color: 0xd92525,
        roughness: 0.30,
        metalness: 0.28,
        emissive: 0x520808,
        emissiveIntensity: 0.45,
      }),
      bridgeRed: new THREE.MeshStandardMaterial({ color: 0xa93226, roughness: 0.42, metalness: 0.58 }),
      glowWhite: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xfff5dd,
        emissiveIntensity: 2.5,
        roughness: 0.2,
      }),
      streetlampGlow: new THREE.MeshStandardMaterial({
        color: 0xffd186,
        emissive: 0xff9b28,
        emissiveIntensity: 3.1,
        roughness: 0.24,
        metalness: 0.0,
      }),
      metal: new THREE.MeshStandardMaterial({ color: 0x626a75, roughness: 0.40, metalness: 0.75 }),
      steelLight: new THREE.MeshStandardMaterial({ color: 0x9aa4b0, roughness: 0.35, metalness: 0.82 }),
      cone: new THREE.MeshStandardMaterial({ color: 0xff5a12, roughness: 0.45, metalness: 0.05 }),
      hydrant: new THREE.MeshStandardMaterial({ color: 0xdd1e1e, roughness: 0.35, metalness: 0.3 }),
      mailbox: new THREE.MeshStandardMaterial({ color: 0x245299, roughness: 0.4, metalness: 0.4 }),
      wood: new THREE.MeshStandardMaterial({ color: 0x7c5332, roughness: 0.88, metalness: 0.02 }),
      dumpster: new THREE.MeshStandardMaterial({ color: 0x266341, roughness: 0.55, metalness: 0.35 }),
      vertexProps: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.72,
        metalness: 0.16,
      }),
      glassShelter: new THREE.MeshStandardMaterial({
        color: 0x8fb8d6,
        roughness: 0.14,
        metalness: 0.25,
        transparent: true,
        opacity: 0.42,
      }),
    },
    stats,
    isHarborWater,
    isNearRoundabout,
    isUnitClearOfRoads,
    isBasisFootprintClear,
    overlapsExistingCollider,
    findClearPlacement,
    trySpawnBuilding,
    addStaticBoxCollider,
    placeOnGlobe,
    placeScenicObj,
    sampleBeltwayFrame,
    offsetUnit,
    spawnPropIfRoadClear,
  };
}
