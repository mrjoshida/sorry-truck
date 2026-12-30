import * as THREE from 'three';
import type { GraphicsQuality } from '@sorry-truck/shared/core/GraphicsQuality';
import {
  PLANET_RADIUS,
  greatCircleDistance,
  surfacePoint,
  surfaceTransformMatrix,
} from './PlanetMath';
import {
  ROUNDABOUT_OUTER_RADIUS,
  getRoundaboutCenters,
  getScenicBeltwayPoint,
  isNearRoad,
} from './RoadNetwork';

export type TreeSpecies = 'oak' | 'pine' | 'birch';

export type TreeImpactKind = 'none' | 'slow' | 'fell';

export interface TreeHitEvent {
  pos: THREE.Vector3;
  up: THREE.Vector3;
  dollars: number;
  label: string;
  felled: boolean;
}

export interface TreePlacement {
  lat: number;
  lon: number;
  scale: number;
  heading: number;
  species: TreeSpecies;
  inPlaza: boolean;
}

export interface TreeSpeciesSpec {
  dollars: number;
  label: string;
  bumpLabel: string;
  trunkRadius: number;
  stumpFactor: number;
  leafColors: readonly [number, number, number];
}

export const TREE_FELL_SPEED = 11.0;
export const TREE_SLOW_MAX_ALT = 3.5;
export const TREE_FELL_MAX_ALT = 4.5;
export const TREE_CULL_DIST_SQ = 104 * 104;
export const TREE_REGROW_DELAY = 18.0;
export const TREE_REGROW_MIN_GC_DIST = 75.0;
export const TREE_GRAVITY = 24.0;
export const MAX_FALLING_TREES = 14;
export const TRUCK_COLLISION_RADIUS = 2.0;
export const TARGET_TREE_COUNT = 240;

const FALL_DURATION = 4.2;
const FALL_FADE_START = 3.55;
const SHUDDER_DURATION = 0.65;
const BUMP_COOLDOWN = 0.55;
const MAX_PARTICLES = 320;
const SPLINTER_COLORS: readonly [number, number, number] = [0xc9a06a, 0xa87643, 0x6f4a2a];

// Harbor Bay exclusion center matching PlanetBuilder.ts (keep trees out of cove water)
const HARBOR_COS_LAT = Math.cos(-0.62);
const HARBOR_SIN_LAT = Math.sin(-0.62);
const HARBOR_COS_LON = Math.cos(-1.04);
const HARBOR_SIN_LON = Math.sin(-1.04);
const HARBOR_WATER_EXCLUDE_COS = Math.cos(0.205);

export const TREE_SPECIES_SPECS: Record<TreeSpecies, TreeSpeciesSpec> = {
  oak: {
    dollars: 2500,
    label: 'TIMBER!!',
    bumpLabel: 'OAK BUMP',
    trunkRadius: 0.72,
    stumpFactor: 1.0,
    leafColors: [0xb84a24, 0xd4692a, 0x993a1d],
  },
  pine: {
    dollars: 3200,
    label: 'PINE CRUSHED!',
    bumpLabel: 'PINE BUMP',
    trunkRadius: 0.68,
    stumpFactor: 0.94,
    leafColors: [0x1a3d2b, 0x245238, 0x2e6344],
  },
  birch: {
    dollars: 2800,
    label: 'BIRCH SNAPPED!',
    bumpLabel: 'BIRCH BUMP',
    trunkRadius: 0.56,
    stumpFactor: 0.8,
    leafColors: [0xd99b2c, 0xc78422, 0xd4692a],
  },
};

function wrapLonDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

/**
 * Pure classification helper for truck-vs-tree impacts on the tangent plane.
 * Returns `'fell'` at or above `TREE_FELL_SPEED` (11 m/s), `'slow'` below that
 * when overlapping `radius`, and `'none'` outside `radius`.
 */
export function classifyTreeImpact(
  speed: number,
  radius: number,
  distSq: number,
): TreeImpactKind {
  if (!Number.isFinite(speed) || !Number.isFinite(radius) || !Number.isFinite(distSq)) {
    return 'none';
  }
  if (radius <= 0 || distSq >= radius * radius) {
    return 'none';
  }
  return speed >= TREE_FELL_SPEED ? 'fell' : 'slow';
}

/** Pure regrowth eligibility check matching `18s` delay and `> 75m` great-circle distance. */
export function canTreeRegrow(timerSec: number, greatCircleDist: number): boolean {
  return timerSec >= TREE_REGROW_DELAY && greatCircleDist > TREE_REGROW_MIN_GC_DIST;
}

/** Pure scoring/label lookup for felled vs low-speed tree impacts. */
export function getTreeHitSpec(
  species: TreeSpecies,
  felled: boolean,
): { dollars: number; label: string } {
  const spec = TREE_SPECIES_SPECS[species];
  return felled
    ? { dollars: spec.dollars, label: spec.label }
    : { dollars: 0, label: spec.bumpLabel };
}

/**
 * Exclusion zones derived from `DistrictSpawner.ts` so trees stay clear of
 * roads, gas stations, roadside diner, downtown storefronts, water tower,
 * suburban houses, repair bays, stunt ramps, billboards, and bridge piers.
 */
export function isExcludedTreeSpot(lat: number, lon: number, gasLon = 0.62): boolean {
  // True 3D spherical highways, scenic meandering beltways, and paved roundabouts
  if (isNearRoad(lat, lon, 7.5)) return true;

  // Keep Harbor Bay cove water clear of floating trees
  const cosLat = Math.cos(lat);
  const ux = cosLat * Math.cos(lon);
  const uy = Math.sin(lat);
  const uz = cosLat * Math.sin(lon);
  const hDot =
    ux * (HARBOR_COS_LAT * HARBOR_COS_LON) +
    uy * HARBOR_SIN_LAT +
    uz * (HARBOR_COS_LAT * HARBOR_SIN_LON);
  if (hDot > HARBOR_WATER_EXCLUDE_COS) return true;

  // Primary gas station & canopy
  if (Math.abs(lat - 0.16) < 0.16 && wrapLonDiff(lon, gasLon) < 0.19) return true;

  // 24HR roadside diner across from primary gas station
  if (Math.abs(lat + 0.19) < 0.1 && wrapLonDiff(lon, gasLon - 0.04) < 0.14) return true;

  // Secondary gas station
  if (Math.abs(lat + 0.2) < 0.12 && wrapLonDiff(lon, -1.8) < 0.14) return true;

  // Downtown Main Street footprint & Water Tower
  if (lon > 1.38 && lon < 2.82 && Math.abs(lat) < 0.27) return true;
  if (Math.hypot(lat - 0.32, wrapLonDiff(lon, 2.15)) < 0.11) return true;

  // Suburban cul-de-sac houses
  if (lat > 0.34 && lat < 1.36 && Math.abs(lon) < 0.31) return true;

  // Bridge footprint around Harbor Bay
  if (Math.abs(lat) < 0.19 && wrapLonDiff(lon, -0.78) < 0.12) return true;

  // Drive-thru repair bays: (0.082, 2.95) and (-0.082, -0.35)
  if (Math.hypot(lat - 0.082, wrapLonDiff(lon, 2.95)) < 0.12) return true;
  if (Math.hypot(lat + 0.082, wrapLonDiff(lon, -0.35)) < 0.12) return true;

  // Yellow/black stunt jump ramps: (-0.032, -0.58) and (0.032, 1.92)
  if (Math.hypot(lat + 0.032, wrapLonDiff(lon, -0.58)) < 0.12) return true;
  if (Math.hypot(lat - 0.032, wrapLonDiff(lon, 1.92)) < 0.12) return true;

  // Highway billboards
  const billboards: ReadonlyArray<readonly [number, number]> = [
    [0.135, 0.26],
    [-0.14, 1.15],
    [0.14, -1.15],
    [-0.14, 2.45],
    [0.14, -2.25],
  ];
  for (const [bLat, bLon] of billboards) {
    if (Math.hypot(lat - bLat, wrapLonDiff(lon, bLon)) < 0.085) return true;
  }

  return false;
}

/**
 * Deterministic placement generator for 240 stylized PNW trees across Small Earth in
 * organic non-grid groves: the 12-tree Copper Maple Plaza flanking `lon ~ -2.55`,
 * dense Douglas Fir groves hugging Ridgeway meanders, Golden Aspen & fir stands
 * framing Harbor Bay, the 4 paved roundabouts, coastal switchbacks, and upland hills.
 */
