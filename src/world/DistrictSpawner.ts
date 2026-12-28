import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { versionedAssetUrl } from '../core/BuildVersion';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type RAPIER from '@dimforge/rapier3d-compat';
import { PLANET_RADIUS, surfaceBasis, surfacePoint, surfaceTransformMatrix } from './PlanetMath';
import {
  ROUNDABOUT_OUTER_RADIUS,
  getRoundaboutCenters,
  getScenicBeltwayNormals,
  getScenicBeltwayPoint,
  isNearRoad,
  isOrientedFootprintClearOfRoads,
  sampleRoadAtUnit,
} from './RoadNetwork';
import { PropPhysicsPool } from './PropPhysicsPool';
import {
  BuildingArchitect,
  type BuildingCollider,
  type BuildingStyle,
} from './BuildingArchitect';
import { TreeForest } from './TreeForest';
import {
  buildMergedParkedCarGroup,
  createSharedVehicleKit,
  type SharedVehicleKit,
} from '../entities/CivilianTraffic';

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

function makeSignTexture(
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

function unitToLatLon(u: THREE.Vector3): { lat: number; lon: number } {
  return {
    lat: Math.asin(THREE.MathUtils.clamp(u.y, -1, 1)),
    lon: Math.atan2(u.z, u.x),
  };
}

function buildFluffyCloudGeometry(): THREE.BufferGeometry {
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

function mergePaintedBoxes(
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

/**
 * Populates Small Earth (R=110m) with a full, lived-in world:
 * detailed destructible BuildingArchitect facades, 3-species TreeForest, 24HR Roadside Diner,
 * Water Tower, Red Suspension Bridge, Highway Billboards, Bus Stops, Flashing Construction Zones,
 * scenic non-grid farm/barn clusters, motel stops, roundabout monuments, orbiting low-poly clouds,
 * upgraded detailed parked cars, and ~260 destructible props.
 */
export function populateSmallEarth(
  scene: THREE.Scene,
  world: RAPIER.World,
  rapier: typeof RAPIER,
  props: PropPhysicsPool,
  sharedVehicleKit?: SharedVehicleKit,
): WorldUpdateHandle {
  const buildingArchitect = new BuildingArchitect(scene, world, rapier);
  const vehicleKit = sharedVehicleKit ?? createSharedVehicleKit();
  const buildings: StaticBuildingCollider[] = [];
  const scenicGroups: Array<{ obj: THREE.Object3D; pos: THREE.Vector3 }> = [];
  const flashingBeacons: THREE.MeshStandardMaterial[] = [];
  const repairBays: RepairBay[] = [];
  const ramps: StuntRamp[] = [];
  const streetlampPositions: THREE.Vector3[] = [];
  const roundaboutCenters = getRoundaboutCenters();
  const beltwayNormals = getScenicBeltwayNormals();
  const rbClearDistSq = (ROUNDABOUT_OUTER_RADIUS + 2.2) * (ROUNDABOUT_OUTER_RADIUS + 2.2);

  // Blender world_props.glb integration slots (procedural fallbacks stay mounted until loaded)
  interface PropSlot {
    proxy: THREE.Object3D;
    fallback: THREE.Object3D;
  }
  interface InstancedPropBinding {
    mesh: THREE.InstancedMesh;
    proxies: THREE.Object3D[];
    subLocalMatrix: THREE.Matrix4;
    prevVis: Uint8Array;
    prevPos: Float32Array;
  }
  const instancedSlots: Record<'streetlight' | 'hydrant' | 'mailbox' | 'dumpster', PropSlot[]> = {
    streetlight: [],
    hydrant: [],
    mailbox: [],
    dumpster: [],
  };
  const instancedBindings: InstancedPropBinding[] = [];
  const reflectHiddenMeshes: THREE.Object3D[] = [];
  const gasPumpSlots: PropSlot[] = [];
  const stationCanopyPumps: THREE.Vector3[] = [];
  const barnSlots: Array<{
    group: THREE.Group;
    fallback: THREE.Object3D;
    siloPivot: THREE.Group;
    siloFallback: THREE.Object3D;
  }> = [];
  let canopyRig: CanopyRig | null = null;
  let canopyAnchorGroup: THREE.Group | null = null;
  let canopyFallback: THREE.Object3D | null = null;
  let waterTowerRig: WaterTowerRig | null = null;
  let bridgeGantryRig: BridgeGantryRig | null = null;
  let lighthouseRig: LighthouseRig | null = null;
  const siloRigs: SiloRig[] = [];
  const billboardRigs: BillboardRig[] = [];
  const containerStackRigs: ContainerStackRig[] = [];
  let lighthouseBeaconMat: THREE.MeshStandardMaterial | null = null;
  const zeroScaleMat = new THREE.Matrix4().makeScale(0, 0, 0);
  const tmpInstMat = new THREE.Matrix4();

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

  const overlapsExistingCollider = (lat: number, lon: number, radius: number, extraGap = 1.6): boolean => {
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

  let buildingsPlaced = 0;
  let buildingsNudged = 0;
  let buildingsRemoved = 0;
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
      buildingsRemoved++;
      return null;
    }
    buildingArchitect.spawnDetailedBuilding(slot.lat, slot.lon, heading, w, h, d, style);
    buildingsPlaced++;
    if (slot.nudged) buildingsNudged++;
    return { lat: slot.lat, lon: slot.lon };
  };

  // Shared non-building world materials (building facades & tree species live in BuildingArchitect/TreeForest)
  const matConcrete = new THREE.MeshStandardMaterial({
    color: 0xa7aeb8,
    roughness: 0.78,
    metalness: 0.08,
  });
  const matGasRed = new THREE.MeshStandardMaterial({
    color: 0xd92525,
    roughness: 0.30,
    metalness: 0.28,
    emissive: 0x520808,
    emissiveIntensity: 0.45,
  });
  const matBridgeRed = new THREE.MeshStandardMaterial({ color: 0xa93226, roughness: 0.42, metalness: 0.58 });
  const matGlowWhite = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfff5dd,
    emissiveIntensity: 2.5,
    roughness: 0.2,
  });
  const matStreetlampGlow = new THREE.MeshStandardMaterial({
    color: 0xffd186,
    emissive: 0xff9b28,
    emissiveIntensity: 3.1,
    roughness: 0.24,
    metalness: 0.0,
  });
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
  const matMetal = new THREE.MeshStandardMaterial({ color: 0x626a75, roughness: 0.40, metalness: 0.75 });
  const matSteelLight = new THREE.MeshStandardMaterial({ color: 0x9aa4b0, roughness: 0.35, metalness: 0.82 });
  const matCone = new THREE.MeshStandardMaterial({ color: 0xff5a12, roughness: 0.45, metalness: 0.05 });
  const matHydrant = new THREE.MeshStandardMaterial({ color: 0xdd1e1e, roughness: 0.35, metalness: 0.3 });
  const matMailbox = new THREE.MeshStandardMaterial({ color: 0x245299, roughness: 0.4, metalness: 0.4 });
  const matWood = new THREE.MeshStandardMaterial({ color: 0x7c5332, roughness: 0.88, metalness: 0.02 });
  const matDumpster = new THREE.MeshStandardMaterial({ color: 0x266341, roughness: 0.55, metalness: 0.35 });
  const matVertexProps = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.16,
  });
  const matGlassShelter = new THREE.MeshStandardMaterial({ color: 0x8fb8d6, roughness: 0.14, metalness: 0.25, transparent: true, opacity: 0.42 });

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

  // --- Shared Prop Geometries ---
  const coneGeo = new THREE.ConeGeometry(0.42, 1.05, 8);
  coneGeo.translate(0, 0.52, 0);
  const hydrantGeo = new THREE.CylinderGeometry(0.32, 0.38, 1.15, 10);
  hydrantGeo.translate(0, 0.58, 0);
  const mailboxGeo = new THREE.BoxGeometry(0.65, 1.35, 0.65);
  mailboxGeo.translate(0, 0.68, 0);
  const benchGeo = new THREE.BoxGeometry(2.1, 0.85, 0.8);
  benchGeo.translate(0, 0.42, 0);
  const dumpsterGeo = new THREE.BoxGeometry(2.2, 1.45, 1.5);
  dumpsterGeo.translate(0, 0.72, 0);

  const spawnCone = (lat: number, lon: number) => {
    const m = new THREE.Mesh(coneGeo, matCone);
    placeOnGlobe(m, lat, lon, Math.random() * Math.PI);
    props.register('cone', 300, 'TRAFFIC CONE', 0.65, m);
  };

  const spawnMailbox = (lat: number, lon: number, heading = 0) => {
    const proxy = new THREE.Group();
    const fallback = new THREE.Mesh(mailboxGeo, matMailbox);
    proxy.add(fallback);
    placeOnGlobe(proxy, lat, lon, heading);
    instancedSlots.mailbox.push({ proxy, fallback });
    props.register('mailbox', 600, 'MAILBOX SMASHED', 0.75, proxy);
  };

  const spawnHydrant = (lat: number, lon: number) => {
    const proxy = new THREE.Group();
    const fallback = new THREE.Mesh(hydrantGeo, matHydrant);
    proxy.add(fallback);
    placeOnGlobe(proxy, lat, lon);
    instancedSlots.hydrant.push({ proxy, fallback });
    props.register('hydrant', 2200, 'FIRE HYDRANT GEYSER!', 0.75, proxy);
  };

  const spawnBench = (lat: number, lon: number, heading = 0) => {
    const m = new THREE.Mesh(benchGeo, matWood);
    placeOnGlobe(m, lat, lon, heading);
    props.register('bench', 1500, 'PARK BENCH', 1.1, m);
  };

  const spawnDumpster = (lat: number, lon: number, heading = 0) => {
    const proxy = new THREE.Group();
    const fallback = new THREE.Mesh(dumpsterGeo, matDumpster);
    proxy.add(fallback);
    placeOnGlobe(proxy, lat, lon, heading);
    instancedSlots.dumpster.push({ proxy, fallback });
    props.register('dumpster', 2800, 'DUMPSTER LAUNCHED!', 1.35, proxy);
  };

  const stFrameGeo = mergePaintedBoxes([
    { geo: new THREE.CylinderGeometry(0.14, 0.18, 6.2, 8).translate(0, 3.1, 0), color: 0x626a75 },
    { geo: new THREE.BoxGeometry(0.18, 0.18, 2.0).translate(0, 6.1, -0.9), color: 0x626a75 },
  ]);
  const stLampGeo = new THREE.BoxGeometry(0.45, 0.16, 0.75);
  const spawnStreetlight = (lat: number, lon: number, heading = 0) => {
    const proxy = new THREE.Group();
    const fallback = new THREE.Group();
    const frame = new THREE.Mesh(stFrameGeo, matVertexProps);
    const lamp = new THREE.Mesh(stLampGeo, matStreetlampGlow);
    lamp.position.set(0, 6.0, -1.7);
    fallback.add(frame, lamp);
    proxy.add(fallback);
    placeOnGlobe(proxy, lat, lon, heading);
    streetlampPositions.push(proxy.position.clone());
    instancedSlots.streetlight.push({ proxy, fallback });
    props.register('streetlight', 3200, 'STREETLIGHT DOWN!', 0.9, proxy);
  };

  const stallMergedGeo = mergePaintedBoxes([
    { geo: new THREE.BoxGeometry(2.6, 1.0, 1.3).translate(0, 0.5, 0), color: 0x7c5332 },
    { geo: new THREE.BoxGeometry(2.8, 0.18, 1.6).translate(0, 2.4, 0), color: 0xd92525 },
    { geo: new THREE.CylinderGeometry(0.06, 0.06, 2.4, 6).translate(-1.2, 1.2, 0), color: 0x626a75 },
    { geo: new THREE.CylinderGeometry(0.06, 0.06, 2.4, 6).translate(1.2, 1.2, 0), color: 0x626a75 },
  ]);
  const spawnMarketStall = (lat: number, lon: number, heading = 0) => {
    const m = new THREE.Mesh(stallMergedGeo, matVertexProps);
    placeOnGlobe(m, lat, lon, heading);
    props.register('stall', 4000, 'FARMERS MARKET STALL!', 1.5, m);
  };

  const pumpBodyGeo = new THREE.BoxGeometry(1.15, 2.25, 0.85);
  const pumpScreenGeo = new THREE.BoxGeometry(0.85, 0.55, 0.9);
  const spawnGasPump = (lat: number, lon: number, heading = 0, partOfCanopy = false) => {
    const proxy = new THREE.Group();
    const fallback = new THREE.Group();
    const body = new THREE.Mesh(pumpBodyGeo, matGasRed);
    body.position.y = 1.12;
    const screen = new THREE.Mesh(pumpScreenGeo, matGlowWhite);
    screen.position.y = 1.55;
    fallback.add(body, screen);
    proxy.add(fallback);
    placeOnGlobe(proxy, lat, lon, heading);
    gasPumpSlots.push({ proxy, fallback });
    if (partOfCanopy) {
      stationCanopyPumps.push(proxy.position.clone());
    }
    props.register('gaspump', 25000, 'GAS PUMP OBLITERATED!', 1.3, proxy);
  };

  const spawnParkedCar = (lat: number, lon: number, heading: number, colorIdx: number) => {
    const group = buildMergedParkedCarGroup(vehicleKit, colorIdx, colorIdx + 1);
    placeOnGlobe(group, lat, lon, heading);
    props.register('dumpster', 4500, 'PARKED CAR TOSSED!', 1.85, group);
  };

  const busFrameGeo = mergePaintedBoxes([
    { geo: new THREE.BoxGeometry(3.8, 0.18, 1.8).translate(0, 2.65, 0), color: 0x626a75 },
    { geo: new THREE.BoxGeometry(2.6, 0.45, 0.6).translate(0, 0.45, -0.2), color: 0x7c5332 },
    { geo: new THREE.CylinderGeometry(0.08, 0.08, 2.65, 6).translate(-1.7, 1.32, -0.8), color: 0x626a75 },
    { geo: new THREE.CylinderGeometry(0.08, 0.08, 2.65, 6).translate(1.7, 1.32, -0.8), color: 0x626a75 },
  ]);
  const busBackGeo = new THREE.BoxGeometry(3.6, 2.4, 0.12);
  const spawnBusStop = (lat: number, lon: number, heading: number) => {
    const g = new THREE.Group();
    const frame = new THREE.Mesh(busFrameGeo, matVertexProps);
    const back = new THREE.Mesh(busBackGeo, matGlassShelter);
    back.position.set(0, 1.35, -0.8);
    g.add(frame, back);
    placeOnGlobe(g, lat, lon, heading);
    props.register('stall', 3800, 'BUS SHELTER SMASHED!', 1.65, g);
  };

  const billboardLegsGeo = mergeGeometries([
    new THREE.CylinderGeometry(0.20, 0.26, 6.8, 8).translate(-3.1, 3.4, 0).toNonIndexed(),
    new THREE.CylinderGeometry(0.20, 0.26, 6.8, 8).translate(3.1, 3.4, 0).toNonIndexed(),
  ], false)!;
  const spawnBillboard = (lat: number, lon: number, heading: number, bg: string, border: string, l1: string, l2: string) => {
    if (isHarborWater(lat, lon) || !isOrientedFootprintClearOfRoads(lat, lon, heading, 3.6, 0.7, 1.5)) {
      return;
    }
    const g = new THREE.Group();
    const pivot = new THREE.Group();
    const legs = new THREE.Mesh(billboardLegsGeo, matMetal);
    const tex = makeSignTexture(bg, border, l1, l2, '#f8fafc');
    const boardMat = new THREE.MeshStandardMaterial({
      map: tex,
      emissive: 0xffffff,
      emissiveMap: tex,
      emissiveIntensity: 0.14,
      roughness: 0.72,
    });
    const board = new THREE.Mesh(new THREE.BoxGeometry(10.0, 3.7, 0.45), [
      matMetal,
      matMetal,
      matMetal,
      matMetal,
      boardMat,
      boardMat,
    ]);
    board.position.y = 8.4;
    pivot.add(legs, board);
    g.add(pivot);
    placeOnGlobe(g, lat, lon, heading, 0, true);
    const bbId = billboardRigs.length;
    const { collider, rapierCollider } = addStaticBoxCollider(
      lat,
      lon,
      heading,
      3.3,
      5.1,
      0.55,
      'billboard',
      10.2,
      bbId,
    );
    const bbMat4 = surfaceTransformMatrix(lat, lon, heading, 0);
    const bbRight = new THREE.Vector3().setFromMatrixColumn(bbMat4, 0).normalize();
    const bbFwd = new THREE.Vector3().setFromMatrixColumn(bbMat4, 2).negate().normalize();
    billboardRigs.push({
      id: bbId,
      root: g,
      pivot,
      pos: surfacePoint(lat, lon, 0),
      right: bbRight,
      forward: bbFwd,
      fallDir: bbFwd.clone(),
      fallSign: 1,
      collider,
      rapierCollider,
      rampCooldown: 0,
    });
  };

  // =========================================================================
  // DISTRICT 1: GAS STATION CORNER + 24HR ROADSIDE DINER (lon ~ 0.62)
  // =========================================================================
  const gasLon = 0.62;
  const canopyPos = surfacePoint(0.14, gasLon, 0);
  const canopyMat4 = surfaceTransformMatrix(0.14, gasLon, 0, 0);
  const canopyRight = new THREE.Vector3().setFromMatrixColumn(canopyMat4, 0).normalize();
  const canopyForward = new THREE.Vector3().setFromMatrixColumn(canopyMat4, 2).negate().normalize();
  {
    const g = new THREE.Group();
    const fallback = new THREE.Group();
    const fbRestRoofY = 6.2;
    const fbRoofPivot = new THREE.Group();
    fbRoofPivot.position.set(0, fbRestRoofY, 0);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(15.4, 1.45, 9.8), matGasRed);
    roof.castShadow = true;
    const underglow = new THREE.Mesh(new THREE.BoxGeometry(14.4, 0.15, 8.8), matGlowWhite);
    underglow.position.y = -0.75;
    fbRoofPivot.add(roof, underglow);
    fallback.add(fbRoofPivot);
    for (const px of [-5.8, 5.8]) {
      for (const pz of [-3.2, 3.2]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 5.6, 10), matConcrete);
        col.position.set(px, 2.8, pz);
        col.castShadow = true;
        fallback.add(col);
      }
    }
    g.add(fallback);
    placeOnGlobe(g, 0.14, gasLon, 0, 0, true);
    canopyAnchorGroup = g;
    canopyFallback = fallback;
    canopyRig = {
      root: fallback,
      roofPivot: fbRoofPivot,
      restRoofY: fbRestRoofY,
      pumpPositions: stationCanopyPumps,
      pos: canopyPos,
      right: canopyRight,
      forward: canopyForward,
      rampCooldown: 0,
    };

    // Tall gas price sign totem
    const signTex = makeSignTexture('#7f1d1d', '#facc15', 'OPE! & GO', 'GAS $2.99 · SORRY!', '#ffffff');
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      emissive: 0xffffff,
      emissiveMap: signTex,
      emissiveIntensity: 0.16,
      roughness: 0.68,
    });
    const sign = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.35, 11.5, 10), matMetal);
    pole.position.y = 5.75;
    const board = new THREE.Mesh(new THREE.BoxGeometry(6.2, 2.8, 0.6), signMat);
    board.position.y = 10.6;
    sign.add(pole, board);
    placeOnGlobe(sign, 0.11, gasLon - 0.10, 0.25, 0, false);
    props.register('sign', 2400, 'GAS SIGN TOPPLED!', 1.5, sign);

    const spawnSafeProp = (lat: number, lon: number, margin: number, fn: () => void) => {
      if (isHarborWater(lat, lon) || isNearRoad(lat, lon, margin) || isNearRoundabout(lat, lon, Math.max(0, margin - 1.0))) {
        return;
      }
      fn();
    };

    // Exactly 4 destructible pumps centered under the 16m x 10m OPE! & GO canopy (triggers CanopyCollapse!)
    for (const lonOff of [-0.038, -0.013, 0.013, 0.038]) {
      spawnGasPump(0.14, gasLon + lonOff, 0, true);
    }
    trySpawnBuilding(0.25, gasLon, 0, 14, 5.5, 8, 'commercial');

    // Iconic 24HR Roadside Diner across from Gas Station!
    const dinerSlot = trySpawnBuilding(-0.20, gasLon - 0.04, 0, 13.5, 5.2, 7.2, 'slate');
    if (dinerSlot) {
      const dinerSignTex = makeSignTexture('#111827', '#ef4444', 'MEAT & APOLOGIZE', '24HR PIE & HOT REGRET', '#fef08a');
      const dinerSignMat = new THREE.MeshStandardMaterial({
        map: dinerSignTex,
        emissive: 0xffffff,
        emissiveMap: dinerSignTex,
        emissiveIntensity: 0.22,
        roughness: 0.62,
      });
      const dSign = new THREE.Mesh(new THREE.BoxGeometry(8.2, 2.6, 0.5), dinerSignMat);
      placeOnGlobe(dSign, dinerSlot.lat, dinerSlot.lon, 0, 6.8, true);
      // Patio umbrellas outside diner
      for (let p = -1; p <= 1; p++) {
        const sLat = dinerSlot.lat + 0.075;
        const sLon = dinerSlot.lon + p * 0.045;
        spawnSafeProp(sLat, sLon, 1.0, () => spawnMarketStall(sLat, sLon, 0));
      }
    }

    // Second Gas Station on opposite side of globe
    for (let i = -1; i <= 1; i++) {
      const pLat = -0.14;
      const pLon = -1.8 + i * 0.032;
      spawnSafeProp(pLat, pLon, 1.0, () => spawnGasPump(pLat, pLon, 0));
    }
    trySpawnBuilding(-0.26, -1.8, 0, 12, 5.2, 7.5, 'brick');
  }

  // Highway Billboards around the equatorial loop
  spawnBillboard(0.135, 0.26, Math.PI, '#1e3a5f', '#39ff14', "HONK IF YOU'RE SORRRY", 'THIS RIG DEFINITELY IS');
  spawnBillboard(-0.14, 1.15, 0, '#7f1d1d', '#facc15', 'TIRE BARN & REMORSE', 'FREE SPARK CHECK AHEAD');
  spawnBillboard(0.14, -1.15, Math.PI, '#14532d', '#fbbf24', 'WHOOPSIE DAISY FLORIST', 'FOR SMASHED MAILBOXES');
  spawnBillboard(-0.14, 2.45, 0, '#312e81', '#93c5fd', 'MY OTHER SEMI IS POLITE', 'COUNTY LINE · WATCH SHINS');
  spawnBillboard(0.14, -2.25, Math.PI, '#581c87', '#f9a8d4', 'BUMPER-TO-MOLAR DENTAL', 'CROWNED IN 5 MINUTES');

  // =========================================================================
  // DISTRICT 2: DOWNTOWN MAIN STREET + WATER TOWER (lon ~ 1.45..2.75)
  // =========================================================================
  const dtStyles: BuildingStyle[] = ['brick', 'commercial', 'slate', 'brick'];
  const spawnPropIfRoadClear = (lat: number, lon: number, margin: number, fn: () => void) => {
    if (isHarborWater(lat, lon) || isNearRoad(lat, lon, margin) || isNearRoundabout(lat, lon, Math.max(0, margin - 1.0))) {
      return;
    }
    fn();
  };
  for (let i = 0; i < 12; i++) {
    const lon = 1.45 + i * 0.115;
    const side = i % 2 === 0 ? 1 : -1;
    const lat = side * (0.165 + (i % 3) * 0.02);
    const w = 7.5 + (i % 3) * 2.5;
    const h = 9.0 + (i % 4) * 4.5;
    const d = 7.0 + (i % 2) * 2.0;
    trySpawnBuilding(lat, lon, 0, w, h, d, dtStyles[i % dtStyles.length], 40);
    spawnPropIfRoadClear(side * 0.105, lon - 0.025, 1.0, () => spawnHydrant(side * 0.105, lon - 0.025));
    spawnPropIfRoadClear(side * 0.102, lon + 0.025, 1.0, () => spawnStreetlight(side * 0.102, lon + 0.025, side > 0 ? 0 : Math.PI));
    spawnPropIfRoadClear(side * 0.112, lon, 1.0, () => spawnBench(side * 0.112, lon, 0));
    if (i % 2 === 0) spawnPropIfRoadClear(-side * 0.108, lon + 0.01, 1.0, () => spawnMarketStall(-side * 0.108, lon + 0.01, 0));
    if (i % 3 === 0) spawnPropIfRoadClear(side * 0.118, lon - 0.045, 1.2, () => spawnDumpster(side * 0.118, lon - 0.045, 0.3));
    if (i % 4 === 1) spawnPropIfRoadClear(-side * 0.106, lon - 0.03, 1.2, () => spawnBusStop(-side * 0.106, lon - 0.03, side > 0 ? 0 : Math.PI));
  }

  // Downtown Storefront Marquee Signs on Main Street commercial facades
  const storefrontMarquees: Array<[number, number, string, string, string, string]> = [
    [1, 1.45, '#7c2d12', '#fde68a', 'SORRY NOT SORRY BAKERY', 'CRUSHED CROISSANTS DAILY'],
    [-1, 1.68, '#1e3a8a', '#bae6fd', 'BUMPER 2 BUMPER BOOKS', 'NOW WITH DRIVE-THRU'],
    [1, 2.14, '#064e3b', '#6ee7b7', 'EXCUSE ME ESPRESSO', 'PARDON OUR STEAM'],
    [-1, 2.48, '#4a044e', '#f5d0fe', 'THE POLITE PAWN SHOP', 'WE BUY LOOSE HUBCAPS'],
  ];
  for (const [side, lon, bg, border, l1, l2] of storefrontMarquees) {
    const mLat = side * 0.132;
    const mHead = side > 0 ? Math.PI : 0;
    if (isNearRoad(mLat, lon, 1.2) || isHarborWater(mLat, lon)) continue;
    const mTex = makeSignTexture(bg, border, l1, l2, '#f8fafc');
    const mMat = new THREE.MeshStandardMaterial({
      map: mTex,
      emissive: 0xffffff,
      emissiveMap: mTex,
      emissiveIntensity: 0.14,
      roughness: 0.68,
    });
    const marquee = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.85, 0.35), mMat);
    placeOnGlobe(marquee, mLat, lon, mHead, 5.2, true);
  }

  // Downtown stepped back-row skyline blocks (+6 buildings -> 18 Downtown total)
  const dtBackRow: Array<[number, number, number, number, number, BuildingStyle]> = [
    [0.33, 1.52, 11.5, 16.5, 8.2, 'brick'],
    [-0.33, 1.66, 12.2, 19.0, 8.8, 'commercial'],
    [-0.34, 1.44, 10.6, 14.5, 7.6, 'slate'],
    [-0.34, 1.92, 11.4, 21.0, 8.6, 'brick'],
    [0.33, 2.46, 12.0, 17.5, 8.4, 'commercial'],
    [0.34, 2.74, 10.8, 13.5, 7.8, 'slate'],
  ];
  for (const [lat, lon, w, h, d, style] of dtBackRow) {
    trySpawnBuilding(lat, lon, 0, w, h, d, style, 40);
  }

    // Tall knockable steel Water Tower overlooking Downtown Main Street
  {
    const wtSlot = findClearPlacement(0.32, 2.15, 0, 3.2, 3.2, 2.2, 44, true);
    if (wtSlot) {
      const wt = new THREE.Group();
      const fallAxisGroup = new THREE.Group();
      const pivot = new THREE.Group();

      const legGeo = new THREE.CylinderGeometry(0.28, 0.38, 13.5, 6);
      for (const [lx, lz] of [[-2.4, -2.4], [2.4, -2.4], [-2.4, 2.4], [2.4, 2.4]]) {
        const leg = new THREE.Mesh(legGeo, matSteelLight);
        leg.position.set(lx, 6.75, lz);
        leg.castShadow = false;
        pivot.add(leg);
      }
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 5.2, 16), matSteelLight);
      tank.position.y = 15.2;
      tank.castShadow = true;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(4.5, 2.8, 16), matBridgeRed);
      roof.position.y = 19.2;
      const wtTex = makeSignTexture('#1e293b', '#facc15', 'SMALL EARTH, WA', 'POP. 45 (SCATTERING)', '#ffffff');
      const wtMat = new THREE.MeshStandardMaterial({
        map: wtTex,
        emissive: 0xffffff,
        emissiveMap: wtTex,
        emissiveIntensity: 0.12,
        roughness: 0.72,
      });
      const plaque = new THREE.Mesh(new THREE.BoxGeometry(6.8, 2.4, 0.3), wtMat);
      plaque.position.set(0, 15.2, 4.25);
      const plaqueBack = plaque.clone();
      plaqueBack.position.set(0, 15.2, -4.25);
      plaqueBack.rotation.y = Math.PI;
      pivot.add(tank, roof, plaque, plaqueBack);
      fallAxisGroup.add(pivot);

      const floodMat = new THREE.MeshBasicMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const floodRing = new THREE.Mesh(new THREE.RingGeometry(0.65, 1.0, 28), floodMat);
      floodRing.rotation.x = -Math.PI / 2;
      floodRing.position.y = 0.16;
      floodRing.visible = false;
      floodRing.castShadow = false;

      const puddleMat = new THREE.MeshBasicMaterial({
        color: 0x0ea5e9,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      });
      const puddleMesh = new THREE.Mesh(new THREE.CircleGeometry(10.5, 22), puddleMat);
      puddleMesh.rotation.x = -Math.PI / 2;
      puddleMesh.position.y = 0.08;
      puddleMesh.visible = false;
      puddleMesh.castShadow = false;

      wt.add(fallAxisGroup, floodRing, puddleMesh);
      placeOnGlobe(wt, wtSlot.lat, wtSlot.lon, 0, 0, true);
      const { collider, rapierCollider } = addStaticBoxCollider(
        wtSlot.lat,
        wtSlot.lon,
        0,
        2.75,
        4.0,
        2.75,
        'water_tower',
        20.0,
      );
      const wtPos = surfacePoint(wtSlot.lat, wtSlot.lon, 0);
      const wtMat4 = surfaceTransformMatrix(wtSlot.lat, wtSlot.lon, 0, 0);
      const wtRight = new THREE.Vector3().setFromMatrixColumn(wtMat4, 0).normalize();
      const wtFwd = new THREE.Vector3().setFromMatrixColumn(wtMat4, 2).negate().normalize();
      waterTowerRig = {
        root: wt,
        fallAxisGroup,
        pivot,
        floodRing,
        floodMat,
        puddleMesh,
        pos: wtPos,
        right: wtRight,
        forward: wtFwd,
        collider,
        rapierCollider,
        fallDir: wtFwd.clone(),
        rampCooldown: 0,
      };
    }
  }

  // =========================================================================
  // RED SUSPENSION BRIDGE over Equatorial Highway near Harbor Bay (lon ~ -0.78)
  // =========================================================================
  {
    const br = new THREE.Group();
    for (const px of [-12.5, 12.5]) {
      const towerL = new THREE.Mesh(new THREE.BoxGeometry(1.6, 20, 1.8), matBridgeRed);
      towerL.position.set(px, 10, -3.2);
      const towerR = new THREE.Mesh(new THREE.BoxGeometry(1.6, 20, 1.8), matBridgeRed);
      towerR.position.set(px, 10, 3.2);
      const crossTop = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.6, 7.6), matBridgeRed);
      crossTop.position.set(px, 18.2, 0);
      const crossMid = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 7.6), matBridgeRed);
      crossMid.position.set(px, 11.4, 0);
      br.add(towerL, towerR, crossTop, crossMid);
    }
    // Overhead span deck & cables wrapped in gantryPivot so hitting either pier drops the highway sign ramp
    const gantryRestY = 9.2;
    const gantryPivot = new THREE.Group();
    gantryPivot.position.set(0, gantryRestY, 0);
    const span = new THREE.Mesh(new THREE.BoxGeometry(27.0, 1.3, 6.8), matConcrete);
    span.position.y = 0;
    span.castShadow = true;
    const bridgeTex = makeSignTexture('#14532d', '#f8fafc', 'EXIT 04: BIG OPE BRIDGE', 'KEEP RIGHT · NO BARE RIMS', '#ffffff');
    const bridgeSignMat = new THREE.MeshStandardMaterial({
      map: bridgeTex,
      emissive: 0xffffff,
      emissiveMap: bridgeTex,
      emissiveIntensity: 0.12,
      roughness: 0.72,
    });
    const hwySign = new THREE.Mesh(new THREE.BoxGeometry(8.6, 2.6, 0.3), bridgeSignMat);
    hwySign.position.set(0, 1.4, 3.55);
    const hwySignBack = hwySign.clone();
    hwySignBack.position.set(0, 1.4, -3.55);
    hwySignBack.rotation.y = Math.PI;
    gantryPivot.add(span, hwySign, hwySignBack);
    br.add(gantryPivot);
    // Keep suspension cables anchored to the standing red towers (outside gantryPivot)
    for (const cz of [-3.1, 3.1]) {
      const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 25.0, 8), matBridgeRed);
      cable.rotation.z = Math.PI / 2;
      cable.position.set(0, 16.5, cz);
      br.add(cable);
    }
    placeOnGlobe(br, 0, -0.78, Math.PI / 2, 0, true);
    // Solid OBB colliders on the two side bridge piers (center highway stays 100% open!)
    const brMat = surfaceTransformMatrix(0, -0.78, Math.PI / 2, 0);
    const brRight = new THREE.Vector3().setFromMatrixColumn(brMat, 0).normalize();
    const brFwd = new THREE.Vector3().setFromMatrixColumn(brMat, 2).negate().normalize();
    for (const [pierIdx, px] of [[-12.5], [12.5]].entries()) {
      const pierPos = surfacePoint(0, -0.78, 0).addScaledVector(brRight, px[0]).normalize().multiplyScalar(110 + 4.0);
      buildings.push({
        pos: pierPos,
        right: brRight.clone(),
        forward: brFwd.clone(),
        hx: 1.2,
        hz: 4.1,
        radius: 4.4,
        height: 9.0,
        landmarkKind: 'bridge_pier',
        landmarkId: pierIdx,
      });
    }
    bridgeGantryRig = {
      root: br,
      gantryPivot,
      restY: gantryRestY,
      pos: surfacePoint(0, -0.78, 0),
      right: brRight,
      forward: brFwd,
      rampDir: brFwd.clone(),
      tiltSign: 1,
      rampCooldown: 0,
      hazardCooldown: 0,
    };
  }

  // =========================================================================
  // CONSTRUCTION ZONE with flashing amber barricades (lon ~ -1.32)
  // =========================================================================
  {
    const beaconGeo = new THREE.SphereGeometry(0.28, 10, 8);
    for (let i = 0; i < 6; i++) {
      const lon = -1.40 + i * 0.036;
      const lat = 0.068;
      const barr = new THREE.Group();
      const board = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.65, 0.25), matCone);
      board.position.y = 0.95;
      for (const lx of [-1.1, 1.1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.9, 0.22), matMetal);
        leg.position.set(lx, 0.45, 0);
        barr.add(leg);
      }
      const bMat = new THREE.MeshStandardMaterial({
        color: 0xffb300,
        emissive: 0xff9500,
        emissiveIntensity: 3.5,
      });
      flashingBeacons.push(bMat);
      const beacon = new THREE.Mesh(beaconGeo, bMat);
      beacon.position.y = 1.48;
      barr.add(board, beacon);
      placeOnGlobe(barr, lat, lon, 0);
      props.register('cone', 900, 'CONSTRUCTION BARRICADE!', 1.25, barr);
    }
  }

  // =========================================================================
  // DISTRICT 3: 3-SPECIES STYLIZED-PBR SMASHABLE TREE FOREST (Oak / Pine / Birch)
  // =========================================================================
  const treeForest = new TreeForest(scene, gasLon);

  // =========================================================================
  // DISTRICT 4: SUBURBAN CRAFTSMAN NEIGHBORHOODS (16 demolishable houses across 2 pockets)
  // =========================================================================
  for (let i = 0; i < 8; i++) {
    const lat = 0.42 + i * 0.12;
    const side = i % 2 === 0 ? 1 : -1;
    const lon = side * 0.22;
    trySpawnBuilding(lat, lon, 0.2, 6.8, 4.6, 6.4, 'house', 44);
    spawnPropIfRoadClear(lat, side * 0.115, 1.0, () => spawnMailbox(lat, side * 0.115, 0));
    spawnPropIfRoadClear(lat + 0.04, side * 0.115, 1.0, () => spawnMailbox(lat + 0.04, side * 0.115, 0));
    if (i % 2 === 0) spawnPropIfRoadClear(lat + 0.02, -side * 0.11, 1.0, () => spawnHydrant(lat + 0.02, -side * 0.11));
  }

  // Northern & Southern residential infill pockets (+8 demolishable houses)
  const suburbanPockets: Array<[number, number, number, number, number]> = [
    // Northern craftsman pocket
    [0.50, 0.44, 0.45, 7.0, 4.6],
    [0.64, 0.44, -0.35, 6.8, 4.9],
    [0.70, -0.44, 0.28, 7.2, 4.7],
    [0.98, 0.46, 0.62, 6.6, 4.5],
    // Southern cozy pocket (clear of Harbor Bay & Coastal Switchback)
    [-0.40, 0.42, -0.25, 7.0, 4.8],
    [-0.52, 0.56, 0.38, 6.8, 4.5],
    [-0.38, 0.72, -0.40, 7.1, 4.9],
    [-0.52, 0.86, 0.22, 6.7, 4.6],
  ];
  for (let i = 0; i < suburbanPockets.length; i++) {
    const [lat, lon, heading, w, h] = suburbanPockets[i];
    const placed = trySpawnBuilding(lat, lon, heading, w, h, 6.2, 'house', 40);
    if (!placed) continue;
    const mbLat = placed.lat + (placed.lat > 0 ? -0.04 : 0.04);
    const mbLon = placed.lon + (i % 2 === 0 ? -0.05 : 0.05);
    spawnPropIfRoadClear(mbLat, mbLon, 1.2, () => spawnMailbox(mbLat, mbLon, heading));
    if (i % 2 === 0) {
      const carLat = placed.lat + (placed.lat > 0 ? -0.058 : 0.058);
      spawnPropIfRoadClear(carLat, placed.lon + 0.03, 1.6, () => spawnParkedCar(carLat, placed.lon + 0.03, heading + 1.1, i + 4));
    }
    if (i % 3 === 0) {
      const hydLat = placed.lat + (placed.lat > 0 ? -0.05 : 0.05);
      spawnPropIfRoadClear(hydLat, placed.lon - 0.045, 1.2, () => spawnHydrant(hydLat, placed.lon - 0.045));
    }
    if (i === 1 || i === 5) {
      const slLat = placed.lat + (placed.lat > 0 ? -0.065 : 0.065);
      spawnPropIfRoadClear(slLat, placed.lon - 0.06, 1.2, () => spawnStreetlight(slLat, placed.lon - 0.06, heading));
    }
  }

  // =========================================================================
  // DISTRICT 5: HARBOR BAY CANNERY & WHARF (6 coastal buildings + containers)
  // =========================================================================
  {
    const harborBuildings: Array<[number, number, number, number, number, number, BuildingStyle]> = [
      [-0.51, -0.71, -0.45, 10.6, 5.4, 6.8, 'slate'],
      [-0.64, -0.72, -1.35, 13.0, 6.2, 7.6, 'slate'], // Main COD & APOLOGIES cannery
      [-0.79, -0.80, -2.10, 9.8, 5.0, 6.6, 'brick'],
      [-0.87, -1.04, 0.08, 11.4, 5.6, 6.8, 'commercial'],
      [-0.79, -1.27, 0.72, 10.2, 5.2, 6.6, 'slate'],
      [-0.66, -1.35, 1.52, 9.6, 4.9, 6.2, 'brick'],
    ];
    let mainCannerySlot: { lat: number; lon: number } | null = null;
    for (let i = 0; i < harborBuildings.length; i++) {
      const [lat, lon, heading, w, h, d, style] = harborBuildings[i];
      const slot = trySpawnBuilding(lat, lon, heading, w, h, d, style, 36);
      if (i === 1 && slot) mainCannerySlot = slot;
    }

    // Seafood marquee atop the main cannery warehouse
    if (mainCannerySlot) {
      const codTex = makeSignTexture('#0c4a6e', '#fbbf24', 'COD & APOLOGIES', 'FRESH CATCH · REGRETS DAILY', '#f8fafc');
      const codMat = new THREE.MeshStandardMaterial({
        map: codTex,
        emissive: 0xffffff,
        emissiveMap: codTex,
        emissiveIntensity: 0.24,
        roughness: 0.60,
      });
      const codSign = new THREE.Mesh(new THREE.BoxGeometry(8.2, 2.35, 0.42), codMat);
      placeOnGlobe(codSign, mainCannerySlot.lat, mainCannerySlot.lon, -1.35, 7.6, true);
    }

    // Low weathered timber wharf deck apron bridging cannery edge toward the water
    const wharfDeck = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.48, 6.2), matWood);
    wharfDeck.castShadow = false;
    wharfDeck.receiveShadow = true;
    placeOnGlobe(wharfDeck, -0.63, -0.80, -1.35, 0.16, true);

    // Instanced rust/teal/ochre shipping containers along the wharf (1 InstancedMesh draw call!)
    const containerGeo = mergeGeometries([
      new THREE.BoxGeometry(5.2, 2.45, 2.3).toNonIndexed(),
      new THREE.BoxGeometry(5.26, 2.25, 0.14).translate(0, 0, 1.13).toNonIndexed(),
      new THREE.BoxGeometry(5.26, 2.25, 0.14).translate(0, 0, -1.13).toNonIndexed(),
    ], false);
    if (containerGeo) {
      const containerMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.68,
        metalness: 0.34,
      });
      const containerSpecs: Array<[number, number, number, number, number]> = [
        // [lat, lon, heading, altitude, colorHex]
        [-0.57, -0.70, -0.95, 1.22, 0x9a3412], // rust
        [-0.57, -0.70, -0.92, 3.68, 0x0f766e], // teal stacked
        [-0.59, -0.66, -0.95, 1.22, 0xb45309], // ochre
        [-0.71, -0.74, -1.55, 1.22, 0x0f766e], // teal
        [-0.71, -0.74, -1.52, 3.68, 0x7f1d1d], // faded red stacked
        [-0.73, -0.71, -1.55, 1.22, 0x334155], // slate
        [-0.84, -0.94, 0.18, 1.22, 0xb45309], // ochre
        [-0.84, -0.94, 0.20, 3.68, 0x1e3a5f], // navy stacked
        [-0.83, -1.14, -0.22, 1.22, 0x9a3412], // rust
        [-0.74, -1.32, 1.05, 1.22, 0x0f766e], // teal
        [-0.74, -1.32, 1.08, 3.68, 0xb45309], // ochre stacked
        [-0.61, -1.38, 1.60, 1.22, 0x334155], // slate
        [-0.52, -0.76, -0.45, 1.22, 0x7f1d1d], // red
        [-0.76, -0.86, -2.05, 1.22, 0x9a3412], // rust
      ];
      const validContainers = containerSpecs.filter(
        ([lat, lon, heading]) =>
          !isHarborWater(lat, lon) &&
          isOrientedFootprintClearOfRoads(lat, lon, heading, 2.7, 1.25, 1.0),
      );
      if (validContainers.length > 0) {
        const contMesh = new THREE.InstancedMesh(containerGeo, containerMat, validContainers.length);
        contMesh.name = 'Instanced_ShippingContainers';
        contMesh.castShadow = false;
        contMesh.receiveShadow = true;
        contMesh.frustumCulled = false;
        for (let i = 0; i < validContainers.length; i++) {
          const [lat, lon, heading, alt, hex] = validContainers[i];
          contMesh.setMatrixAt(i, surfaceTransformMatrix(lat, lon, heading, alt));
          contMesh.setColorAt(i, new THREE.Color(hex));
        }
        contMesh.instanceMatrix.needsUpdate = true;
        if (contMesh.instanceColor) contMesh.instanceColor.needsUpdate = true;
        scene.add(contMesh);

        // Bind stacked pairs as knockable wharf ramps reusing the single InstancedMesh (0 extra draw calls!)
        for (let i = 0; i < validContainers.length - 1; i++) {
          const bot = validContainers[i];
          const top = validContainers[i + 1];
          if (
            Math.abs(bot[0] - top[0]) < 1e-6 &&
            Math.abs(bot[1] - top[1]) < 1e-6 &&
            bot[3] < 2.0 &&
            top[3] > 3.0
          ) {
            const [lat, lon, heading] = bot;
            const stackIdx = containerStackRigs.length;
            const bottomRestMatrix = surfaceTransformMatrix(lat, lon, heading, bot[3]);
            const topRestMatrix = surfaceTransformMatrix(top[0], top[1], top[2], top[3]);
            const { collider, rapierCollider } = addStaticBoxCollider(
              lat,
              lon,
              heading,
              2.6,
              2.45,
              1.15,
              'container_stack',
              4.9,
              stackIdx,
            );
            const right = new THREE.Vector3().setFromMatrixColumn(bottomRestMatrix, 0).normalize();
            const forward = new THREE.Vector3().setFromMatrixColumn(bottomRestMatrix, 2).negate().normalize();
            containerStackRigs.push({
              id: stackIdx,
              mesh: contMesh,
              bottomIdx: i,
              topIdx: i + 1,
              bottomRestMatrix,
              topRestMatrix,
              lat,
              lon,
              heading,
              pos: surfacePoint(lat, lon, 0),
              right,
              forward,
              rampDir: right.clone(),
              tiltSign: 1,
              collider,
              rapierCollider,
              rampCooldown: 0,
            });
            i++;
          }
        }
      }
    }

    // Wharf streetlamps, dumpsters & bollards/crates
    for (const [slLat, slLon, slHead] of [
      [-0.56, -0.75, 0.8],
      [-0.69, -0.76, 1.5],
      [-0.82, -1.04, 0.0],
      [-0.72, -1.28, -0.9],
    ] as Array<[number, number, number]>) {
      if (!isNearRoad(slLat, slLon, 1.8) && !isHarborWater(slLat, slLon)) {
        spawnStreetlight(slLat, slLon, slHead);
      }
    }
    spawnPropIfRoadClear(-0.60, -0.70, 1.0, () => spawnDumpster(-0.60, -0.70, 0.6));
    spawnPropIfRoadClear(-0.84, -1.08, 1.0, () => spawnDumpster(-0.84, -1.08, 0.2));
  }

  // =========================================================================
  // DISTRICT 6: BACK-HEMISPHERE STRIP MALL & AUTO ROW (6 demolishable shops)
  // =========================================================================
  {
    const stripShops: Array<[number, number, number, number, number, number, BuildingStyle, string?, string?, string?, string?]> = [
      [0.19, -2.50, 0, 11.4, 5.2, 6.8, 'commercial', 'SORRY MART', '24HR · EXCUSE US', '#7f1d1d', '#fde047'],
      [-0.19, -2.42, Math.PI, 10.6, 4.9, 6.5, 'brick', 'TACO REGRET', 'DRIVE-THRU ONLY', '#451a03', '#fb923c'],
      [0.19, -2.20, 0, 12.2, 5.5, 7.0, 'slate', 'DENT & FORGIVE AUTO', 'FREE BUMPER RUBS', '#1e3a5f', '#38bdf8'],
      [-0.19, -2.14, Math.PI, 10.0, 4.8, 6.2, 'commercial'],
      [0.19, -1.86, 0, 10.8, 5.0, 6.6, 'brick'],
      [0.19, -1.58, 0, 10.2, 5.1, 6.4, 'slate'],
    ];
    for (let i = 0; i < stripShops.length; i++) {
      const [lat, lon, heading, w, h, d, style, l1, l2, bg, border] = stripShops[i];
      const slot = trySpawnBuilding(lat, lon, heading, w, h, d, style, 36);
      if (!slot) continue;
      if (l1 && l2 && bg && border) {
        const signLat = slot.lat > 0 ? slot.lat - 0.042 : slot.lat + 0.042;
        if (!isNearRoad(signLat, slot.lon, 1.0)) {
          const tex = makeSignTexture(bg, border, l1, l2, '#f8fafc');
          const mat = new THREE.MeshStandardMaterial({
            map: tex,
            emissive: 0xffffff,
            emissiveMap: tex,
            emissiveIntensity: 0.22,
            roughness: 0.62,
          });
          const sign = new THREE.Mesh(new THREE.BoxGeometry(7.8, 2.05, 0.36), mat);
          placeOnGlobe(sign, signLat, slot.lon, slot.lat > 0 ? Math.PI : 0, 5.8, true);
        }
      }
      const sideSign = slot.lat > 0 ? 1 : -1;
      if (i % 2 === 0) spawnPropIfRoadClear(sideSign * 0.104, slot.lon + 0.028, 1.0, () => spawnStreetlight(sideSign * 0.104, slot.lon + 0.028, sideSign > 0 ? 0 : Math.PI));
      if (i % 2 === 1) spawnPropIfRoadClear(sideSign * 0.122, slot.lon - 0.04, 1.0, () => spawnDumpster(sideSign * 0.122, slot.lon - 0.04, 0.25));
      if (i === 0 || i === 2 || i === 5) spawnPropIfRoadClear(sideSign * 0.095, slot.lon - 0.025, 1.2, () => spawnParkedCar(sideSign * 0.095, slot.lon - 0.025, Math.PI / 2, i + 7));
    }
  }

  // =========================================================================
  // PARKED CURBSIDE CARS (detailed shared pickup/hatchback/sedan silhouettes!)
  // =========================================================================
  for (let i = 0; i < 12; i++) {
    const lon = -2.8 + i * 0.48;
    if (Math.abs(lon) < 0.16) continue;
    const side = i % 2 === 0 ? 1 : -1;
    const lat = side * 0.088;
    spawnPropIfRoadClear(lat, lon, 1.0, () => spawnParkedCar(lat, lon, Math.PI / 2, i));
  }

  // Global ring of cones, mailboxes, streetlights & hydrants
  for (let i = 0; i < 36; i++) {
    const lon = (i / 36) * Math.PI * 2 - Math.PI;
    if (Math.abs(lon) < 0.08) continue;
    const side = i % 2 === 0 ? 1 : -1;
    if (!isNearRoundabout(side * 0.072, lon) && !isHarborWater(side * 0.072, lon)) {
      const cu = surfacePoint(side * 0.072, lon, 0).normalize();
      if (!sampleRoadAtUnit(cu.x, cu.y, cu.z).onRoad) spawnCone(side * 0.072, lon);
    }
    if (i % 3 === 0) spawnPropIfRoadClear(side * 0.098, lon + 0.03, 0.8, () => spawnMailbox(side * 0.098, lon + 0.03));
    if (i % 4 === 0) spawnPropIfRoadClear(-side * 0.102, lon, 0.8, () => spawnStreetlight(-side * 0.102, lon, side > 0 ? Math.PI : 0));
    if (i % 6 === 0) spawnPropIfRoadClear(side * 0.096, lon - 0.02, 0.8, () => spawnHydrant(side * 0.096, lon - 0.02));
  }

  // =========================================================================
  // ORGANIC NON-GRID SCENIC BELTWAY CLUSTERS (Farms, Motels, Billboards)
  // =========================================================================
  const placeScenicObj = (obj: THREE.Object3D, posUnit: THREE.Vector3, fwdHint: THREE.Vector3, alt = 0, cullStatic = false) => {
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

  const offsetUnit = (p: THREE.Vector3, dirA: THREE.Vector3, distA: number, dirB?: THREE.Vector3, distB = 0) => {
    const v = p.clone().multiplyScalar(PLANET_RADIUS).addScaledVector(dirA, distA);
    if (dirB && distB !== 0) v.addScaledVector(dirB, distB);
    return v.normalize();
  };

  const matHay = new THREE.MeshStandardMaterial({ color: 0xd4a842, roughness: 0.96 });

  const fenceMergedGeo = mergePaintedBoxes([
    { geo: new THREE.BoxGeometry(3.4, 0.16, 0.14).translate(0, 1.05, 0), color: 0x7c5332 },
    { geo: new THREE.BoxGeometry(3.4, 0.16, 0.14).translate(0, 0.56, 0), color: 0x7c5332 },
    { geo: new THREE.BoxGeometry(0.18, 1.35, 0.18).translate(-1.55, 0.67, 0), color: 0x7c5332 },
    { geo: new THREE.BoxGeometry(0.18, 1.35, 0.18).translate(1.55, 0.67, 0), color: 0x7c5332 },
  ]);
  const spawnSplitRailFence = (u: THREE.Vector3, fwd: THREE.Vector3) => {
    const m = new THREE.Mesh(fenceMergedGeo, matVertexProps);
    placeScenicObj(m, u, fwd);
    props.register('bench', 1200, 'SPLIT-RAIL FENCE!', 1.45, m);
  };

  const hayGeo = new THREE.CylinderGeometry(0.75, 0.75, 1.45, 10);
  hayGeo.rotateZ(Math.PI / 2);
  hayGeo.translate(0, 0.75, 0);
  const spawnHayBale = (u: THREE.Vector3, fwd: THREE.Vector3, alt = 0) => {
    const m = new THREE.Mesh(hayGeo, matHay);
    placeScenicObj(m, u, fwd, alt);
    props.register('cone', 900, 'HAY BALE SCATTERED!', 0.95, m);
  };

  const crateStackGeo = mergePaintedBoxes([
    { geo: new THREE.BoxGeometry(1.15, 1.15, 1.15).translate(-0.55, 0.58, 0), color: 0x7c5332 },
    { geo: new THREE.BoxGeometry(1.15, 1.15, 1.15).rotateY(0.18).translate(0.65, 0.58, 0.12), color: 0x7c5332 },
    { geo: new THREE.BoxGeometry(1.15, 1.15, 1.15).rotateY(-0.22).translate(0.05, 1.72, -0.05), color: 0xf1ece1 },
  ]);
  const spawnCrateStack = (u: THREE.Vector3, fwd: THREE.Vector3) => {
    const m = new THREE.Mesh(crateStackGeo, matVertexProps);
    placeScenicObj(m, u, fwd);
    props.register('bench', 1100, 'CRATE STACK SMASHED!', 1.25, m);
  };

  const barnMergedGeo = mergePaintedBoxes([
    { geo: new THREE.BoxGeometry(8.6, 5.8, 10.6).translate(0, 2.9, 0), color: 0x992622 },
    { geo: new THREE.CylinderGeometry(0.1, 6.4, 3.6, 4).rotateY(Math.PI / 4).scale(1.0, 1.0, 1.22).translate(0, 7.4, 0), color: 0xa7aeb8 },
    { geo: new THREE.BoxGeometry(4.1, 3.8, 0.25).translate(0, 1.9, 5.32), color: 0xf1ece1 },
    { geo: new THREE.BoxGeometry(4.3, 0.28, 0.34).rotateZ(0.68).translate(0, 1.9, 5.35), color: 0x992622 },
    { geo: new THREE.BoxGeometry(4.3, 0.28, 0.34).rotateZ(-0.68).translate(0, 1.9, 5.35), color: 0x992622 },
  ]);
  const siloFallbackGeo = mergePaintedBoxes([
    { geo: new THREE.CylinderGeometry(2.05, 2.05, 10.2, 12).translate(0, 5.1, 0), color: 0xaab2bd },
    { geo: new THREE.SphereGeometry(2.1, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 10.1, 0), color: 0xd0d6de },
  ]);
  const chaffDomeGeo = new THREE.SphereGeometry(1, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);

  const spawnBarnCluster = (beltIdx: number, angleRad: number, side: 1 | -1) => {
    const { p, fwd, right } = sampleBeltwayFrame(beltIdx, angleRad);
    const isBarnAndSiloClear = (candU: THREE.Vector3): boolean => {
      const cl = unitToLatLon(candU);
      if (isHarborWater(cl.lat, cl.lon)) return false;
      if (!isBasisFootprintClear(candU, fwd, 4.5, 5.5, 2.2)) return false;
      const candPos = candU.clone().multiplyScalar(PLANET_RADIUS);
      const b = surfaceBasis(candPos, fwd);
      const siloU = candPos
        .clone()
        .addScaledVector(b.right, 6.2)
        .addScaledVector(b.forward, 2.2)
        .normalize();
      const sl = unitToLatLon(siloU);
      return !isHarborWater(sl.lat, sl.lon) && isBasisFootprintClear(siloU, fwd, 2.1, 2.1, 2.2);
    };
    let barnU = offsetUnit(p, right, side * 19.5);
    if (!isBarnAndSiloClear(barnU)) {
      let found: THREE.Vector3 | null = null;
      for (const extraDist of [24, 29, 34, 40]) {
        const cand = offsetUnit(p, right, side * extraDist);
        if (isBarnAndSiloClear(cand)) {
          found = cand;
          break;
        }
      }
      if (!found) return;
      barnU = found;
    }

    const barnGroup = new THREE.Group();
    const barn = new THREE.Mesh(barnMergedGeo, matVertexProps);
    barn.receiveShadow = true;
    barnGroup.add(barn);

    // Interactive smashable grain silo rig mounted at local (+6.2, 0, -2.2)
    const siloRoot = new THREE.Group();
    siloRoot.position.set(6.2, 0, -2.2);
    const siloFallAxis = new THREE.Group();
    const siloPivot = new THREE.Group();
    const siloFallback = new THREE.Mesh(siloFallbackGeo, matVertexProps);
    siloFallback.receiveShadow = true;
    siloPivot.add(siloFallback);
    siloFallAxis.add(siloPivot);

    const chaffMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const chaffDome = new THREE.Mesh(chaffDomeGeo, chaffMat);
    chaffDome.visible = false;
    chaffDome.castShadow = false;
    siloRoot.add(siloFallAxis, chaffDome);
    barnGroup.add(siloRoot);

    placeScenicObj(barnGroup, barnU, fwd, 0, true);
    barnSlots.push({ group: barnGroup, fallback: barn, siloPivot, siloFallback });

    // Static barn hull collider aligned to barnU/fwd
    const bPos = barnU.clone().multiplyScalar(PLANET_RADIUS + 2.8);
    const basis = surfaceBasis(bPos, fwd);
    buildings.push({
      pos: bPos,
      right: basis.right.clone(),
      forward: basis.forward.clone(),
      hx: 4.5,
      hz: 5.5,
      radius: 7.4,
      height: 8.5,
    });

    // Dedicated grain silo collider at the exact same (+6.2, -2.2) footprint checked by roadClearance
    const siloSurface = barnU
      .clone()
      .multiplyScalar(PLANET_RADIUS)
      .addScaledVector(basis.right, 6.2)
      .addScaledVector(basis.forward, 2.2)
      .normalize()
      .multiplyScalar(PLANET_RADIUS);
    const siloColliderPos = siloSurface.clone().normalize().multiplyScalar(PLANET_RADIUS + 5.5);
    const siloBasis = surfaceBasis(siloColliderPos, fwd);
    const siloRb = world.createRigidBody(
      rapier.RigidBodyDesc.fixed()
        .setTranslation(siloColliderPos.x, siloColliderPos.y, siloColliderPos.z)
        .setRotation({
          x: siloBasis.quaternion.x,
          y: siloBasis.quaternion.y,
          z: siloBasis.quaternion.z,
          w: siloBasis.quaternion.w,
        }),
    );
    const siloRapierCollider = world.createCollider(
      rapier.ColliderDesc.cuboid(1.95, 5.5, 1.95).setRestitution(0.25),
      siloRb,
    );
    const siloId = siloRigs.length;
    const siloCollider: BuildingCollider = {
      pos: siloColliderPos,
      right: siloBasis.right.clone(),
      forward: siloBasis.forward.clone(),
      hx: 1.95,
      hz: 1.95,
      radius: Math.hypot(1.95, 1.95),
      height: 11.0,
      landmarkKind: 'silo',
      landmarkId: siloId,
      demolished: false,
    };
    buildings.push(siloCollider);
    siloRigs.push({
      id: siloId,
      root: siloRoot,
      fallAxisGroup: siloFallAxis,
      pivot: siloPivot,
      fallback: siloFallback,
      chaffDome,
      chaffMat,
      pos: siloSurface,
      right: siloBasis.right.clone(),
      forward: siloBasis.forward.clone(),
      collider: siloCollider,
      rapierCollider: siloRapierCollider,
      fallDir: siloBasis.forward.clone(),
      dustCooldown: 0,
    });

    // Organic curved split-rail fences bordering the scenic shoulder
    for (let f = -2; f <= 2; f++) {
      const fu = offsetUnit(p, right, side * (10.4 + Math.sin(f * 0.9) * 0.8), fwd, f * 4.4);
      const fl = unitToLatLon(fu);
      if (!isNearRoad(fl.lat, fl.lon, 2.2)) {
        spawnSplitRailFence(fu, right);
      }
    }
    // Hay bales & crate stacks clustered loosely near the barn
    for (let h = 0; h < 6; h++) {
      const hu = offsetUnit(
        p,
        right,
        side * (13.2 + (h % 3) * 2.1),
        fwd,
        -7.5 + h * 3.1 + (h % 2) * 0.9,
      );
      const hl = unitToLatLon(hu);
      if (!isNearRoad(hl.lat, hl.lon, 2.5)) {
        spawnHayBale(hu, fwd.clone().addScaledVector(right, (h % 2 ? 0.4 : -0.35)).normalize());
      }
    }
    for (let c = 0; c < 4; c++) {
      const cu = offsetUnit(p, right, side * (12.8 + (c % 2) * 2.8), fwd, 9.2 - c * 5.8);
      const cl = unitToLatLon(cu);
      if (!isNearRoad(cl.lat, cl.lon, 2.5)) {
        spawnCrateStack(cu, fwd);
      }
    }
  };

  // 3 rustic scenic farm/barn clusters off Ridgeway & Coastal Switchback
  spawnBarnCluster(0, 1.18, 1);
  spawnBarnCluster(1, 3.82, -1);
  spawnBarnCluster(0, 4.55, -1);

  // =========================================================================
  // DISTRICT 7: RIDGEWAY TIMBER VILLAGE (6 demolishable alpine cabins/lodges)
  // =========================================================================
  {
    const villageSpecs: Array<[number, 1 | -1, number, number, number, BuildingStyle]> = [
      [1.56, 1, 9.6, 5.4, 6.8, 'slate'],
      [1.78, 1, 8.2, 5.0, 6.2, 'house'],
      [2.00, 1, 8.8, 5.2, 6.4, 'house'],
      [1.62, -1, 10.2, 5.8, 7.0, 'slate'],
      [1.84, -1, 8.0, 4.9, 6.0, 'house'],
      [2.06, -1, 8.6, 5.1, 6.2, 'house'],
    ];
    for (let i = 0; i < villageSpecs.length; i++) {
      const [ang, side, w, h, d, style] = villageSpecs[i];
      const { p, fwd, right } = sampleBeltwayFrame(0, ang);
      const u = offsetUnit(p, right, side * 16.5);
      const { lat, lon } = unitToLatLon(u);
      const heading = Math.atan2(-fwd.x, -fwd.z) + (side > 0 ? 0.25 : -0.25);
      const slot = trySpawnBuilding(lat, lon, heading, w, h, d, style, 36);
      if (!slot) continue;

      if (i === 0) {
        const signU = offsetUnit(p, right, side * 11.2, fwd, -4.0);
        if (isUnitClearOfRoads(signU, 1.4)) {
          const lodgeTex = makeSignTexture('#292524', '#f59e0b', 'TIMBER & REMORSE', 'ALPINE CABINS · APOLOGIES', '#fef3c7');
          const lodgeMat = new THREE.MeshStandardMaterial({
            map: lodgeTex,
            emissive: 0xffffff,
            emissiveMap: lodgeTex,
            emissiveIntensity: 0.22,
            roughness: 0.65,
          });
          const lSign = new THREE.Mesh(new THREE.BoxGeometry(6.8, 1.95, 0.34), lodgeMat);
          placeScenicObj(lSign, signU, fwd.clone().negate(), 3.6, true);
        }
      }

      const propU = offsetUnit(p, right, side * 10.4, fwd, 2.2);
      const pl = unitToLatLon(propU);
      if (!isNearRoad(pl.lat, pl.lon, 1.8) && !isHarborWater(pl.lat, pl.lon)) {
        if (i % 2 === 0) spawnStreetlight(pl.lat, pl.lon, heading);
        else spawnBench(pl.lat, pl.lon, heading);
      }
      if (i % 3 === 1) {
        const cu = offsetUnit(p, right, side * 12.6, fwd, -3.5);
        if (isUnitClearOfRoads(cu, 1.2)) spawnCrateStack(cu, fwd);
      }
    }
  }

  // 2 organic roadside motel / diner stops along scenic beltways
  const spawnRoadsideStop = (
    beltIdx: number,
    angleRad: number,
    side: 1 | -1,
    style: BuildingStyle,
    l1: string,
    l2: string,
    bg: string,
    border: string,
  ) => {
    const { p, fwd, right } = sampleBeltwayFrame(beltIdx, angleRad);
    const u = offsetUnit(p, right, side * 16.5);
    const { lat, lon } = unitToLatLon(u);
    const heading = beltIdx === 0 ? 0.55 : -0.62;
    if (!trySpawnBuilding(lat, lon, heading, 11.2, 4.9, 6.6, style, 36)) return;
    const signU = offsetUnit(p, right, side * 10.6, fwd, -5.2);
    if (isUnitClearOfRoads(signU, 1.4)) {
      const signTex = makeSignTexture(bg, border, l1, l2, '#f8fafc');
      const signMat = new THREE.MeshStandardMaterial({
        map: signTex,
        emissive: 0xffffff,
        emissiveMap: signTex,
        emissiveIntensity: 0.18,
        roughness: 0.66,
      });
      const signG = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 7.6, 8), matMetal);
      pole.position.y = 3.8;
      const panel = new THREE.Mesh(new THREE.BoxGeometry(6.8, 2.4, 0.4), signMat);
      panel.position.y = 7.4;
      panel.castShadow = false;
      signG.add(pole, panel);
      placeScenicObj(signG, signU, fwd.clone().negate(), 0, false);
      props.register('sign', 2200, 'ROADSIDE SIGN!', 1.4, signG);
    }

    for (let k = -1; k <= 1; k++) {
      const pu = offsetUnit(p, right, side * 10.8, fwd, k * 4.5 + 1.5);
      const pl = unitToLatLon(pu);
      if (!isNearRoad(pl.lat, pl.lon, 1.8)) {
        if (k === 0) spawnDumpster(pl.lat, pl.lon, 0.4);
        else spawnMarketStall(pl.lat, pl.lon, 0.4);
      }
    }
    const carU = offsetUnit(p, right, side * 11.2, fwd, 6.8);
    const cl = unitToLatLon(carU);
    if (!isNearRoad(cl.lat, cl.lon, 2.0)) {
      spawnParkedCar(cl.lat, cl.lon, Math.atan2(fwd.x, fwd.z), beltIdx * 3 + 2);
    }
  };

  spawnRoadsideStop(0, 2.42, -1, 'commercial', 'THE APOLOGY INN', 'VACANCY · NO SEMI PARKING', '#1e293b', '#f43f5e');
  spawnRoadsideStop(1, 5.08, 1, 'slate', 'BUMPER STEAK & PIE', 'OPEN 24HR · WE FORGIVE', '#451a03', '#fbbf24');

  // 4 new punny billboards positioned along the scenic beltways
  const scenicBillboards: Array<[number, number, 1 | -1, string, string, string, string]> = [
    [0, 0.72, 1, '#7f1d1d', '#fde047', 'YIELD TO GIANT SKULLS', 'COUNTY ORDINANCE #404'],
    [0, 4.18, -1, '#1e3a8a', '#93c5fd', 'NO U-TURNS ON SMALL EARTH', 'JUST KEEP DRIVING'],
    [1, 1.55, 1, '#3f6212', '#facc15', 'PARDON OUR POTHOLE', "IT'S A FEATURE NOW"],
    [1, 4.35, -1, '#581c87', '#f9a8d4', 'FREE HUGS AT COUNTY JAIL', 'BRING HUBCAPS'],
  ];
  for (const [bIdx, ang, side, bg, border, l1, l2] of scenicBillboards) {
    const { p, fwd, right } = sampleBeltwayFrame(bIdx, ang);
    const bu = offsetUnit(p, right, side * 11.2);
    const { lat, lon } = unitToLatLon(bu);
    const heading = Math.atan2(-fwd.x, -fwd.z) + (side > 0 ? 0.35 : -0.35);
    if (!isNearRoad(lat, lon, 2.0)) {
      spawnBillboard(lat, lon, heading, bg, border, l1, l2);
    }
  }

  const fountainGeo = mergePaintedBoxes([
    { geo: new THREE.CylinderGeometry(2.75, 2.95, 0.9, 14).translate(0, 0.45, 0), color: 0x989fa8 },
    { geo: new THREE.CylinderGeometry(2.35, 2.35, 0.25, 14).translate(0, 0.85, 0), color: 0x26b7c9 },
    { geo: new THREE.CylinderGeometry(0.95, 0.55, 1.6, 10).translate(0, 1.6, 0), color: 0x989fa8 },
  ]);
  const obeliskGeo = mergePaintedBoxes([
    { geo: new THREE.CylinderGeometry(2.1, 2.6, 1.1, 8).translate(0, 0.55, 0), color: 0x989fa8 },
    { geo: new THREE.CylinderGeometry(0.52, 1.05, 4.4, 8).translate(0, 3.2, 0), color: 0xf1ece1 },
    { geo: new THREE.TorusGeometry(1.15, 0.22, 8, 16).translate(0, 5.4, 0), color: 0xa93226 },
  ]);

  // Roundabout center monument / fountain props inside all 4 rotary islands (r <= 2.9m)
  roundaboutCenters.forEach((rbUnit, idx) => {
    const g = new THREE.Group();
    if (idx % 2 === 0) {
      const f = new THREE.Mesh(fountainGeo, matVertexProps);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), matGlowWhite);
      cap.position.y = 2.8;
      g.add(f, cap);
    } else {
      g.add(new THREE.Mesh(obeliskGeo, matVertexProps));
    }
    const rbPos = rbUnit.clone().multiplyScalar(PLANET_RADIUS);
    const basis = surfaceBasis(rbPos, new THREE.Vector3(0, 1, 0));
    g.position.copy(rbPos);
    g.quaternion.copy(basis.quaternion);
    scene.add(g);
    scenicGroups.push({ obj: g, pos: rbPos.clone() });
    const cPos = rbUnit.clone().multiplyScalar(PLANET_RADIUS + 2.0);
    buildings.push({
      pos: cPos,
      right: basis.right.clone(),
      forward: basis.forward.clone(),
      hx: 2.3,
      hz: 2.3,
      radius: 3.3,
      height: 14.0,
    });
  });

  // =========================================================================
  // ORBITING STYLIZED CLOUD RING (16 fluffy multi-puff low-poly clouds, 1 draw call!)
  // =========================================================================
  const cloudRing = new THREE.Group();
  cloudRing.name = 'CloudRing';
  const cloudGeo = buildFluffyCloudGeometry();
  const cloudMat = new THREE.MeshStandardMaterial({
    color: 0xe8b89a,
    roughness: 0.94,
    metalness: 0.0,
    emissive: 0x6b5c78,
    emissiveIntensity: 0.24,
    flatShading: true,
  });
  const cloudCount = 16;
  const cloudMesh = new THREE.InstancedMesh(cloudGeo, cloudMat, cloudCount);
  cloudMesh.castShadow = false;
  cloudMesh.receiveShadow = false;
  cloudMesh.frustumCulled = false;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < cloudCount; i++) {
    const lon = (i / cloudCount) * Math.PI * 2 + (i % 3) * 0.08;
    const lat = Math.sin(i * 2.17) * 0.62;
    const radius = 156 + (i % 4) * 4.0;
    const cosL = Math.cos(lat);
    dummy.position.set(radius * cosL * Math.cos(lon), radius * Math.sin(lat), radius * cosL * Math.sin(lon));
    const upDir = dummy.position.clone().normalize();
    const tangent = new THREE.Vector3(-Math.sin(lon), 0, Math.cos(lon));
    const cb = surfaceBasis(dummy.position, tangent);
    dummy.quaternion.copy(cb.quaternion);
    dummy.rotateOnWorldAxis(upDir, i * 0.7);
    const sc = 0.85 + (i % 3) * 0.28;
    dummy.scale.set(sc * 1.15, sc * 0.9, sc);
    dummy.updateMatrix();
    cloudMesh.setMatrixAt(i, dummy.matrix);
  }
  cloudMesh.instanceMatrix.needsUpdate = true;
  cloudRing.add(cloudMesh);
  scene.add(cloudRing);

  // =========================================================================
  // DRIVE-THRU TIRE SWAP / REPAIR BAYS (1 per hemisphere!)
  // =========================================================================
  const baySpecs: Array<[number, number, number, string, string]> = [
    [0.082, 2.95, Math.PI / 2, 'TREAD LIGHTLY TIRE SWAP', 'DRIVE THRU · +20% RIG'],
    [-0.082, -0.35, -Math.PI / 2, 'WHEEL BE SORRY AUTO SPA', 'FRESH RUBBER · FREE!'],
  ];
  for (const [lat, lon, heading, l1, l2] of baySpecs) {
    const g = new THREE.Group();
    const padMat = new THREE.MeshBasicMaterial({
      color: 0x2dd4bf,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const pad = new THREE.Mesh(new THREE.PlaneGeometry(6.6, 8.6), padMat);
    pad.rotation.x = -Math.PI / 2;
    pad.position.y = 0.08;
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0x2dd4bf,
      emissive: 0x14b8a6,
      emissiveIntensity: 3.2,
    });
    const archTop = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.8, 1.2), beaconMat);
    archTop.position.y = 5.4;
    const postL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 5.4, 0.45), matMetal);
    postL.position.set(-3.2, 2.7, 0);
    const postR = postL.clone();
    postR.position.set(3.2, 2.7, 0);
    const bTex = makeSignTexture('#042f2e', '#5eead4', l1, l2, '#f0fdfa');
    const bMat = new THREE.MeshStandardMaterial({
      map: bTex,
      emissive: 0xffffff,
      emissiveMap: bTex,
      emissiveIntensity: 0.22,
      roughness: 0.6,
    });
    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(6.6, 2.0, 0.3), bMat);
    signBoard.position.y = 6.9;
    const signBoardBack = signBoard.clone();
    signBoardBack.rotation.y = Math.PI;
    g.add(pad, archTop, postL, postR, signBoard, signBoardBack);
    placeOnGlobe(g, lat, lon, heading, 0, true);
    repairBays.push({ pos: surfacePoint(lat, lon, 0), cooldown: 0, beaconMat });
  }

  // =========================================================================
  // YELLOW/BLACK STUNT JUMP RAMPS along outer equatorial lanes
  // =========================================================================
  const rampTex = (() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#18181b';
    for (let y = -256; y < 512; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y - 48);
      ctx.lineTo(256, y - 18);
      ctx.lineTo(0, y + 30);
      ctx.closePath();
      ctx.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const rampMat = new THREE.MeshStandardMaterial({ map: rampTex, roughness: 0.52, metalness: 0.32 });
  const rampGeo = new THREE.BoxGeometry(4.6, 0.36, 7.2);
  const rampBackGeo = mergePaintedBoxes([
    { geo: new THREE.BoxGeometry(4.6, 1.55, 0.45).translate(0, 0.78, -3.35), color: 0x1e242d },
    { geo: new THREE.BoxGeometry(4.66, 0.28, 0.5).translate(0, 1.62, -3.35), color: 0xd91e26 },
  ]);
  for (const [lat, lon, heading] of [
    [-0.032, -0.58, -Math.PI / 2],
    [0.032, 1.92, -Math.PI / 2],
  ] as Array<[number, number, number]>) {
    const rampMesh = new THREE.Mesh(rampGeo, rampMat);
    rampMesh.rotation.x = 0.25;
    rampMesh.position.y = 0.85;
    rampMesh.castShadow = false;
    const backMesh = new THREE.Mesh(rampBackGeo, matVertexProps);
    backMesh.castShadow = false;
    const g = new THREE.Group();
    g.add(rampMesh, backMesh);
    placeOnGlobe(g, lat, lon, heading, 0, true);
    const m = surfaceTransformMatrix(lat, lon, heading, 0);
    const right = new THREE.Vector3().setFromMatrixColumn(m, 0).normalize();
    const fwd = new THREE.Vector3().setFromMatrixColumn(m, 2).negate().normalize();
    ramps.push({ pos: surfacePoint(lat, lon, 0), forward: fwd, right, cooldown: 0 });
  }

  // Harbor Bay Lighthouse headland anchor (outside water radius 0.19rad around lat=-0.62, lon=-1.04)
  {
    const lhCandidates: Array<[number, number, number]> = [
      [-0.44, -0.84, 0.3],
      [-0.42, -1.24, -0.4],
      [-0.80, -0.88, 1.1],
    ];
    for (const [lhLat, lhLon, lhHead] of lhCandidates) {
      const lhSlot = findClearPlacement(lhLat, lhLon, lhHead, 2.8, 2.8, 2.2, 24, true);
      if (lhSlot) {
        const anchor = new THREE.Group();
        const fallAxisGroup = new THREE.Group();
        const pivot = new THREE.Group();
        const lhFallbackGeo = mergePaintedBoxes([
          { geo: new THREE.CylinderGeometry(2.3, 2.9, 5.2, 12).translate(0, 2.6, 0), color: 0xf4f1e8 },
          { geo: new THREE.CylinderGeometry(1.9, 2.3, 4.2, 12).translate(0, 7.3, 0), color: 0xb91c1c },
          { geo: new THREE.CylinderGeometry(1.55, 1.9, 4.0, 12).translate(0, 11.4, 0), color: 0xf4f1e8 },
          { geo: new THREE.CylinderGeometry(2.15, 2.15, 0.45, 12).translate(0, 13.5, 0), color: 0x334155 },
          { geo: new THREE.CylinderGeometry(1.25, 1.25, 1.85, 10).translate(0, 14.6, 0), color: 0xfef08a },
          { geo: new THREE.ConeGeometry(1.55, 1.8, 10).translate(0, 16.4, 0), color: 0xb91c1c },
        ]);
        const fallback = new THREE.Mesh(lhFallbackGeo, matVertexProps);
        fallback.castShadow = false;
        fallback.receiveShadow = true;
        pivot.add(fallback);
        fallAxisGroup.add(pivot);

        const flashMat = new THREE.MeshBasicMaterial({
          color: 0xfef08a,
          transparent: true,
          opacity: 0.9,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const flashRing = new THREE.Mesh(new THREE.RingGeometry(0.6, 1.0, 28), flashMat);
        flashRing.rotation.x = -Math.PI / 2;
        flashRing.position.y = 0.25;
        flashRing.visible = false;
        flashRing.castShadow = false;

        anchor.add(fallAxisGroup, flashRing);
        placeOnGlobe(anchor, lhSlot.lat, lhSlot.lon, lhHead, 0, true);
        const { collider, rapierCollider } = addStaticBoxCollider(
          lhSlot.lat,
          lhSlot.lon,
          lhHead,
          2.8,
          5.0,
          2.8,
          'lighthouse',
          16.0,
        );
        const lhMat4 = surfaceTransformMatrix(lhSlot.lat, lhSlot.lon, lhHead, 0);
        const lhRight = new THREE.Vector3().setFromMatrixColumn(lhMat4, 0).normalize();
        const lhFwd = new THREE.Vector3().setFromMatrixColumn(lhMat4, 2).negate().normalize();
        lighthouseRig = {
          root: anchor,
          fallAxisGroup,
          pivot,
          fallback,
          flashRing,
          flashMat,
          pos: surfacePoint(lhSlot.lat, lhSlot.lon, 0),
          right: lhRight,
          forward: lhFwd,
          collider,
          rapierCollider,
          fallDir: lhFwd.clone(),
          rampCooldown: 0,
        };
        break;
      }
    }
  }

  // =========================================================================
  // INSTANCED WOODEN UTILITY / POWER POLES (~42 smashable poles, 1 InstancedMesh draw call!)
  // =========================================================================
  let utilityPoles: UtilityPoleController = {
    update: () => {},
    triggerBlast: () => 0,
    reset: () => {},
    getNearestIntactPosition: () => null,
  };
  {
    const poleGeo = mergePaintedBoxes([
      { geo: new THREE.CylinderGeometry(0.14, 0.20, 8.6, 6).translate(0, 4.3, 0), color: 0x5f422b },
      { geo: new THREE.BoxGeometry(2.8, 0.20, 0.20).translate(0, 7.75, 0), color: 0x4f3623 },
      { geo: new THREE.BoxGeometry(1.9, 0.16, 0.16).translate(0, 6.75, 0), color: 0x4f3623 },
      { geo: new THREE.CylinderGeometry(0.08, 0.10, 0.24, 6).translate(-1.15, 7.95, 0), color: 0xd0dce3 },
      { geo: new THREE.CylinderGeometry(0.08, 0.10, 0.24, 6).translate(1.15, 7.95, 0), color: 0xd0dce3 },
      { geo: new THREE.CylinderGeometry(0.08, 0.10, 0.24, 6).translate(-0.72, 6.94, 0), color: 0xd0dce3 },
      { geo: new THREE.CylinderGeometry(0.08, 0.10, 0.24, 6).translate(0.72, 6.94, 0), color: 0xd0dce3 },
    ]);
    const poleMatrices: THREE.Matrix4[] = [];
    const polePositions: THREE.Vector3[] = [];
    const addPoleIfClear = (lat: number, lon: number, heading: number): void => {
      if (poleMatrices.length >= 44) return;
      if (isNearRoad(lat, lon, 2.0) || isNearRoundabout(lat, lon, 2.6) || isHarborWater(lat, lon)) return;
      const wp = surfacePoint(lat, lon, 0);
      for (const prev of polePositions) {
        if (prev.distanceToSquared(wp) < 12 * 12) return;
      }
      polePositions.push(wp);
      poleMatrices.push(surfaceTransformMatrix(lat, lon, heading, 0));
    };

    for (let i = 0; i < 24; i++) {
      const lon = (i / 24) * Math.PI * 2 - Math.PI;
      if (Math.abs(lon) < 0.14) continue;
      const side = i % 2 === 0 ? 1 : -1;
      addPoleIfClear(side * 0.108, lon, Math.PI / 2);
    }
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * Math.PI * 2 + 0.22;
      const { p, fwd, right } = sampleBeltwayFrame(0, ang);
      const u = offsetUnit(p, right, (i % 2 === 0 ? 1 : -1) * 9.8);
      const { lat, lon } = unitToLatLon(u);
      addPoleIfClear(lat, lon, Math.atan2(fwd.x, fwd.z));
    }
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * Math.PI * 2 + 0.18;
      const { p, fwd, right } = sampleBeltwayFrame(1, ang);
      const u = offsetUnit(p, right, (i % 2 === 0 ? -1 : 1) * 9.8);
      const { lat, lon } = unitToLatLon(u);
      addPoleIfClear(lat, lon, Math.atan2(fwd.x, fwd.z));
    }

    if (poleMatrices.length > 0) {
      const poleMesh = new THREE.InstancedMesh(poleGeo, matVertexProps, poleMatrices.length);
      poleMesh.name = 'Instanced_UtilityPoles';
      poleMesh.castShadow = false;
      poleMesh.receiveShadow = false;
      poleMesh.frustumCulled = false;
      for (let i = 0; i < poleMatrices.length; i++) {
        poleMesh.setMatrixAt(i, poleMatrices[i]);
      }
      poleMesh.instanceMatrix.needsUpdate = true;
      scene.add(poleMesh);
      reflectHiddenMeshes.push(poleMesh);

      const poleStates = polePositions.map((pos, idx) => ({
        pos,
        up: pos.clone().normalize(),
        restMatrix: poleMatrices[idx].clone(),
        snapped: false,
        respawnTimer: 0,
      }));
      const poleHitSq = (2.6 + 0.95) * (2.6 + 0.95);
      const poleRespawnDistSq = 75 * 75;

      utilityPoles = {
        update: (dt, truckPos, truckVel, truckAlt, onSnap) => {
          const speedSq = truckVel.lengthSq();
          let dirty = false;
          for (let i = 0; i < poleStates.length; i++) {
            const st = poleStates[i];
            if (!st.snapped) {
              if (truckAlt < 6.5 && speedSq > 4.5 * 4.5 && st.pos.distanceToSquared(truckPos) < poleHitSq) {
                st.snapped = true;
                st.respawnTimer = 0;
                poleMesh.setMatrixAt(i, zeroScaleMat);
                dirty = true;
                onSnap({
                  pos: st.pos.clone(),
                  up: st.up.clone(),
                  dollars: 3600,
                  label: 'POWER POLE SNAPPED!',
                });
              }
            } else {
              st.respawnTimer += dt;
              if (st.respawnTimer > 20.0 && st.pos.distanceToSquared(truckPos) > poleRespawnDistSq) {
                st.snapped = false;
                st.respawnTimer = 0;
                poleMesh.setMatrixAt(i, st.restMatrix);
                dirty = true;
              }
            }
          }
          if (dirty) poleMesh.instanceMatrix.needsUpdate = true;
        },
        triggerBlast: (origin, radius, onSnap) => {
          const rSq = radius * radius;
          let count = 0;
          let dirty = false;
          for (let i = 0; i < poleStates.length; i++) {
            const st = poleStates[i];
            if (st.snapped) continue;
            if (st.pos.distanceToSquared(origin) > rSq) continue;
            st.snapped = true;
            st.respawnTimer = 0;
            poleMesh.setMatrixAt(i, zeroScaleMat);
            dirty = true;
            count++;
            onSnap({
              pos: st.pos.clone(),
              up: st.up.clone(),
              dollars: 3600,
              label: 'POWER POLE SNAPPED!',
            });
          }
          if (dirty) poleMesh.instanceMatrix.needsUpdate = true;
          return count;
        },
        reset: () => {
          for (let i = 0; i < poleStates.length; i++) {
            poleStates[i].snapped = false;
            poleStates[i].respawnTimer = 0;
            poleMesh.setMatrixAt(i, poleStates[i].restMatrix);
          }
          poleMesh.instanceMatrix.needsUpdate = true;
        },
        getNearestIntactPosition: (origin) => {
          let best: THREE.Vector3 | null = null;
          let bestDSq = Infinity;
          for (const st of poleStates) {
            if (st.snapped) continue;
            const dSq = st.pos.distanceToSquared(origin);
            if (dSq < bestDSq) {
              bestDSq = dSq;
              best = st.pos.clone();
            }
          }
          return best;
        },
      };
    }
  }

  // =========================================================================
  // INSTANCED ROADSIDE ROCK & SHRUB CLUSTERS (~56 clusters, 2 InstancedMesh draw calls!)
  // =========================================================================
  {
    const rockParts = [
      new THREE.DodecahedronGeometry(1.15, 0).scale(1.25, 0.72, 1.05).translate(-0.55, 0.38, 0.15),
      new THREE.DodecahedronGeometry(0.85, 0).scale(1.1, 0.85, 0.9).translate(0.72, 0.32, -0.25),
      new THREE.DodecahedronGeometry(0.62, 0).scale(1.15, 0.62, 1.1).translate(0.10, 0.20, 0.78),
    ];
    const rockClusterGeo = mergeGeometries(rockParts, false);
    for (const g of rockParts) g.dispose();

    const shrubParts = [
      new THREE.IcosahedronGeometry(0.92, 0).scale(1.25, 0.76, 1.1).translate(-0.48, 0.48, 0.12),
      new THREE.IcosahedronGeometry(0.74, 0).scale(1.1, 0.82, 1.05).translate(0.62, 0.42, -0.20),
      new THREE.IcosahedronGeometry(0.58, 0).scale(1.2, 0.65, 1.15).translate(0.08, 0.32, 0.68),
    ];
    const shrubClusterGeo = mergeGeometries(shrubParts, false);
    for (const g of shrubParts) g.dispose();

    const rockMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.04,
      flatShading: true,
    });
    const shrubMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.0,
      flatShading: true,
    });

    const rockTransforms: THREE.Matrix4[] = [];
    const shrubTransforms: THREE.Matrix4[] = [];
    const rockColors = [0x4b5563, 0x575e66, 0x3f4a52, 0x62605a];
    const shrubColors = [0x1f402d, 0x2a5438, 0x366039, 0x5a4a2a];
    const dummyCluster = new THREE.Object3D();

    for (let i = 0; i < 68; i++) {
      const bIdx = i % 2;
      const ang = (i / 68) * Math.PI * 2 + 0.09;
      const side: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const { p, fwd, right } = sampleBeltwayFrame(bIdx, ang);
      const distOff = 10.6 + (i % 4) * 3.4;
      const u = offsetUnit(p, right, side * distOff);
      const { lat, lon } = unitToLatLon(u);
      if (isNearRoad(lat, lon, 2.8) || isNearRoundabout(lat, lon, 2.4) || isHarborWater(lat, lon)) continue;

      const cPos = u.clone().multiplyScalar(PLANET_RADIUS - 0.14);
      let tooCloseToBuilding = false;
      for (const b of buildingArchitect.colliders) {
        if (b.pos.distanceToSquared(cPos) < (b.radius + 2.8) * (b.radius + 2.8)) {
          tooCloseToBuilding = true;
          break;
        }
      }
      if (tooCloseToBuilding) continue;

      const basis = surfaceBasis(cPos, fwd);
      dummyCluster.position.copy(cPos);
      dummyCluster.quaternion.copy(basis.quaternion);
      dummyCluster.rotateY((i * 2.13) % (Math.PI * 2));
      const sc = 0.72 + (i % 5) * 0.18;
      dummyCluster.scale.set(sc, sc * (0.82 + (i % 3) * 0.16), sc);
      dummyCluster.updateMatrix();

      if (i % 2 === 0 && rockTransforms.length < 30) {
        rockTransforms.push(dummyCluster.matrix.clone());
      } else if (shrubTransforms.length < 28) {
        shrubTransforms.push(dummyCluster.matrix.clone());
      }
    }

    if (rockClusterGeo && rockTransforms.length > 0) {
      const rockMesh = new THREE.InstancedMesh(rockClusterGeo, rockMat, rockTransforms.length);
      rockMesh.name = 'Instanced_RoadsideRocks';
      rockMesh.castShadow = false;
      rockMesh.receiveShadow = true;
      rockMesh.frustumCulled = false;
      for (let i = 0; i < rockTransforms.length; i++) {
        rockMesh.setMatrixAt(i, rockTransforms[i]);
        rockMesh.setColorAt(i, new THREE.Color(rockColors[i % rockColors.length]));
      }
      rockMesh.instanceMatrix.needsUpdate = true;
      if (rockMesh.instanceColor) rockMesh.instanceColor.needsUpdate = true;
      scene.add(rockMesh);
      reflectHiddenMeshes.push(rockMesh);
    }

    if (shrubClusterGeo && shrubTransforms.length > 0) {
      const shrubMesh = new THREE.InstancedMesh(shrubClusterGeo, shrubMat, shrubTransforms.length);
      shrubMesh.name = 'Instanced_RoadsideShrubs';
      shrubMesh.castShadow = false;
      shrubMesh.receiveShadow = true;
      shrubMesh.frustumCulled = false;
      for (let i = 0; i < shrubTransforms.length; i++) {
        shrubMesh.setMatrixAt(i, shrubTransforms[i]);
        shrubMesh.setColorAt(i, new THREE.Color(shrubColors[i % shrubColors.length]));
      }
      shrubMesh.instanceMatrix.needsUpdate = true;
      if (shrubMesh.instanceColor) shrubMesh.instanceColor.needsUpdate = true;
      scene.add(shrubMesh);
      reflectHiddenMeshes.push(shrubMesh);
    }
  }

  // Collect scenic boulder placement transforms (rendered via 1 InstancedMesh draw call once loaded)
  const boulderPlacements: Array<{ matrix: THREE.Matrix4 }> = [];
  {
    const tmpDummy = new THREE.Object3D();
    for (let i = 0; i < 18; i++) {
      const bIdx = i % 2;
      const ang = (i / 18) * Math.PI * 2 + 0.19;
      const side: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const { p, fwd, right } = sampleBeltwayFrame(bIdx, ang);
      const u = offsetUnit(p, right, side * (11.5 + (i % 3) * 3.2));
      const { lat, lon } = unitToLatLon(u);
      if (isNearRoad(lat, lon, 3.6) || isNearRoundabout(lat, lon, 2.5)) continue;
      const bPos = u.clone().multiplyScalar(PLANET_RADIUS - 0.12);
      const basis = surfaceBasis(bPos, fwd);
      tmpDummy.position.copy(bPos);
      tmpDummy.quaternion.copy(basis.quaternion);
      tmpDummy.rotateY((i * 1.9) % (Math.PI * 2));
      const sc = 0.72 + (i % 4) * 0.28;
      tmpDummy.scale.set(sc, sc * (0.85 + (i % 3) * 0.18), sc * 0.94);
      tmpDummy.updateMatrix();
      boulderPlacements.push({ matrix: tmpDummy.matrix.clone() });
    }
  }

  // Guard stats available for diagnostics if needed (kept tree-shake clean)
  void buildingsPlaced;
  void buildingsNudged;
  void buildingsRemoved;

  const allBuildings: StaticBuildingCollider[] = [...buildingArchitect.colliders, ...buildings];

  const extractSubMeshes = (root: THREE.Object3D): Array<{ name: string; geo: THREE.BufferGeometry; mat: THREE.Material; localMat: THREE.Matrix4 }> => {
    root.updateMatrixWorld(true);
    const invRoot = root.matrixWorld.clone().invert();
    const out: Array<{ name: string; geo: THREE.BufferGeometry; mat: THREE.Material; localMat: THREE.Matrix4 }> = [];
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
  };

  const syncInstancedProps = (): void => {
    for (const b of instancedBindings) {
      let dirty = false;
      for (let i = 0; i < b.proxies.length; i++) {
        const proxy = b.proxies[i];
        const vis = proxy.visible ? 1 : 0;
        const base = i * 3;
        const px = proxy.position.x;
        const py = proxy.position.y;
        const pz = proxy.position.z;
        if (
          b.prevVis[i] === vis &&
          (vis === 0 || (b.prevPos[base] === px && b.prevPos[base + 1] === py && b.prevPos[base + 2] === pz))
        ) {
          continue;
        }
        b.prevVis[i] = vis;
        b.prevPos[base] = px;
        b.prevPos[base + 1] = py;
        b.prevPos[base + 2] = pz;
        dirty = true;
        if (vis === 0) {
          b.mesh.setMatrixAt(i, zeroScaleMat);
        } else {
          proxy.updateMatrix();
          tmpInstMat.multiplyMatrices(proxy.matrix, b.subLocalMatrix);
          b.mesh.setMatrixAt(i, tmpInstMat);
        }
      }
      if (dirty) {
        b.mesh.instanceMatrix.needsUpdate = true;
      }
    }
  };

  const loadWorldProps = async (): Promise<void> => {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(versionedAssetUrl('/assets/models/world_props.glb'));
      const byName = new Map<string, THREE.Object3D>();
      for (const child of gltf.scene.children) {
        byName.set(child.name, child);
      }

      // 1. Repeated destructible props -> InstancedMesh (shared geo+mat, zero castShadow overhead!)
      const instancedNames: Array<[keyof typeof instancedSlots, string, boolean]> = [
        ['streetlight', 'PropStreetlamp', false],
        ['hydrant', 'PropHydrant', false],
        ['mailbox', 'PropMailbox', false],
        ['dumpster', 'PropDumpster', true],
      ];
      for (const [slotKey, nodeName, receiveSh] of instancedNames) {
        const node = byName.get(nodeName);
        const slots = instancedSlots[slotKey];
        if (!node || slots.length === 0) continue;
        const subs = extractSubMeshes(node);
        if (subs.length === 0) continue;
        const proxies = slots.map((s) => s.proxy);
        for (const s of slots) s.fallback.visible = false;
        for (const sub of subs) {
          const isStreetlampBulb =
            slotKey === 'streetlight' &&
            (/(bulb|glow|lens|glass|globe|fixture|emissive)/i.test(sub.name) ||
              ((sub.mat as THREE.MeshStandardMaterial).isMeshStandardMaterial &&
                ((sub.mat as THREE.MeshStandardMaterial).emissive?.r > 0.08 ||
                  (sub.mat as THREE.MeshStandardMaterial).emissive?.g > 0.08)));
          const im = new THREE.InstancedMesh(
            sub.geo,
            isStreetlampBulb ? matStreetlampGlow : sub.mat,
            proxies.length,
          );
          im.name = `Instanced_${sub.name}`;
          im.castShadow = false;
          im.receiveShadow = isStreetlampBulb ? false : receiveSh;
          im.frustumCulled = false;
          scene.add(im);
          if (slotKey === 'hydrant' || slotKey === 'mailbox' || slotKey === 'dumpster') {
            reflectHiddenMeshes.push(im);
          }
          const prevVis = new Uint8Array(proxies.length);
          prevVis.fill(255);
          instancedBindings.push({
            mesh: im,
            proxies,
            subLocalMatrix: sub.localMat,
            prevVis,
            prevPos: new Float32Array(proxies.length * 3),
          });
        }
      }
      syncInstancedProps();

      // 2. Scenic boulders -> single InstancedMesh draw call
      const boulderNode = byName.get('PropBoulder');
      if (boulderNode && boulderPlacements.length > 0) {
        const subs = extractSubMeshes(boulderNode);
        if (subs.length > 0) {
          const sub = subs[0];
          const im = new THREE.InstancedMesh(sub.geo, sub.mat, boulderPlacements.length);
          im.name = 'Instanced_PropBoulder';
          im.castShadow = false;
          im.receiveShadow = true;
          im.frustumCulled = false;
          for (let i = 0; i < boulderPlacements.length; i++) {
            tmpInstMat.multiplyMatrices(boulderPlacements[i].matrix, sub.localMat);
            im.setMatrixAt(i, tmpInstMat);
          }
          im.instanceMatrix.needsUpdate = true;
          scene.add(im);
          reflectHiddenMeshes.push(im);
        }
      }

      // 3. Destructible Gas Pumps (4 OPE! & GO pumps + 3 opposite-side pumps, shared geo+mat)
      const pumpNode = byName.get('PropGasPump');
      if (pumpNode) {
        const subs = extractSubMeshes(pumpNode);
        for (const slot of gasPumpSlots) {
          slot.fallback.visible = false;
          const holder = new THREE.Group();
          for (const sub of subs) {
            const m = new THREE.Mesh(sub.geo, sub.mat);
            m.applyMatrix4(sub.localMat);
            m.castShadow = false;
            m.receiveShadow = true;
            holder.add(m);
          }
          slot.proxy.add(holder);
        }
      }

      // 4. Hero OPE! & GO Gas Canopy (pillars stationary, roof+lights in pivoting CanopyCollapse rig!)
      const canopyNode = byName.get('PropGasCanopy');
      if (canopyNode && canopyAnchorGroup) {
        if (canopyFallback) canopyFallback.visible = false;
        const subs = extractSubMeshes(canopyNode);
        const root = new THREE.Group();
        const restRoofY = 4.6;
        const roofPivot = new THREE.Group();
        roofPivot.position.set(0, restRoofY, 0);
        for (const sub of subs) {
          const m = new THREE.Mesh(sub.geo, sub.mat);
          m.applyMatrix4(sub.localMat);
          const isRoofPart = sub.name.includes('Roof') || sub.name.includes('Lights');
          if (isRoofPart) {
            m.position.y -= restRoofY;
            m.castShadow = sub.name.includes('Roof');
            m.receiveShadow = true;
            roofPivot.add(m);
          } else {
            m.castShadow = false;
            m.receiveShadow = true;
            root.add(m);
          }
        }
        root.add(roofPivot);
        canopyAnchorGroup.add(root);
        canopyRig = {
          root,
          roofPivot,
          restRoofY,
          pumpPositions: stationCanopyPumps,
          pos: canopyPos,
          right: canopyRight,
          forward: canopyForward,
          rampCooldown: 0,
        };
      }

      // 5. Hero Farm Clusters (PropBarn + PropSilo)
      const barnNode = byName.get('PropBarn');
      const siloNode = byName.get('PropSilo');
      if (barnNode) {
        const barnSubs = extractSubMeshes(barnNode);
        const siloSubs = siloNode ? extractSubMeshes(siloNode) : [];
        for (const slot of barnSlots) {
          slot.fallback.visible = false;
          for (const sub of barnSubs) {
            const m = new THREE.Mesh(sub.geo, sub.mat);
            m.applyMatrix4(sub.localMat);
            m.castShadow = sub.name.includes('Timber');
            m.receiveShadow = true;
            slot.group.add(m);
          }
          if (siloSubs.length > 0) {
            slot.siloFallback.visible = false;
            for (const sub of siloSubs) {
              const m = new THREE.Mesh(sub.geo, sub.mat);
              m.applyMatrix4(sub.localMat);
              m.castShadow = false;
              m.receiveShadow = true;
              slot.siloPivot.add(m);
            }
          }
        }
      }

      // 6. Hero Coastal Lighthouse at Harbor Bay headland
      const lhNode = byName.get('PropLighthouse');
      if (lhNode && lighthouseRig) {
        lighthouseRig.fallback.visible = false;
        const subs = extractSubMeshes(lhNode);
        for (const sub of subs) {
          let mat = sub.mat;
          if (sub.name.includes('Beacon') && (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
            lighthouseBeaconMat = (mat as THREE.MeshStandardMaterial).clone();
            mat = lighthouseBeaconMat;
          }
          const m = new THREE.Mesh(sub.geo, mat);
          m.applyMatrix4(sub.localMat);
          m.castShadow = sub.name.includes('Tower');
          m.receiveShadow = true;
          lighthouseRig.pivot.add(m);
        }
      }
    } catch (err) {
      // Graceful fallback keeps procedural meshes visible if GLB is unavailable
      console.warn('DistrictSpawner: world_props.glb unavailable, keeping procedural props', err);
    }
  };

  return {
    buildings: allBuildings,
    repairBays,
    ramps,
    streetlampPositions,
    buildingArchitect,
    treeForest,
    utilityPoles,
    loadWorldProps,
    getCanopyRig: () => canopyRig,
    getWaterTowerRig: () => waterTowerRig,
    getBridgeGantryRig: () => bridgeGantryRig,
    getLighthouseRig: () => lighthouseRig,
    getSiloRigs: () => siloRigs,
    getBillboardRigs: () => billboardRigs,
    getContainerStackRigs: () => containerStackRigs,
    updateAnimatedProps: (timeSec: number) => {
      cloudRing.rotation.y = timeSec * 0.014;
      cloudRing.rotation.z = 0.20 + Math.sin(timeSec * 0.07) * 0.025;
      const pulse = Math.sin(timeSec * 8.5) > 0 ? 6.5 : 0.4;
      for (const bm of flashingBeacons) {
        bm.emissiveIntensity = pulse;
      }
      const bayPulse = 2.0 + 1.4 * Math.sin(timeSec * 5.0);
      for (const bay of repairBays) {
        bay.beaconMat.emissiveIntensity = bay.cooldown > 0 ? 0.15 : bayPulse;
        bay.beaconMat.color.setHex(bay.cooldown > 0 ? 0x475569 : 0x2dd4bf);
      }
      if (lighthouseBeaconMat) {
        lighthouseBeaconMat.emissiveIntensity = 1.6 + 2.4 * (0.5 + 0.5 * Math.sin(timeSec * 2.6));
      }
    },
    updateVisibility: (truckPos: THREE.Vector3) => {
      const limSq = 92 * 92;
      for (const s of scenicGroups) {
        s.obj.visible = s.pos.distanceToSquared(truckPos) < limSq;
      }
      syncInstancedProps();
    },
    setReflectorPass: (inReflector: boolean) => {
      const vis = !inReflector;
      for (const obj of reflectHiddenMeshes) {
        obj.visible = vis;
      }
    },
    setGraphicsQuality: (quality: 'classic' | 'ultra') => {
      // In Ultra mode, the sky dome renders volumetric FBM clouds + zenith stars,
      // so hide the low-poly orbiting polygon cloud puffs for a clean photographic sky.
      cloudRing.visible = quality !== 'ultra';
    },
  };
}