export function generateTreePlacements(gasLon = 0.62): TreePlacement[] {
  const placements: TreePlacement[] = [];
  const placedPositions: THREE.Vector3[] = [];
  const minSpacing = 9.8;

  const tryAdd = (
    lat: number,
    lon: number,
    scale: number,
    heading: number,
    species: TreeSpecies,
    inPlaza: boolean,
    checkSpacing = true,
  ): boolean => {
    if (lat < -1.42 || lat > 1.42) return false;
    let wrappedLon = lon;
    while (wrappedLon > Math.PI) wrappedLon -= Math.PI * 2;
    while (wrappedLon < -Math.PI) wrappedLon += Math.PI * 2;
    if (isExcludedTreeSpot(lat, wrappedLon, gasLon)) return false;
    const pos = surfacePoint(lat, wrappedLon, 0);
    if (checkSpacing) {
      for (const other of placedPositions) {
        if (greatCircleDistance(pos, other) < minSpacing) return false;
      }
    }
    placedPositions.push(pos);
    placements.push({ lat, lon: wrappedLon, scale, heading, species, inPlaza });
    return true;
  };

  // Oak / Copper Maple Plaza flanking the highway near lon ~ -2.55 (skipping north billboard at -2.25)
  const plazaNorthLons = [-2.58, -2.47, -2.36, -2.14, -2.03, -1.92];
  const plazaSouthLons = [-2.55, -2.44, -2.33, -2.22, -2.11, -2.0];
  plazaNorthLons.forEach((lon, k) => {
    tryAdd(0.168, lon, 1.18 + (k % 2) * 0.1, k * 1.17 + 0.4, 'oak', true, false);
  });
  plazaSouthLons.forEach((lon, k) => {
    tryAdd(-0.168, lon, 1.12 + ((k + 1) % 2) * 0.1, k * 1.31 + 1.1, 'oak', true, false);
  });

  // Helper to convert unit-sphere vector offset cleanly into (lat, lon)
  const tryAddUnitOffset = (
    center: THREE.Vector3,
    perp: THREE.Vector3,
    tangent: THREE.Vector3,
    offPerpM: number,
    offTanM: number,
    scale: number,
    heading: number,
    species: TreeSpecies,
  ): boolean => {
    const p = center
      .clone()
      .addScaledVector(perp, offPerpM / PLANET_RADIUS)
      .addScaledVector(tangent, offTanM / PLANET_RADIUS)
      .normalize();
    const lat = Math.asin(Math.max(-1, Math.min(1, p.y)));
    const lon = Math.atan2(p.z, p.x);
    return tryAdd(lat, lon, scale, heading, species, false, true);
  };

  // 1) Dense PNW Douglas Fir groves flanking the Ridgeway meanders (beltway 0)
  const ridgeAnchors = [0.22, 0.58, 0.96, 1.48, 1.88, 2.28, 2.68, 3.35, 3.74, 4.18, 4.62, 5.18, 5.62, 6.02];
  ridgeAnchors.forEach((angle, gIdx) => {
    const p = getScenicBeltwayPoint(0, angle);
    const pNext = getScenicBeltwayPoint(0, angle + 0.02);
    const tan = pNext.clone().sub(p).normalize();
    const perp = p.clone().cross(tan).normalize();
    const side = gIdx % 2 === 0 ? 1 : -1;
    for (let k = 0; k < 6 && placements.length < TARGET_TREE_COUNT; k++) {
      const band = k % 3;
      const offPerp = side * (16.0 + band * 10.2 + hashFloat(gIdx * 13 + k) * 3.8);
      const offTan = ((k >> 1) - 0.5) * 12.2 + (hashFloat(gIdx * 7 + k * 3) - 0.5) * 3.4;
      const sp: TreeSpecies = k === 5 && gIdx % 2 === 0 ? 'oak' : k === 4 && gIdx % 3 === 1 ? 'birch' : 'pine';
      const scale = 0.92 + hashFloat(gIdx * 19 + k * 5) * 0.42;
      tryAddUnitOffset(p, perp, tan, offPerp, offTan, scale, k * 1.47 + gIdx, sp);
    }
  });

  // 2) Golden Aspen & Douglas Fir stands framing Harbor Bay (-0.62, -1.04)
  const harborCenter = surfacePoint(-0.62, -1.04, 0).normalize();
  const harborEast = new THREE.Vector3(-harborCenter.z, 0, harborCenter.x).normalize();
  const harborNorth = new THREE.Vector3().crossVectors(harborEast, harborCenter).normalize();
  for (let i = 0; i < 28 && placements.length < TARGET_TREE_COUNT; i++) {
    const ring = i < 14 ? 0 : 1;
    const az = ((i % 14) / 14) * Math.PI * 2 + ring * 0.24 + hashFloat(i * 11.3) * 0.22;
    const radM = 28 + ring * 13 + hashFloat(i * 17.7) * 7.5;
    const offE = Math.cos(az) * radM;
    const offN = Math.sin(az) * radM;
    const sp: TreeSpecies = i % 3 === 0 ? 'pine' : i % 3 === 1 ? 'birch' : 'oak';
    tryAddUnitOffset(
      harborCenter,
      harborEast,
      harborNorth,
      offE,
      offN,
      0.92 + (i % 4) * 0.09,
      i * 1.29,
      sp,
    );
  }

  // 3) Copper Maple & Golden Aspen framing the 4 paved roundabouts
  const roundabouts = getRoundaboutCenters();
  roundabouts.forEach((rb, rIdx) => {
    const east = new THREE.Vector3(-rb.z, 0, rb.x).normalize();
    const north = new THREE.Vector3(0, 1, 0);
    for (let k = 0; k < 8 && placements.length < TARGET_TREE_COUNT; k++) {
      const az = (k / 8) * Math.PI * 2 + rIdx * 0.42 + 0.36;
      const distM = ROUNDABOUT_OUTER_RADIUS + 10.6 + (k % 2) * 7.4;
      const sp: TreeSpecies = k % 3 === 0 ? 'oak' : k % 3 === 1 ? 'birch' : 'pine';
      tryAddUnitOffset(
        rb,
        east,
        north,
        Math.cos(az) * distM,
        Math.sin(az) * distM,
        0.96 + hashFloat(rIdx * 23 + k) * 0.3,
        az + rIdx,
        sp,
      );
    }
  });

  // 4) Coastal Switchback organic groves (beltway 1)
  const coastalAnchors = [0.28, 0.72, 1.18, 1.62, 2.08, 2.52, 3.12, 3.68, 4.18, 4.68, 5.18, 5.72];
  coastalAnchors.forEach((angle, cIdx) => {
    const p = getScenicBeltwayPoint(1, angle);
    const pNext = getScenicBeltwayPoint(1, angle + 0.02);
    const tan = pNext.clone().sub(p).normalize();
    const perp = p.clone().cross(tan).normalize();
    const side = cIdx % 2 === 0 ? -1 : 1;
    for (let k = 0; k < 5 && placements.length < TARGET_TREE_COUNT; k++) {
      const offPerp = side * (16.5 + (k % 3) * 9.8);
      const offTan = ((k >> 1) - 0.5) * 12.6 + (hashFloat(cIdx * 9 + k) - 0.5) * 3.0;
      const sp: TreeSpecies = k % 3 === 0 ? 'pine' : k % 3 === 1 ? 'oak' : 'birch';
      tryAddUnitOffset(
        p,
        perp,
        tan,
        offPerp,
        offTan,
        0.9 + hashFloat(cIdx * 15 + k) * 0.38,
        cIdx * 1.1 + k * 2.1,
        sp,
      );
    }
  });

  // 5) Scenic equatorial highway flanking groves (skipping towns/ramps/gas via isExcludedTreeSpot)
  for (let i = 0; i < 36 && placements.length < TARGET_TREE_COUNT; i++) {
    const lon = (i / 36) * Math.PI * 2 - Math.PI;
    const side = i % 2 === 0 ? 1 : -1;
    const lat = side * (0.165 + hashFloat(i * 8.1) * 0.14);
    const sp: TreeSpecies = i % 3 === 0 ? 'pine' : i % 3 === 1 ? 'oak' : 'birch';
    tryAdd(lat, lon, 0.92 + (i % 4) * 0.095, i * 1.61, sp, false, true);
  }

  // 6) Organic golden-angle upland/meadow fill across both hemispheres up to 240 trees
  const scatterCycle: readonly TreeSpecies[] = ['pine', 'oak', 'birch', 'pine', 'oak', 'birch'];
  for (let i = 0; i < 1600 && placements.length < TARGET_TREE_COUNT; i++) {
    const lon =
      ((((i * 2.3999632) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
    const jitter = (hashFloat(i * 5.3 + 2.1) - 0.5) * 0.14;
    const lat = ((((i * 37 + 19) % 100) / 100) - 0.5) * 2.48 + jitter;
    const species = scatterCycle[i % scatterCycle.length];
    const baseScale = species === 'pine' ? 0.94 : species === 'birch' ? 0.9 : 0.88;
    const scale = baseScale + (i % 5) * 0.09;
    const heading = (i * 1.73) % (Math.PI * 2);
    tryAdd(lat, lon, scale, heading, species, false, true);
  }

  return placements;
}

function hashFloat(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Merge non-indexed BufferGeometries with matching attributes (position, normal, uv, optional color). */
function mergePartGeometries(
  parts: THREE.BufferGeometry[],
  withColor: boolean,
): THREE.BufferGeometry {
  const normalized = parts.map((raw) => {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      const count = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    return g;
  });

  let totalVerts = 0;
  for (const g of normalized) totalVerts += g.getAttribute('position').count;

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const col = withColor ? new Float32Array(totalVerts * 3) : null;

  let offset = 0;
  for (const g of normalized) {
    const pAttr = g.getAttribute('position') as THREE.BufferAttribute;
    const nAttr = g.getAttribute('normal') as THREE.BufferAttribute;
    const uAttr = g.getAttribute('uv') as THREE.BufferAttribute;
    const cAttr = withColor ? (g.getAttribute('color') as THREE.BufferAttribute | undefined) : undefined;
    const count = pAttr.count;

    for (let i = 0; i < count; i++) {
      const i3 = (offset + i) * 3;
      const i2 = (offset + i) * 2;
      pos[i3] = pAttr.getX(i);
      pos[i3 + 1] = pAttr.getY(i);
      pos[i3 + 2] = pAttr.getZ(i);
      norm[i3] = nAttr.getX(i);
      norm[i3 + 1] = nAttr.getY(i);
      norm[i3 + 2] = nAttr.getZ(i);
      uv[i2] = uAttr.getX(i);
      uv[i2 + 1] = uAttr.getY(i);
      if (col) {
        if (cAttr) {
          col[i3] = cAttr.getX(i);
          col[i3 + 1] = cAttr.getY(i);
          col[i3 + 2] = cAttr.getZ(i);
        } else {
          col[i3] = 1;
          col[i3 + 1] = 1;
          col[i3 + 2] = 1;
        }
      }
    }
    offset += count;
    g.dispose();
  }

  for (const raw of parts) raw.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) merged.setAttribute('color', new THREE.BufferAttribute(col, 3));
  merged.computeBoundingSphere();
  return merged;
}

function paintVertexColors(
  geo: THREE.BufferGeometry,
  colorFn: (x: number, y: number, z: number, ny: number, idx: number) => THREE.Color,
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const norm = g.getAttribute('normal') as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const c = colorFn(pos.getX(i), pos.getY(i), pos.getZ(i), norm.getY(i), i);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

function jitterGeometry(
  geo: THREE.BufferGeometry,
  amountX: number,
  amountY: number,
  amountZ: number,
  seed: number,
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // Position-based hash keeps coincident seam vertices strictly sealed
    const key = Math.round(x * 100) * 19.1 + Math.round(y * 100) * 43.7 + Math.round(z * 100) * 71.3 + seed;
    const jx = (hashFloat(key) - 0.5) * 2 * amountX;
    const jy = (hashFloat(key + 17.3) - 0.5) * 2 * amountY;
    const jz = (hashFloat(key + 39.9) - 0.5) * 2 * amountZ;
    pos.setXYZ(i, x + jx, y + jy, z + jz);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function createLimb(
  rTop: number,
  rBot: number,
  length: number,
  radialSegments: number,
  tiltZ: number,
  yawY: number,
  tx: number,
  ty: number,
  tz: number,
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBot, length, radialSegments, 1);
  g.translate(0, length * 0.5, 0);
  g.rotateZ(tiltZ);
  g.rotateY(yawY);
  g.translate(tx, ty, tz);
  return g;
}

/** Shared flared bark stump + pale jagged splinter wood top cap (vertex colored). */
function buildJaggedStumpGeometry(): THREE.BufferGeometry {
  const segs = 10;
  const topY = (idx: number): number => {
    const k = ((idx % segs) + segs) % segs;
    return 0.5 + (k % 2 === 0 ? 0.11 : 0.02) + hashFloat(k * 9.7 + 1.3) * 0.06;
  };

  const outer = new THREE.CylinderGeometry(0.35, 0.58, 0.72, segs, 2, true);
  outer.translate(0, 0.21, 0); // bottom -0.15, top ~0.57
  const oPos = outer.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < oPos.count; i++) {
    const x = oPos.getX(i);
    const y = oPos.getY(i);
    const z = oPos.getZ(i);
    const angle = Math.atan2(z, x);
    const segIdx = Math.round(((angle + Math.PI) / (Math.PI * 2)) * segs) % segs;
    if (y > 0.45) {
      oPos.setY(i, topY(segIdx));
    } else if (y < 0.05) {
      const buttress = 1.0 + 0.18 * Math.max(0, Math.cos(angle * 5));
      oPos.setXYZ(i, x * buttress, y, z * buttress);
    }
  }
  outer.computeVertexNormals();
  const outerColored = paintVertexColors(outer, (_x, y, _z, _ny, idx) => {
    const shade = 0.86 + hashFloat(idx * 0.37) * 0.18;
    const c = new THREE.Color(y > 0.36 ? 0x3e2d21 : 0x2a1f17);
    return c.multiplyScalar(shade);
  });

  // Inner pale wood ring + jagged splinter cap (hidden inside intact upper trunk)
  const capPositions: number[] = [];
  const capNormals: number[] = [];
  const capUvs: number[] = [];
  const capColors: number[] = [];
  const heartR = 0.295;
  const barkTopR = 0.35;
  const cHeart = new THREE.Color(0xc9a06a);
  const cRing = new THREE.Color(0x9a6d42);
  const cRimBark = new THREE.Color(0x3b2a1e);

  const pushTri = (
    ax: number, ay: number, az: number, ca: THREE.Color,
    bx: number, by: number, bz: number, cb: THREE.Color,
    cx: number, cy: number, cz: number, cc: THREE.Color,
  ) => {
    capPositions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    capUvs.push(0.5, 0.5, 0.2, 0.8, 0.8, 0.8);
    capColors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    capNormals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  };

  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const y0 = topY(i);
    const y1 = topY(i + 1);
    const ix0 = Math.cos(a0) * heartR;
    const iz0 = Math.sin(a0) * heartR;
    const ix1 = Math.cos(a1) * heartR;
    const iz1 = Math.sin(a1) * heartR;
    const ox0 = Math.cos(a0) * barkTopR;
    const oz0 = Math.sin(a0) * barkTopR;
    const ox1 = Math.cos(a1) * barkTopR;
    const oz1 = Math.sin(a1) * barkTopR;
    // Outward +Y winding: (center, i+1, i)
    pushTri(0, 0.53, 0, cHeart, ix1, y1, iz1, cRing, ix0, y0, iz0, cRing);
    pushTri(ix0, y0, iz0, cRimBark, ix1, y1, iz1, cRimBark, ox1, y1, oz1, cRimBark);
    pushTri(ix0, y0, iz0, cRimBark, ox1, y1, oz1, cRimBark, ox0, y0, oz0, cRimBark);
  }

  const capGeo = new THREE.BufferGeometry();
  capGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(capPositions), 3));
  capGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(capNormals), 3));
  capGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(capUvs), 2));
  capGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(capColors), 3));

  return mergePartGeometries([outerColored, capGeo], true);
}

/** Winter Oak upper bark: gnarled tapered trunk + 3 angled forked limbs + 2 twigs. */
function buildOakBarkGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.24, 0.39, 4.45, 8, 5);
  trunk.translate(0, 2.225 + 0.44, 0);
  const tPos = trunk.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < tPos.count; i++) {
    const y = tPos.getY(i);
    const t = Math.max(0, (y - 0.44) / 4.45);
    const ramp = t * t;
    const bendX = Math.sin(t * Math.PI * 1.15) * 0.24 * ramp;
    const bendZ = Math.sin(t * Math.PI * 0.9) * 0.16 * ramp;
    tPos.setXYZ(i, tPos.getX(i) + bendX, y, tPos.getZ(i) + bendZ);
  }
  trunk.computeVertexNormals();

  const limbs = [
    trunk,
    // 3 primary angled forked limbs
    createLimb(0.11, 0.22, 3.1, 6, 0.68, 0.2, 0.16, 3.35, 0.02),
    createLimb(0.1, 0.2, 2.9, 6, -0.62, 2.15, -0.06, 3.7, 0.08),
    createLimb(0.09, 0.18, 2.65, 6, 0.56, 4.2, -0.02, 4.15, -0.1),
    // 2 fine secondary twigs
    createLimb(0.05, 0.1, 1.55, 5, 1.05, 0.9, 1.08, 4.65, 0.18),
    createLimb(0.05, 0.09, 1.4, 5, -0.95, 3.0, -0.78, 4.9, 0.52),
  ];
  return mergePartGeometries(limbs, false);
}

/** Winter Oak layered asymmetric organic foliage clusters (autumn russet + olive). */
function buildOakFoliageGeometry(): THREE.BufferGeometry {
  const specs: ReadonlyArray<[number, number, number, number, number, number, number]> = [
    // [radius, tx, ty, tz, sx, sy, sz]
    [1.82, 0.15, 5.95, -0.08, 1.18, 0.72, 1.05],
    [1.46, 1.75, 5.35, 0.35, 1.12, 0.66, 0.95],
    [1.36, -1.25, 5.6, 0.78, 1.05, 0.68, 1.02],
    [1.28, -0.65, 5.45, -1.25, 1.1, 0.64, 0.96],
    [1.15, 0.85, 6.72, 0.55, 1.08, 0.6, 0.98],
    [1.02, -0.55, 6.45, 0.25, 1.0, 0.62, 0.92],
    [0.92, 1.45, 4.88, -0.72, 1.1, 0.56, 0.9],
  ];
  const palette = [0xb84a24, 0xd4692a, 0xa84020, 0xc75626, 0xd97530, 0x8f341b, 0xb84a24];

  const parts = specs.map(([r, tx, ty, tz, sx, sy, sz], idx) => {
    const g = new THREE.IcosahedronGeometry(r, 1);
    g.scale(sx, sy, sz);
    jitterGeometry(g, r * 0.14, r * 0.12, r * 0.14, idx * 17.3 + 5.1);
    g.translate(tx, ty, tz);
    const baseCol = new THREE.Color(palette[idx % palette.length]);
    return paintVertexColors(g, (_x, _y, _z, ny, vi) => {
      const lit = 0.68 + 0.34 * Math.max(0, ny) + (hashFloat(vi * 0.7 + idx) - 0.5) * 0.12;
      return baseCol.clone().multiplyScalar(lit);
    });
  });
  return mergePartGeometries(parts, true);
}

/** PNW Frosted Douglas Fir upper bark: straight dark-bark tapered trunk. */
function buildPineBarkGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.08, 0.37, 7.6, 8, 2);
  trunk.translate(0, 3.8 + 0.44, 0);
  return mergePartGeometries([trunk], false);
}

/** PNW Frosted Douglas Fir foliage: 4 stacked jittered cone bough tiers + apex tip. */
function buildPineFoliageGeometry(): THREE.BufferGeometry {
  const tiers: ReadonlyArray<[number, number, number, number]> = [
    // [radius, height, centerY, twist]
    [2.85, 2.55, 3.35, 0.0],
    [2.32, 2.4, 4.95, 0.38],
    [1.76, 2.25, 6.45, 0.74],
    [1.18, 2.05, 7.82, 1.09],
  ];
  const deepPine = new THREE.Color(0x132e20);
  const midPine = new THREE.Color(0x1a3d2b);
  const brightPine = new THREE.Color(0x245238);
  const frost = new THREE.Color(0x8fb0bf);

  const parts = tiers.map(([r, h, cy, twist], idx) => {
    // 3 height segments keep frost strictly on the top tip band instead of washing the whole skirt
    const g = new THREE.ConeGeometry(r, h, 9, 3, false);
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const radial = Math.hypot(x, z);
      if (radial > 0.15) {
        const angle = Math.atan2(z, x);
        const key = Math.round(((angle + Math.PI) / (Math.PI * 2)) * 9) % 9;
        const flare = 0.88 + hashFloat(key * 13.1 + idx * 7.7) * 0.24;
        const droop = y < -h * 0.25 ? -0.18 * hashFloat(key * 5.9 + idx) : 0;
        pos.setXYZ(i, x * flare, y + droop, z * flare);
      }
    }
    g.rotateY(twist);
    g.translate(0, cy, 0);
    g.computeVertexNormals();
    const minY = cy - h * 0.5;
    return paintVertexColors(g, (_x, y, _z, ny, vi) => {
      const tierT = Math.max(0, Math.min(1, (y - minY) / h));
      const base =
        tierT < 0.65
          ? deepPine.clone().lerp(midPine, (tierT / 0.65) * 0.9 + idx * 0.04)
          : midPine.clone().lerp(brightPine, (tierT - 0.65) / 0.35);
      // Darken underside caps so stacked boughs read richly shadowed
      const underside = ny < 0.12 ? 0.62 : 1.0;
      // Keep linear frost mix modest (<= 0.20) so sRGB stays visibly green with frosted tips
      const tipBand = Math.max(0, (tierT - 0.74) / 0.26);
      const snowMix = ny > 0.15 ? tipBand * tipBand * (0.07 + idx * 0.015) : 0;
      const jitter = 0.9 + hashFloat(vi * 0.53 + idx) * 0.14;
      return base.lerp(frost, snowMix).multiplyScalar(jitter * underside);
    });
  });

  // Crisp narrow winter apex spire with subtle frosted peak
  const spire = new THREE.ConeGeometry(0.54, 1.55, 7, 3);
  spire.translate(0, 9.12, 0);
  parts.push(
    paintVertexColors(spire, (_x, y, _z, ny) => {
      const spireT = Math.max(0, Math.min(1, (y - 8.345) / 1.55));
      const base = midPine.clone().lerp(brightPine, spireT);
      const snow = ny > 0.15 ? Math.max(0, (spireT - 0.7) / 0.3) ** 2 * 0.14 : 0;
      return base.lerp(frost, snow);
    }),
  );

  return mergePartGeometries(parts, true);
}

/** Silver Birch upper bark: slender gracefully curved trunk + forked upper branches. */
function buildBirchBarkGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.11, 0.31, 6.25, 8, 5);
  trunk.translate(0, 3.125 + 0.44, 0);
  const tPos = trunk.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < tPos.count; i++) {
    const y = tPos.getY(i);
    const t = Math.max(0, (y - 0.44) / 6.25);
    const ramp = t * t;
    tPos.setX(i, tPos.getX(i) + Math.sin(t * Math.PI * 1.35) * 0.28 * ramp);
    tPos.setZ(i, tPos.getZ(i) + Math.sin(t * Math.PI * 0.85) * 0.14 * ramp);
  }
  trunk.computeVertexNormals();

  const limbs = [
    trunk,
    createLimb(0.055, 0.11, 2.55, 6, 0.48, 0.35, 0.16, 4.15, 0.08),
    createLimb(0.05, 0.1, 2.35, 6, -0.44, 2.55, 0.12, 4.55, 0.12),
    createLimb(0.045, 0.09, 2.0, 5, 0.38, 4.5, 0.05, 5.15, 0.05),
    createLimb(0.032, 0.055, 1.3, 5, 0.72, 1.15, 0.82, 5.65, 0.25),
  ];
  return mergePartGeometries(limbs, false);
}

/** Silver Birch foliage: sparse golden winter leaf tufts framing pale white branches. */
function buildBirchFoliageGeometry(): THREE.BufferGeometry {
  const specs: ReadonlyArray<[number, number, number, number]> = [
    [0.98, 0.02, 7.25, 0.12],
    [0.86, 1.18, 6.2, 0.46],
    [0.82, -0.96, 6.38, 0.62],
    [0.74, -0.35, 6.72, -0.88],
    [0.68, 0.92, 5.45, -0.62],
    [0.62, -0.62, 5.58, 0.28],
  ];
  const palette = [0xd99b2c, 0xe0aa3e, 0xc48220, 0xd4692a, 0xd19428, 0xb8761f];

  const parts = specs.map(([r, tx, ty, tz], idx) => {
    const g = new THREE.IcosahedronGeometry(r, 1);
    g.scale(1.12, 0.74, 0.96);
    jitterGeometry(g, r * 0.18, r * 0.14, r * 0.18, idx * 23.1 + 3.7);
    g.translate(tx, ty, tz);
    const base = new THREE.Color(palette[idx % palette.length]);
    return paintVertexColors(g, (_x, _y, _z, ny, vi) => {
      const lit = 0.72 + 0.32 * Math.max(0, ny) + (hashFloat(vi * 0.61 + idx) - 0.5) * 0.12;
      return base.clone().multiplyScalar(lit);
    });
  });
  return mergePartGeometries(parts, true);
}

/** ULTRA Oak foliage: high-subdivision multi-layered organic canopy lobes with deep interior AO. */
function buildOakFoliageUltraGeometry(): THREE.BufferGeometry {
  const specs: ReadonlyArray<[number, number, number, number, number, number, number]> = [
    [1.76, 0.12, 6.02, -0.06, 1.22, 0.70, 1.08],
    [1.42, 1.78, 5.38, 0.34, 1.14, 0.64, 0.96],
    [1.34, -1.32, 5.62, 0.80, 1.08, 0.66, 1.02],
    [1.26, -0.68, 5.42, -1.28, 1.12, 0.62, 0.98],
    [1.18, 0.88, 6.82, 0.54, 1.10, 0.58, 0.98],
    [1.04, -0.58, 6.52, 0.24, 1.02, 0.60, 0.94],
    [0.96, 1.48, 4.86, -0.76, 1.12, 0.54, 0.92],
    // Extra outer crown sub-tufts for natural broken silhouette
    [0.88, 2.28, 5.88, -0.18, 1.06, 0.52, 0.92],
    [0.86, -1.96, 5.20, -0.22, 1.04, 0.54, 0.90],
    [0.84, 0.18, 7.22, -0.35, 1.14, 0.50, 0.96],
    [0.78, 0.52, 5.02, 1.38, 1.06, 0.52, 0.92],
  ];
  const palette = [0xb84a24, 0xd4692a, 0x9e3b1d, 0xc75626, 0xdf7c34, 0x8a3019, 0xbf5127];

  const parts = specs.map(([r, tx, ty, tz, sx, sy, sz], idx) => {
    const g = new THREE.IcosahedronGeometry(r, 2);
    g.scale(sx, sy, sz);
    jitterGeometry(g, r * 0.19, r * 0.15, r * 0.19, idx * 19.7 + 7.3);
    g.translate(tx, ty, tz);
    const baseCol = new THREE.Color(palette[idx % palette.length]);
    return paintVertexColors(g, (x, y, z, ny, vi) => {
      const distFromCore = Math.hypot(x, (y - 5.85) * 1.15, z);
      const ao = THREE.MathUtils.clamp(0.46 + distFromCore * 0.22, 0.46, 1.05);
      const sunTop = 0.64 + 0.42 * Math.max(0, ny);
      const leafVar = (hashFloat(vi * 0.83 + idx * 3.1) - 0.5) * 0.16;
      return baseCol.clone().multiplyScalar(THREE.MathUtils.clamp(ao * sunTop + leafVar, 0.32, 1.24));
    });
  });
  return mergePartGeometries(parts, true);
}

/** ULTRA Pine foliage: 6 dense scalloped droopy Douglas Fir bough tiers with serrated needle tips. */
function buildPineFoliageUltraGeometry(): THREE.BufferGeometry {
  const tiers: ReadonlyArray<[number, number, number, number]> = [
    [2.95, 2.25, 3.05, 0.0],
    [2.56, 2.15, 4.18, 0.34],
    [2.16, 2.05, 5.26, 0.68],
    [1.72, 1.92, 6.28, 1.02],
    [1.28, 1.78, 7.22, 1.36],
    [0.86, 1.58, 8.08, 1.70],
  ];
  const deepPine = new THREE.Color(0x1b3d2a);
  const midPine = new THREE.Color(0x285a3d);
  const brightPine = new THREE.Color(0x3e7e53);
  const frost = new THREE.Color(0x98bcc4);

  const parts = tiers.map(([r, h, cy, twist], idx) => {
    const g = new THREE.ConeGeometry(r, h, 16, 4, false);
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const radial = Math.hypot(x, z);
      if (radial > 0.10) {
        const angle = Math.atan2(z, x);
        // Natural serrated bough fronds with slight downward gravity droop at tips
        const boughWave = 1.0 + 0.22 * Math.sin(angle * 7.0 + twist * 4.0) + 0.11 * Math.cos(angle * 13.0 - idx * 2.1);
        const hNorm = (y + h * 0.5) / h; // 0 at skirt bottom, 1 at tip
        const droop = (1.0 - hNorm) * (1.0 - hNorm) * 0.34 * (0.65 + 0.35 * Math.sin(angle * 7.0 + twist * 4.0));
        pos.setXYZ(i, x * boughWave, y - droop, z * boughWave);
      }
    }
    g.rotateY(twist);
    g.translate(0, cy, 0);
    g.computeVertexNormals();
    return paintVertexColors(g, (_x, y, _z, ny, vi) => {
      const localH = THREE.MathUtils.clamp((y - (cy - h * 0.5)) / h, 0, 1);
      const c = deepPine.clone().lerp(midPine, THREE.MathUtils.clamp(localH * 1.15, 0, 1));
      if (ny > 0.25) c.lerp(brightPine, (ny - 0.25) * 0.72);
      if (localH > 0.78 && ny > 0.45) c.lerp(frost, (localH - 0.78) * 1.4);
      const vVar = 0.92 + hashFloat(vi * 0.71 + idx) * 0.16;
      return c.multiplyScalar(vVar);
    });
  });

  const spire = new THREE.ConeGeometry(0.46, 1.48, 12, 3);
  spire.translate(0, 8.95, 0);
  parts.push(
    paintVertexColors(spire, (_x, _y, _z, ny) =>
      midPine.clone().lerp(frost, THREE.MathUtils.clamp(ny * 0.55, 0, 0.45)),
    ),
  );
  return mergePartGeometries(parts, true);
}

/** ULTRA Birch foliage: airy higher-subdivision golden autumn leaf clusters. */
function buildBirchFoliageUltraGeometry(): THREE.BufferGeometry {
  const specs: ReadonlyArray<[number, number, number, number]> = [
    [0.96, 0.02, 7.28, 0.12],
    [0.86, 1.22, 6.22, 0.46],
    [0.82, -0.98, 6.40, 0.62],
    [0.74, -0.36, 6.76, -0.88],
    [0.70, 0.94, 5.42, -0.62],
    [0.64, -0.64, 5.56, 0.28],
    [0.60, 0.48, 7.62, -0.24],
    [0.58, -1.24, 5.82, -0.18],
    [0.56, 1.46, 6.72, -0.08],
  ];
  const palette = [0xd99b2c, 0xe8b648, 0xc48220, 0xd4692a, 0xd69b2c, 0xb8761f];

  const parts = specs.map(([r, tx, ty, tz], idx) => {
    const g = new THREE.IcosahedronGeometry(r, 2);
    g.scale(1.14, 0.72, 0.96);
    jitterGeometry(g, r * 0.22, r * 0.16, r * 0.22, idx * 23.1 + 3.7);
    g.translate(tx, ty, tz);
    const base = new THREE.Color(palette[idx % palette.length]);
    return paintVertexColors(g, (_x, _y, _z, ny, vi) => {
      const lit = 0.68 + 0.38 * Math.max(0, ny) + (hashFloat(vi * 0.61 + idx) - 0.5) * 0.18;
      return base.clone().multiplyScalar(lit);
    });
  });
  return mergePartGeometries(parts, true);
}

/** Procedural crisp leaf-cluster detail texture (used as subtle albedo + bump map in ULTRA). */
function createFoliageDetailTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#c8c8c8';
  ctx.fillRect(0, 0, size, size);

  let seed = 42917;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed >>> 16) / 65535;
  };

  for (let i = 0; i < 420; i++) {
    const x = next() * size;
    const y = next() * size;
    const rx = 5 + next() * 11;
    const ry = 3 + next() * 6;
    const ang = next() * Math.PI;
    const shade = Math.round(135 + next() * 115);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.needsUpdate = true;
  return tex;
}

/** Procedural pale white-striped Silver Birch bark texture (returns null outside DOM). */
function createBirchBarkTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#c9c2b6';
  ctx.fillRect(0, 0, 256, 512);

  // Subtle vertical paper-bark shading streaks
  for (let i = 0; i < 64; i++) {
    const x = hashFloat(i * 3.1) * 256;
    const w = 3 + hashFloat(i * 7.3) * 14;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(138,131,118,0.28)' : 'rgba(224,218,206,0.24)';
    ctx.fillRect(x, 0, w, 512);
  }

  // Signature dark horizontal birch lenticels & peeling knots
  for (let i = 0; i < 120; i++) {
    const y = hashFloat(i * 11.7) * 500;
    const x = hashFloat(i * 19.3) * 256;
    const len = 14 + hashFloat(i * 29.1) * 58;
    const h = 2 + hashFloat(i * 5.9) * 5.5;
    ctx.fillStyle = i % 5 === 0 ? '#181514' : '#2c2724';
    ctx.fillRect(x, y, len, h);
    if (x + len > 256) {
      ctx.fillRect(x - 256, y, len, h);
    }
  }

  // Darker rough base patches near lower trunk
  for (let i = 0; i < 18; i++) {
    const x = hashFloat(i * 13.7 + 4) * 256;
    const y = 370 + hashFloat(i * 21.1) * 140;
    const w = 16 + hashFloat(i * 9.3) * 34;
    const h = 8 + hashFloat(i * 4.7) * 18;
    ctx.fillStyle = 'rgba(42,36,31,0.58)';
    ctx.fillRect(x, y, w, h);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/** Procedural furrowed bark texture shared by Oak & Pine trunks (returns null outside DOM). */
function createFurrowedBarkTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#584133';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 95; i++) {
    const x = hashFloat(i * 6.3) * 256;
    const y = hashFloat(i * 14.9) * 256;
    const w = 3 + hashFloat(i * 9.1) * 10;
    const h = 28 + hashFloat(i * 3.7) * 90;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(30,21,15,0.58)' : 'rgba(84,63,48,0.34)';
    ctx.fillRect(x, y, w, h);
    if (y + h > 256) ctx.fillRect(x, y - 256, w, h);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/** Soft rotated diamond leaf/splinter sprite for `THREE.Points` bursts. */
function createLeafParticleTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 32, 32);
  ctx.translate(16, 16);
  ctx.rotate(Math.PI / 5);
  ctx.beginPath();
  ctx.moveTo(0, -13);
  ctx.quadraticCurveTo(9, 0, 0, 13);
  ctx.quadraticCurveTo(-9, 0, 0, -13);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface TreeRecord {
  index: number;
  species: TreeSpecies;
  speciesIdx: number;
  scale: number;
  restPos: THREE.Vector3;
  up: THREE.Vector3;
  restQuat: THREE.Quaternion;
  stumpMatrix: THREE.Matrix4;
  restMatrix: THREE.Matrix4;
  trunkRadius: number;
  state: 'intact' | 'falling' | 'stump';
  shudderTimer: number;
  shudderAxis: THREE.Vector3;
  bumpCooldown: number;
  fallTimer: number;
  fallPos: THREE.Vector3;
  fallVel: THREE.Vector3;
  fallQuat: THREE.Quaternion;
  fallAngAxis: THREE.Vector3;
  fallAngSpeed: number;
  regrowTimer: number;
  visible: boolean;
}

/**
 * Stylized-PBR 3-species forest for Small Earth (R=110m) with shared InstancedMesh
 * geometries/materials (8 draw calls total including stumps & leaf/splinter Points),
 * low-speed soft bounce + leaf shake, high-speed timber felling off persistent jagged
 * stumps, spherical radial gravity, back-hemisphere culling, and graceful regrowth.
 */
export class TreeForest {
  readonly group = new THREE.Group();
  readonly treeCount: number;
  readonly speciesCounts: Record<TreeSpecies, number> = { oak: 0, pine: 0, birch: 0 };

  private readonly trees: TreeRecord[] = [];
  private readonly stumpInst: THREE.InstancedMesh;
  private readonly speciesMeshes: Record<
    TreeSpecies,
    { bark: THREE.InstancedMesh; foliage: THREE.InstancedMesh }
  >;
  private readonly classicFoliageGeos: Record<TreeSpecies, THREE.BufferGeometry>;
  private ultraFoliageGeos: Record<TreeSpecies, THREE.BufferGeometry> | null = null;
  private readonly matOakBark: THREE.MeshStandardMaterial;
  private readonly matPineBark: THREE.MeshStandardMaterial;
  private readonly matBirchBark: THREE.MeshStandardMaterial;
  private readonly matFoliage: THREE.MeshStandardMaterial;
  private readonly furrowedBarkTex: THREE.CanvasTexture | null;
  private readonly birchBarkTex: THREE.CanvasTexture | null;
  private foliageDetailTex: THREE.CanvasTexture | null = null;
  private readonly dirtySpecies: Record<TreeSpecies, boolean> = {
    oak: false,
    pine: false,
    birch: false,
  };
  private stumpDirty = false;

  // Bounded queue tracking active falling tree indices (cap <= MAX_FALLING_TREES)
  private readonly fallingIndices: number[] = [];

  // Pooled THREE.Points leaf + wood-splinter burst buffers (zero allocations per frame)
  private readonly particlePositions = new Float32Array(MAX_PARTICLES * 3);
  private readonly particleColors = new Float32Array(MAX_PARTICLES * 3);
  private readonly particleVelX = new Float32Array(MAX_PARTICLES);
  private readonly particleVelY = new Float32Array(MAX_PARTICLES);
  private readonly particleVelZ = new Float32Array(MAX_PARTICLES);
  private readonly particleLife = new Float32Array(MAX_PARTICLES);
  private readonly particleMaxLife = new Float32Array(MAX_PARTICLES);
  private readonly particleDrag = new Float32Array(MAX_PARTICLES);
  private readonly particleGrav = new Float32Array(MAX_PARTICLES);
  private readonly particlePosAttr: THREE.BufferAttribute;
  private readonly particleColAttr: THREE.BufferAttribute;
  private particleCursor = 0;
  private activeParticles = 0;

  // Pre-allocated scratch math objects (zero allocations in update())
  private readonly _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly _tmpMat = new THREE.Matrix4();
  private readonly _tmpScale = new THREE.Vector3();
  private readonly _tmpDelta = new THREE.Vector3();
  private readonly _tmpPush = new THREE.Vector3();
  private readonly _tmpReturnPush = new THREE.Vector3();
  private readonly _tmpTanVel = new THREE.Vector3();
  private readonly _tmpUp = new THREE.Vector3();
  private readonly _tmpRef = new THREE.Vector3();
  private readonly _tmpAxis = new THREE.Vector3();
  private readonly _tmpQuat = new THREE.Quaternion();
  private readonly _tmpFallQuat = new THREE.Quaternion();
  private readonly _tmpColor = new THREE.Color();
  private readonly _tmpHitEvent: TreeHitEvent = {
    pos: new THREE.Vector3(),
    up: new THREE.Vector3(),
    dollars: 0,
    label: '',
    felled: false,
  };
  private readonly _updateResult: { slowImpactSpeed: number; pushOut: THREE.Vector3 | null } = {
    slowImpactSpeed: 0,
    pushOut: null,
  };

  constructor(scene: THREE.Scene, gasLon = 0.62) {
    this.group.name = 'TreeForest';
    const placements = generateTreePlacements(gasLon);
    this.treeCount = placements.length;

    const bySpecies: Record<TreeSpecies, TreePlacement[]> = {
      oak: [],
      pine: [],
      birch: [],
    };
    for (const p of placements) {
      bySpecies[p.species].push(p);
      this.speciesCounts[p.species]++;
    }

    // Shared textures & materials (created once across the entire planet!)
    this.furrowedBarkTex = createFurrowedBarkTexture();
    this.birchBarkTex = createBirchBarkTexture();
    const leafTex = createLeafParticleTexture();

    const matStump = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.0,
    });
    this.matOakBark = new THREE.MeshStandardMaterial({
      color: 0x463226,
      map: this.furrowedBarkTex,
      roughness: 0.94,
      metalness: 0.0,
    });
    this.matPineBark = new THREE.MeshStandardMaterial({
      color: 0x2f231b,
      map: this.furrowedBarkTex,
      roughness: 0.95,
      metalness: 0.0,
    });
    this.matBirchBark = new THREE.MeshStandardMaterial({
      color: 0xd2cbc0,
      map: this.birchBarkTex,
      roughness: 0.88,
      metalness: 0.0,
    });
    this.matFoliage = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.0,
    });
    const foliageUniforms = {
      uUltra: { value: 0.0 },
      uTime: { value: 0.0 },
      uSunDir: { value: new THREE.Vector3(0.32, 0.46, -0.83).normalize() },
    };
    this.matFoliage.onBeforeCompile = (shader) => {
      shader.uniforms.uUltra = foliageUniforms.uUltra;
      shader.uniforms.uTime = foliageUniforms.uTime;
      shader.uniforms.uSunDir = foliageUniforms.uSunDir;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uUltra;
           uniform float uTime;
           varying vec3 vLeafWorldPos;
           varying vec3 vLeafWorldNormal;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           if (uUltra > 0.5) {
             float hWeight = smoothstep(2.2, 7.6, position.y);
             float phase = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.29;
             float swayX = sin(uTime * 1.45 + phase + position.y * 0.45) * 0.075 * hWeight;
             float swayZ = cos(uTime * 1.18 + phase * 1.3 + position.x * 0.5) * 0.055 * hWeight;
             transformed.x += swayX;
             transformed.z += swayZ;
           }`,
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vec4 leafWp = vec4(transformed, 1.0);
           #ifdef USE_INSTANCING
             leafWp = instanceMatrix * leafWp;
           #endif
           leafWp = modelMatrix * leafWp;
           vLeafWorldPos = leafWp.xyz;
           vec3 leafWn = objectNormal;
           #ifdef USE_INSTANCING
             leafWn = mat3(instanceMatrix) * leafWn;
           #endif
           vec3 leafWorldN = mat3(modelMatrix) * leafWn;
           vLeafWorldNormal = length(leafWorldN) > 1e-5 ? normalize(leafWorldN) : vec3(0.0, 1.0, 0.0);`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uUltra;
           uniform vec3 uSunDir;
           varying vec3 vLeafWorldPos;
           varying vec3 vLeafWorldNormal;`,
        )
        .replace(
          '#include <dithering_fragment>',
          `if (uUltra > 0.5) {
             vec3 vRaw = cameraPosition - vLeafWorldPos;
             vec3 V = length(vRaw) > 1e-5 ? normalize(vRaw) : vec3(0.0, 0.0, 1.0);
             vec3 N = length(vLeafWorldNormal) > 1e-5 ? normalize(vLeafWorldNormal) : vec3(0.0, 1.0, 0.0);
             vec3 L = length(uSunDir) > 1e-5 ? normalize(uSunDir) : vec3(0.0, 1.0, 0.0);
             float NdotV = clamp(dot(N, V), 0.0, 1.0);
             // Wrapped twilight sky bounce on shadowed pine faces so trees never crush to black cutouts
             float shadowSide = 1.0 - max(0.0, dot(N, L));
             vec3 coolFill = vec3(0.018, 0.042, 0.062) * shadowSide;
             // Golden-hour subsurface translucency + warm rim light on outer sunlit leaves
             float backLight = pow(max(1e-4, clamp(dot(V, -L + N * 0.42), 0.0, 1.0)), 2.8);
             float rim = pow(max(1e-4, 1.0 - NdotV), 2.2) * clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
             vec3 sssTint = vec3(1.0, 0.66, 0.32);
             gl_FragColor.rgb += coolFill + clamp(gl_FragColor.rgb, 0.0, 4.0) * sssTint * (backLight * 0.52 + rim * 0.38);
           }
           #include <dithering_fragment>`,
        );
    };
    this.matFoliage.userData.foliageUniforms = foliageUniforms;

    // Shared geometries (1 stump + 3 species x 2 layers = 7 InstancedMesh geometries)
    const stumpGeo = buildJaggedStumpGeometry();
    const oakBarkGeo = buildOakBarkGeometry();
    const oakFoliageGeo = buildOakFoliageGeometry();
    const pineBarkGeo = buildPineBarkGeometry();
    const pineFoliageGeo = buildPineFoliageGeometry();
    const birchBarkGeo = buildBirchBarkGeometry();
    const birchFoliageGeo = buildBirchFoliageGeometry();

    this.classicFoliageGeos = {
      oak: oakFoliageGeo,
      pine: pineFoliageGeo,
      birch: birchFoliageGeo,
    };

    this.stumpInst = new THREE.InstancedMesh(stumpGeo, matStump, this.treeCount);
    this.stumpInst.castShadow = false;
    this.stumpInst.receiveShadow = true;
    this.stumpInst.frustumCulled = false;

    const makeSpeciesPair = (
      barkGeo: THREE.BufferGeometry,
      barkMat: THREE.Material,
      foliageGeo: THREE.BufferGeometry,
      count: number,
    ) => {
      const bark = new THREE.InstancedMesh(barkGeo, barkMat, count);
      bark.castShadow = true;
      bark.receiveShadow = true;
      bark.frustumCulled = false;
      const foliage = new THREE.InstancedMesh(foliageGeo, this.matFoliage, count);
      foliage.castShadow = false;
      foliage.receiveShadow = true;
      foliage.frustumCulled = false;
      return { bark, foliage };
    };

    this.speciesMeshes = {
      oak: makeSpeciesPair(oakBarkGeo, this.matOakBark, oakFoliageGeo, bySpecies.oak.length),
      pine: makeSpeciesPair(pineBarkGeo, this.matPineBark, pineFoliageGeo, bySpecies.pine.length),
      birch: makeSpeciesPair(birchBarkGeo, this.matBirchBark, birchFoliageGeo, bySpecies.birch.length),
    };

    const speciesCursor: Record<TreeSpecies, number> = { oak: 0, pine: 0, birch: 0 };

    placements.forEach((p, idx) => {
      const spec = TREE_SPECIES_SPECS[p.species];
      const spIdx = speciesCursor[p.species]++;
      const restMatrix = surfaceTransformMatrix(p.lat, p.lon, p.heading, 0, p.scale);
      const restPos = new THREE.Vector3().setFromMatrixPosition(restMatrix);
      const restQuat = new THREE.Quaternion().setFromRotationMatrix(restMatrix);
      const up = restPos.clone().normalize();
      const stumpScale = new THREE.Vector3(
        p.scale * spec.stumpFactor,
        p.scale,
        p.scale * spec.stumpFactor,
      );
      const stumpMatrix = new THREE.Matrix4().compose(restPos, restQuat, stumpScale);

      const rec: TreeRecord = {
        index: idx,
        species: p.species,
        speciesIdx: spIdx,
        scale: p.scale,
        restPos,
        up,
        restQuat,
        stumpMatrix,
        restMatrix,
        trunkRadius: spec.trunkRadius * p.scale,
        state: 'intact',
        shudderTimer: 0,
        shudderAxis: new THREE.Vector3(1, 0, 0),
        bumpCooldown: 0,
        fallTimer: 0,
        fallPos: restPos.clone(),
        fallVel: new THREE.Vector3(),
        fallQuat: restQuat.clone(),
        fallAngAxis: new THREE.Vector3(1, 0, 0),
        fallAngSpeed: 0,
        regrowTimer: 0,
        visible: true,
      };
      this.trees.push(rec);

      this.stumpInst.setMatrixAt(idx, stumpMatrix);
      this.speciesMeshes[p.species].bark.setMatrixAt(spIdx, restMatrix);
      this.speciesMeshes[p.species].foliage.setMatrixAt(spIdx, restMatrix);
    });

    this.stumpInst.instanceMatrix.needsUpdate = true;
    this.group.add(this.stumpInst);
    for (const sp of ['oak', 'pine', 'birch'] as const) {
      this.speciesMeshes[sp].bark.instanceMatrix.needsUpdate = true;
      this.speciesMeshes[sp].foliage.instanceMatrix.needsUpdate = true;
      this.group.add(this.speciesMeshes[sp].bark, this.speciesMeshes[sp].foliage);
    }

    // Pooled THREE.Points system for leaves & wood splinters (1 draw call)
    const pGeo = new THREE.BufferGeometry();
    this.particlePosAttr = new THREE.BufferAttribute(this.particlePositions, 3);
    this.particleColAttr = new THREE.BufferAttribute(this.particleColors, 3);
    pGeo.setAttribute('position', this.particlePosAttr);
    pGeo.setAttribute('color', this.particleColAttr);
    const pMat = new THREE.PointsMaterial({
      size: 0.56,
      vertexColors: true,
      map: leafTex,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      sizeAttenuation: true,
      alphaTest: 0.08,
    });
    const points = new THREE.Points(pGeo, pMat);
    points.frustumCulled = false;
    this.group.add(points);

    scene.add(this.group);
  }

  /**
   * Step culling, collisions, timber felling physics, regrowth, and leaf/splinter bursts.
   * Zero per-frame Vector3 allocations. Callers holding onto `ev.pos`/`ev.up`/`pushOut`
   * across frames should clone them.
   */
  update(
    dt: number,
    truckPos: THREE.Vector3,
    truckVel: THREE.Vector3,
    truckAlt: number,
    onHit: (ev: TreeHitEvent) => void,
  ): { slowImpactSpeed: number; pushOut: THREE.Vector3 | null } {
    this._updateResult.slowImpactSpeed = 0;
    this._updateResult.pushOut = null;

    const clampedDt = Math.min(Math.max(dt, 0), 0.05);
    const speed = truckVel.length();
    let bestSlowOverlap = 0;

    for (let i = 0; i < this.trees.length; i++) {
      const tree = this.trees[i];
      if (tree.bumpCooldown > 0) tree.bumpCooldown = Math.max(0, tree.bumpCooldown - clampedDt);

      // Distance culling (back-hemisphere hidden via zero-scale matrices)
      this._tmpDelta.subVectors(truckPos, tree.restPos);
      const rawDistSq = this._tmpDelta.lengthSq();
      const shouldBeVisible = rawDistSq < TREE_CULL_DIST_SQ;

      if (shouldBeVisible !== tree.visible) {
        tree.visible = shouldBeVisible;
        this.stumpInst.setMatrixAt(tree.index, shouldBeVisible ? tree.stumpMatrix : this._zeroMat);
        this.stumpDirty = true;
        if (tree.state === 'intact') {
          this.setUpperMatrix(tree, shouldBeVisible ? tree.restMatrix : this._zeroMat);
        } else if (tree.state === 'stump') {
          this.setUpperMatrix(tree, this._zeroMat);
        }
      }

      if (tree.state === 'intact') {
        if (tree.shudderTimer > 0) {
          tree.shudderTimer = Math.max(0, tree.shudderTimer - clampedDt);
          if (tree.visible) {
            if (tree.shudderTimer > 0) {
              const elapsed = SHUDDER_DURATION - tree.shudderTimer;
              const angle = Math.sin(elapsed * 30) * Math.exp(-elapsed * 4.5) * 0.14;
              this._tmpQuat.setFromAxisAngle(tree.shudderAxis, angle);
              this._tmpFallQuat.multiplyQuaternions(this._tmpQuat, tree.restQuat);
              this._tmpScale.set(tree.scale, tree.scale, tree.scale);
              this._tmpMat.compose(tree.restPos, this._tmpFallQuat, this._tmpScale);
              this.setUpperMatrix(tree, this._tmpMat);
            } else {
              this.setUpperMatrix(tree, tree.restMatrix);
            }
          }
        }

        // Collision check only for nearby trees on the tangent plane
        if (rawDistSq < 144) {
          const hitRadius = TRUCK_COLLISION_RADIUS + tree.trunkRadius;
          const radial = this._tmpDelta.dot(tree.up);
          this._tmpPush.copy(this._tmpDelta).addScaledVector(tree.up, -radial);
          const tanDistSq = this._tmpPush.lengthSq();
          const impact = classifyTreeImpact(speed, hitRadius, tanDistSq);

          if (impact === 'fell' && truckAlt < TREE_FELL_MAX_ALT) {
            this.fellTree(tree, truckVel, speed, onHit);
          } else if (impact === 'slow' && truckAlt < TREE_SLOW_MAX_ALT) {
            const tanDist = Math.sqrt(tanDistSq);
            const overlap = hitRadius - tanDist;
            if (tanDist > 1e-4) {
              this._tmpPush.divideScalar(tanDist);
            } else {
              // Deterministic fallback tangent push direction
              this._tmpRef.set(0, 1, 0);
              if (Math.abs(tree.up.y) > 0.9) this._tmpRef.set(1, 0, 0);
              this._tmpPush.crossVectors(this._tmpRef, tree.up).normalize();
            }

            if (overlap > bestSlowOverlap) {
              bestSlowOverlap = overlap;
              this._tmpReturnPush.copy(this._tmpPush).multiplyScalar(overlap + 0.12);
              this._updateResult.pushOut = this._tmpReturnPush;
              this._updateResult.slowImpactSpeed = speed;
            }

            if (tree.bumpCooldown <= 0 && speed > 1.2) {
              tree.bumpCooldown = BUMP_COOLDOWN;
              tree.shudderTimer = SHUDDER_DURATION;
              tree.shudderAxis.crossVectors(this._tmpPush, tree.up).normalize();
              this.emitLeafBurst(tree, 12);
              const spec = getTreeHitSpec(tree.species, false);
              this._tmpHitEvent.pos.copy(tree.restPos);
              this._tmpHitEvent.up.copy(tree.up);
              this._tmpHitEvent.dollars = spec.dollars;
              this._tmpHitEvent.label = spec.label;
              this._tmpHitEvent.felled = false;
              onHit(this._tmpHitEvent);
            }
          }
        }
      } else if (tree.state === 'falling') {
        tree.fallTimer += clampedDt;
        const posLen = tree.fallPos.length();
        if (posLen > 1e-3) {
          this._tmpUp.copy(tree.fallPos).divideScalar(posLen);
          tree.fallVel.addScaledVector(this._tmpUp, -TREE_GRAVITY * clampedDt);
          tree.fallPos.addScaledVector(tree.fallVel, clampedDt);

          const nextLen = tree.fallPos.length();
          const groundR = PLANET_RADIUS + 0.45 * tree.scale;
          if (nextLen < groundR && nextLen > 1e-3) {
            this._tmpUp.copy(tree.fallPos).divideScalar(nextLen);
            tree.fallPos.multiplyScalar(groundR / nextLen);
            const vRad = tree.fallVel.dot(this._tmpUp);
            if (vRad < 0) {
              tree.fallVel.addScaledVector(this._tmpUp, -vRad * 1.28);
              tree.fallVel.multiplyScalar(0.72);
              tree.fallAngSpeed *= 0.65;
            }
          }
        }

        if (tree.fallAngSpeed > 0.02) {
          this._tmpQuat.setFromAxisAngle(tree.fallAngAxis, tree.fallAngSpeed * clampedDt);
          tree.fallQuat.premultiply(this._tmpQuat).normalize();
        }

        if (tree.fallTimer >= FALL_DURATION) {
          this.retireFallingTree(tree);
        } else {
          const fadeT =
            tree.fallTimer > FALL_FADE_START
              ? Math.max(0.01, 1 - (tree.fallTimer - FALL_FADE_START) / (FALL_DURATION - FALL_FADE_START))
              : 1;
          const sc = tree.scale * fadeT;
          this._tmpScale.set(sc, sc, sc);
          this._tmpMat.compose(tree.fallPos, tree.fallQuat, this._tmpScale);
          this.setUpperMatrix(tree, this._tmpMat);
        }
      } else {
        // state === 'stump'
        tree.regrowTimer += clampedDt;
        if (canTreeRegrow(tree.regrowTimer, greatCircleDistance(truckPos, tree.restPos))) {
          tree.state = 'intact';
          tree.regrowTimer = 0;
          tree.shudderTimer = 0;
          tree.fallPos.copy(tree.restPos);
          tree.fallQuat.copy(tree.restQuat);
          this.setUpperMatrix(tree, tree.visible ? tree.restMatrix : this._zeroMat);
        }
      }
    }

    if (this.stumpDirty) {
      this.stumpInst.instanceMatrix.needsUpdate = true;
      this.stumpDirty = false;
    }
    for (const sp of ['oak', 'pine', 'birch'] as const) {
      if (this.dirtySpecies[sp]) {
        this.speciesMeshes[sp].bark.instanceMatrix.needsUpdate = true;
        this.speciesMeshes[sp].foliage.instanceMatrix.needsUpdate = true;
        this.dirtySpecies[sp] = false;
      }
    }

    this.updateParticles(clampedDt);
    return this._updateResult;
  }

  private fellTree(
    tree: TreeRecord,
    truckVel: THREE.Vector3,
    speed: number,
    onHit: (ev: TreeHitEvent) => void,
  ): void {
    // Enforce cap <= 14 active falling trunks by retiring the oldest falling log cleanly
    if (this.fallingIndices.length >= MAX_FALLING_TREES) {
      const oldestIdx = this.fallingIndices.shift();
      if (oldestIdx !== undefined) {
        const oldest = this.trees[oldestIdx];
        if (oldest.state === 'falling') {
          oldest.state = 'stump';
          oldest.regrowTimer = 0;
          this.setUpperMatrix(oldest, this._zeroMat);
        }
      }
    }

    tree.state = 'falling';
    tree.shudderTimer = 0;
    tree.fallTimer = 0;
    tree.regrowTimer = 0;
    tree.fallPos.copy(tree.restPos);
    tree.fallQuat.copy(tree.restQuat);

    // Compute clean tangent push direction along truck velocity
    this._tmpTanVel.copy(truckVel).addScaledVector(tree.up, -truckVel.dot(tree.up));
    const tanLen = this._tmpTanVel.length();
    if (tanLen > 1e-3) {
      this._tmpAxis.copy(this._tmpTanVel).divideScalar(tanLen);
    } else {
      this._tmpRef.set(0, 1, 0);
      if (Math.abs(tree.up.y) > 0.9) this._tmpRef.set(1, 0, 0);
      this._tmpAxis.crossVectors(this._tmpRef, tree.up).normalize();
    }

    const lift = 6.8 + Math.min(5.2, speed * 0.16);
    tree.fallVel
      .copy(this._tmpTanVel)
      .multiplyScalar(0.68)
      .addScaledVector(this._tmpAxis, 6.2)
      .addScaledVector(tree.up, lift);

    // Tumble top-first away from the truck bumper
    tree.fallAngAxis.crossVectors(tree.up, this._tmpAxis).normalize();
    if (tree.fallAngAxis.lengthSq() < 1e-4) tree.fallAngAxis.set(1, 0, 0);
    tree.fallAngSpeed = 2.8 + Math.min(1.6, speed * 0.05);

    this.fallingIndices.push(tree.index);

    // Reveal stump (already grounded at restPos) & emit leaf + wood-splinter burst
    if (tree.visible) {
      this.stumpInst.setMatrixAt(tree.index, tree.stumpMatrix);
      this.stumpDirty = true;
    }
    this.emitFellBurst(tree, this._tmpAxis);

    const spec = getTreeHitSpec(tree.species, true);
    this._tmpHitEvent.pos.copy(tree.restPos);
    this._tmpHitEvent.up.copy(tree.up);
    this._tmpHitEvent.dollars = spec.dollars;
    this._tmpHitEvent.label = spec.label;
    this._tmpHitEvent.felled = true;
    onHit(this._tmpHitEvent);
  }

  private retireFallingTree(tree: TreeRecord): void {
    tree.state = 'stump';
    tree.regrowTimer = 0;
    this.setUpperMatrix(tree, this._zeroMat);
    const qIdx = this.fallingIndices.indexOf(tree.index);
    if (qIdx >= 0) this.fallingIndices.splice(qIdx, 1);
  }

  private setUpperMatrix(tree: TreeRecord, mat: THREE.Matrix4): void {
    const pair = this.speciesMeshes[tree.species];
    pair.bark.setMatrixAt(tree.speciesIdx, mat);
    pair.foliage.setMatrixAt(tree.speciesIdx, mat);
    this.dirtySpecies[tree.species] = true;
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    colorHex: number,
    maxLife: number,
    drag: number,
    grav: number,
  ): void {
    const idx = this.particleCursor;
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
    const i3 = idx * 3;

    if (this.particleLife[idx] <= 0) this.activeParticles++;
    this.particlePositions[i3] = x;
    this.particlePositions[i3 + 1] = y;
    this.particlePositions[i3 + 2] = z;

    this._tmpColor.setHex(colorHex);
    this.particleColors[i3] = this._tmpColor.r;
    this.particleColors[i3 + 1] = this._tmpColor.g;
    this.particleColors[i3 + 2] = this._tmpColor.b;

    this.particleVelX[idx] = vx;
    this.particleVelY[idx] = vy;
    this.particleVelZ[idx] = vz;
    this.particleLife[idx] = maxLife;
    this.particleMaxLife[idx] = maxLife;
    this.particleDrag[idx] = drag;
    this.particleGrav[idx] = grav;
  }

  private emitLeafBurst(tree: TreeRecord, count: number): void {
    const leafColors = TREE_SPECIES_SPECS[tree.species].leafColors;
    const baseAlt = 5.0 * tree.scale;
    const ox = tree.restPos.x + tree.up.x * baseAlt;
    const oy = tree.restPos.y + tree.up.y * baseAlt;
    const oz = tree.restPos.z + tree.up.z * baseAlt;

    for (let i = 0; i < count; i++) {
      const rx = (Math.random() - 0.5) * 6.5;
      const ry = (Math.random() - 0.5) * 6.5;
      const rz = (Math.random() - 0.5) * 6.5;
      const spreadX = (Math.random() - 0.5) * 2.4;
      const spreadY = (Math.random() - 0.5) * 2.4;
      const spreadZ = (Math.random() - 0.5) * 2.4;
      this.spawnParticle(
        ox + spreadX,
        oy + spreadY,
        oz + spreadZ,
        rx + tree.up.x * 1.4,
        ry + tree.up.y * 1.4,
        rz + tree.up.z * 1.4,
        leafColors[i % leafColors.length],
        1.15 + Math.random() * 0.65,
        0.94,
        9.0,
      );
    }
    this.particlePosAttr.needsUpdate = true;
    this.particleColAttr.needsUpdate = true;
  }

  private emitFellBurst(tree: TreeRecord, forwardDir: THREE.Vector3): void {
    const leafColors = TREE_SPECIES_SPECS[tree.species].leafColors;
    // Wood splinters erupting right from the jagged stump break line
    const sx = tree.restPos.x + tree.up.x * (0.65 * tree.scale);
    const sy = tree.restPos.y + tree.up.y * (0.65 * tree.scale);
    const sz = tree.restPos.z + tree.up.z * (0.65 * tree.scale);
    for (let i = 0; i < 10; i++) {
      const burst = 5.0 + Math.random() * 6.5;
      this.spawnParticle(
        sx + (Math.random() - 0.5) * 0.7,
        sy + (Math.random() - 0.5) * 0.7,
        sz + (Math.random() - 0.5) * 0.7,
        forwardDir.x * burst + tree.up.x * (5 + Math.random() * 6) + (Math.random() - 0.5) * 7,
        forwardDir.y * burst + tree.up.y * (5 + Math.random() * 6) + (Math.random() - 0.5) * 7,
        forwardDir.z * burst + tree.up.z * (5 + Math.random() * 6) + (Math.random() - 0.5) * 7,
        SPLINTER_COLORS[i % SPLINTER_COLORS.length],
        0.85 + Math.random() * 0.55,
        0.97,
        22.0,
      );
    }

    // Canopy leaf spray bursting outward along the timber fall trajectory
    const cx = tree.restPos.x + tree.up.x * (5.2 * tree.scale);
    const cy = tree.restPos.y + tree.up.y * (5.2 * tree.scale);
    const cz = tree.restPos.z + tree.up.z * (5.2 * tree.scale);
    for (let i = 0; i < 18; i++) {
      const speed = 3.5 + Math.random() * 7.5;
      this.spawnParticle(
        cx + (Math.random() - 0.5) * 2.8,
        cy + (Math.random() - 0.5) * 2.8,
        cz + (Math.random() - 0.5) * 2.8,
        forwardDir.x * speed + tree.up.x * (2.5 + Math.random() * 4.5) + (Math.random() - 0.5) * 8.5,
        forwardDir.y * speed + tree.up.y * (2.5 + Math.random() * 4.5) + (Math.random() - 0.5) * 8.5,
        forwardDir.z * speed + tree.up.z * (2.5 + Math.random() * 4.5) + (Math.random() - 0.5) * 8.5,
        leafColors[i % leafColors.length],
        1.25 + Math.random() * 0.9,
        0.93,
        10.5,
      );
    }
    this.particlePosAttr.needsUpdate = true;
    this.particleColAttr.needsUpdate = true;
  }

  private updateParticles(dt: number): void {
    if (this.activeParticles === 0) return;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const life = this.particleLife[i];
      if (life <= 0) continue;

      const nextLife = life - dt;
      const i3 = i * 3;
      if (nextLife <= 0) {
        this.particleLife[i] = 0;
        this.particlePositions[i3] = 0;
        this.particlePositions[i3 + 1] = 0;
        this.particlePositions[i3 + 2] = 0;
        this.activeParticles = Math.max(0, this.activeParticles - 1);
        continue;
      }

      this.particleLife[i] = nextLife;
      const x = this.particlePositions[i3];
      const y = this.particlePositions[i3 + 1];
      const z = this.particlePositions[i3 + 2];
      const len = Math.hypot(x, y, z) || 1;
      const gx = (-x / len) * this.particleGrav[i];
      const gy = (-y / len) * this.particleGrav[i];
      const gz = (-z / len) * this.particleGrav[i];
      const damp = Math.pow(this.particleDrag[i], dt * 60);

      let vx = (this.particleVelX[i] + gx * dt) * damp;
      let vy = (this.particleVelY[i] + gy * dt) * damp;
      let vz = (this.particleVelZ[i] + gz * dt) * damp;
      let nx = x + vx * dt;
      let ny = y + vy * dt;
      let nz = z + vz * dt;

      const nLen = Math.hypot(nx, ny, nz);
      if (nLen < PLANET_RADIUS + 0.14 && nLen > 1e-3) {
        const s = (PLANET_RADIUS + 0.14) / nLen;
        nx *= s;
        ny *= s;
        nz *= s;
        vx *= 0.45;
        vy *= 0.45;
        vz *= 0.45;
      }

      this.particleVelX[i] = vx;
      this.particleVelY[i] = vy;
      this.particleVelZ[i] = vz;
      this.particlePositions[i3] = nx;
      this.particlePositions[i3 + 1] = ny;
      this.particlePositions[i3 + 2] = nz;
    }

    this.particlePosAttr.needsUpdate = true;
  }

  resetAll(): void {
    this.fallingIndices.length = 0;
    for (const tree of this.trees) {
      tree.state = 'intact';
      tree.shudderTimer = 0;
      tree.bumpCooldown = 0;
      tree.fallTimer = 0;
      tree.regrowTimer = 0;
      tree.fallPos.copy(tree.restPos);
      tree.fallQuat.copy(tree.restQuat);
      tree.fallVel.set(0, 0, 0);
      tree.fallAngSpeed = 0;
      tree.visible = true;
      this.stumpInst.setMatrixAt(tree.index, tree.stumpMatrix);
      this.setUpperMatrix(tree, tree.restMatrix);
    }

    this.stumpInst.instanceMatrix.needsUpdate = true;
    this.stumpDirty = false;
    for (const sp of ['oak', 'pine', 'birch'] as const) {
      this.speciesMeshes[sp].bark.instanceMatrix.needsUpdate = true;
      this.speciesMeshes[sp].foliage.instanceMatrix.needsUpdate = true;
      this.dirtySpecies[sp] = false;
    }

    this.activeParticles = 0;
    this.particleCursor = 0;
    this.particleLife.fill(0);
    this.particleMaxLife.fill(0);
    this.particlePositions.fill(0);
    this.particlePosAttr.needsUpdate = true;
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  setGraphicsQuality(quality: GraphicsQuality): void {
    const isUltra = quality === 'ultra';
    if (isUltra && !this.ultraFoliageGeos) {
      this.ultraFoliageGeos = {
        oak: buildOakFoliageUltraGeometry(),
        pine: buildPineFoliageUltraGeometry(),
        birch: buildBirchFoliageUltraGeometry(),
      };
      this.foliageDetailTex = createFoliageDetailTexture();
    }

    const geos = isUltra && this.ultraFoliageGeos ? this.ultraFoliageGeos : this.classicFoliageGeos;
    for (const sp of ['oak', 'pine', 'birch'] as const) {
      const pair = this.speciesMeshes[sp];
      if (pair.foliage.geometry !== geos[sp]) {
        pair.foliage.geometry = geos[sp];
      }
      pair.foliage.castShadow = isUltra;
    }

    this.matFoliage.map = isUltra ? this.foliageDetailTex : null;
    this.matFoliage.bumpMap = isUltra ? this.foliageDetailTex : null;
    this.matFoliage.bumpScale = isUltra ? 0.24 : 0.0;
    this.matFoliage.roughness = isUltra ? 0.84 : 0.9;
    const fUniforms = this.matFoliage.userData.foliageUniforms as
      | { uUltra: { value: number }; uTime: { value: number }; uSunDir: { value: THREE.Vector3 } }
      | undefined;
    if (fUniforms) {
      fUniforms.uUltra.value = isUltra ? 1.0 : 0.0;
    }
    this.matFoliage.needsUpdate = true;

    this.matOakBark.bumpMap = isUltra ? this.furrowedBarkTex : null;
    this.matOakBark.bumpScale = isUltra ? 0.14 : 0.0;
    this.matOakBark.needsUpdate = true;

    this.matPineBark.bumpMap = isUltra ? this.furrowedBarkTex : null;
    this.matPineBark.bumpScale = isUltra ? 0.14 : 0.0;
    this.matPineBark.needsUpdate = true;

    this.matBirchBark.bumpMap = isUltra ? this.birchBarkTex : null;
    this.matBirchBark.bumpScale = isUltra ? 0.10 : 0.0;
    this.matBirchBark.needsUpdate = true;
  }

  updateGraphicsVisuals(timeSec: number, sunDir: THREE.Vector3): void {
    const fUniforms = this.matFoliage.userData.foliageUniforms as
      | { uUltra: { value: number }; uTime: { value: number }; uSunDir: { value: THREE.Vector3 } }
      | undefined;
    if (fUniforms && fUniforms.uUltra.value > 0.5) {
      fUniforms.uTime.value = timeSec;
      fUniforms.uSunDir.value.copy(sunDir).normalize();
    }
  }
}
