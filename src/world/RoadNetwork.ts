import * as THREE from 'three';
import { PLANET_RADIUS, surfaceTransformMatrix } from './PlanetMath';

export const ROAD_ID_NONE = 0;
export const ROAD_ID_EQUATORIAL = 1;
export const ROAD_ID_RIDGEWAY = 2;
export const ROAD_ID_COASTAL = 3;
export const ROAD_ID_ROUNDABOUT = 4;

export const ROAD_EQUATORIAL_HALF_WIDTH = 7.6;
export const ROAD_EQUATORIAL_SHOULDER_WIDTH = 1.7;
export const ROAD_SCENIC_HALF_WIDTH = 5.8;
export const ROAD_SCENIC_SHOULDER_WIDTH = 1.5;

export const ROUNDABOUT_OUTER_RADIUS = 13.5;
export const ROUNDABOUT_SHOULDER_WIDTH = 1.65;
export const ROUNDABOUT_INNER_RADIUS = 4.2;

export const SCENIC_MEANDER_AMP = 0.045;
export const SCENIC_MEANDER_FREQ = 3;

const INV_R = 1 / PLANET_RADIUS;
const EQ_MAX_DOT = (ROAD_EQUATORIAL_HALF_WIDTH + ROAD_EQUATORIAL_SHOULDER_WIDTH) * INV_R + 0.008;
// Slightly wider early-out bound accounting for meander amplitude (0.045) & slope factor
const SCENIC_MAX_DOT =
  (ROAD_SCENIC_HALF_WIDTH + ROAD_SCENIC_SHOULDER_WIDTH) * INV_R * 1.04 + SCENIC_MEANDER_AMP + 0.012;
const ROUNDABOUT_OUTER_CHECK_DOT = Math.cos(
  (ROUNDABOUT_OUTER_RADIUS + ROUNDABOUT_SHOULDER_WIDTH + 1.5) * INV_R,
);
const ROUNDABOUT_MAX_ABS_Y =
  (ROUNDABOUT_OUTER_RADIUS + ROUNDABOUT_SHOULDER_WIDTH + 1.5) * INV_R;
const ROUNDABOUT_INNER_CHECK_DOT = Math.cos(ROUNDABOUT_OUTER_RADIUS * INV_R);

const CIRCUMFERENCE = Math.PI * 2 * PLANET_RADIUS;
// Integer dash counts eliminate any longitude wrap seam around full 360° loops
const EQ_DASH_PERIOD = CIRCUMFERENCE / 102;
const EQ_DASH_ON = EQ_DASH_PERIOD * 0.52;
const SCENIC_DASH_PERIOD = CIRCUMFERENCE / 108;
const SCENIC_DASH_ON = SCENIC_DASH_PERIOD * 0.5;
const RB_RING_DASH_PERIOD = (Math.PI * 2 * 8.85) / 16;
const RB_RING_DASH_ON = RB_RING_DASH_PERIOD * 0.52;

interface BeltwayFrame {
  roadId: number;
  nx: number;
  ny: number;
  nz: number;
  ux: number;
  uy: number;
  uz: number;
  vx: number;
  vy: number;
  vz: number;
  halfWidth: number;
  shoulderWidth: number;
  meanderAmp: number;
}

function makeBeltway(
  roadId: number,
  rawNx: number,
  rawNy: number,
  rawNz: number,
  halfWidth: number,
  shoulderWidth: number,
): BeltwayFrame {
  const nLen = Math.hypot(rawNx, rawNy, rawNz);
  const nx = rawNx / nLen;
  const ny = rawNy / nLen;
  const nz = rawNz / nLen;

  // Choose u = normalize((0, 1, 0) x n) so both equatorial intersections lie at angle = 0 and PI,
  // guaranteeing sin(3 * angle) == 0 dead-center inside every equatorial roundabout!
  const rawUx = nz;
  const rawUy = 0;
  const rawUz = -nx;
  const uLen = Math.hypot(rawUx, rawUy, rawUz);
  const ux = rawUx / uLen;
  const uy = rawUy / uLen;
  const uz = rawUz / uLen;

  // v = n x u completes the right-handed orthonormal frame (u, v, n)
  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;

  return {
    roadId,
    nx,
    ny,
    nz,
    ux,
    uy,
    uz,
    vx,
    vy,
    vz,
    halfWidth,
    shoulderWidth,
    meanderAmp: SCENIC_MEANDER_AMP,
  };
}

const RIDGEWAY = makeBeltway(
  ROAD_ID_RIDGEWAY,
  0.18,
  0.72,
  0.67,
  ROAD_SCENIC_HALF_WIDTH,
  ROAD_SCENIC_SHOULDER_WIDTH,
);

const COASTAL = makeBeltway(
  ROAD_ID_COASTAL,
  -0.62,
  0.64,
  -0.45,
  ROAD_SCENIC_HALF_WIDTH,
  ROAD_SCENIC_SHOULDER_WIDTH,
);

const SCENIC_BELTWAYS: readonly BeltwayFrame[] = [RIDGEWAY, COASTAL];

interface RoundaboutDef {
  cx: number;
  cy: number;
  cz: number;
}

// 4 major equatorial 3D great-circle intersections: +/-(n0 x n1) and +/-(n0 x n2).
// Because u1/u2 are aligned with n0 x n1 and n0 x n2, both meandering beltways enter
// every roundabout at meander == 0 (dead center, zero twisted join).
const ROUNDABOUTS: readonly RoundaboutDef[] = [
  { cx: RIDGEWAY.ux, cy: RIDGEWAY.uy, cz: RIDGEWAY.uz },
  { cx: -RIDGEWAY.ux, cy: -RIDGEWAY.uy, cz: -RIDGEWAY.uz },
  { cx: COASTAL.ux, cy: COASTAL.uy, cz: COASTAL.uz },
  { cx: -COASTAL.ux, cy: -COASTAL.uy, cz: -COASTAL.uz },
];

export interface RoadSample {
  onRoad: boolean;
  isShoulder: boolean;
  isCenterline: boolean;
  isDash: boolean;
  isRoundabout: boolean;
  roadId: number;
  distMeters: number;
}

/**
 * Pure fast evaluation of a meandering 3D spherical beltway using triple-angle
 * polynomials (zero Math.acos, zero Math.atan2, zero Math.sin on the hot distance test).
 * Returns perpendicular surface distance in meters from the curve centerline.
 */
function evalBeltwayDistMeters(
  b: BeltwayFrame,
  px: number,
  py: number,
  pz: number,
  extraMarginMeters = 0,
): number {
  const maxDot =
    extraMarginMeters <= 0
      ? SCENIC_MAX_DOT
      : (b.halfWidth + b.shoulderWidth + extraMarginMeters) * INV_R * 1.05 + b.meanderAmp + 0.02;
  const dotN = px * b.nx + py * b.ny + pz * b.nz;
  if (Math.abs(dotN) > maxDot) return 999;

  const c = px * b.ux + py * b.uy + pz * b.uz;
  const s = px * b.vx + py * b.vy + pz * b.vz;
  const r2 = c * c + s * s;
  if (r2 < 1e-6) return 999;

  const invR = 1 / Math.sqrt(r2);
  const invR3 = invR * invR * invR;
  const c2 = c * c;
  const s2 = s * s;
  // Triple-angle identities: sin(3t) = s*(3c^2 - s^2)/r^3, cos(3t) = c*(c^2 - 3s^2)/r^3
  const sin3 = s * (3 * c2 - s2) * invR3;
  const cos3 = c * (c2 - 3 * s2) * invR3;

  const diff = dotN - b.meanderAmp * sin3;
  const slope = SCENIC_MEANDER_FREQ * b.meanderAmp * cos3;
  return (Math.abs(diff) * PLANET_RADIUS) / Math.sqrt(1 + slope * slope);
}

/** Signed tangent distance in meters from a roundabout center using chord-to-arc speed math. */
function roundaboutDistMeters(rb: RoundaboutDef, px: number, py: number, pz: number): number {
  const dx = px - rb.cx;
  const dy = py - rb.cy;
  const dz = pz - rb.cz;
  // For small central angles (<= 16m on R=110m -> <= 0.145 rad), chord*R matches arc*R within < 0.1%.
  return Math.sqrt(dx * dx + dy * dy + dz * dz) * PLANET_RADIUS;
}

function evalBeltwayArcMeters(b: BeltwayFrame, px: number, py: number, pz: number): number {
  const c = px * b.ux + py * b.uy + pz * b.uz;
  const s = px * b.vx + py * b.vy + pz * b.vz;
  let angle = Math.atan2(s, c);
  if (angle < 0) angle += Math.PI * 2;
  return angle * PLANET_RADIUS;
}

/**
 * Zero-allocation road evaluator writing directly into `out`.
 * Computes exact 3D unit-sphere great-circle + harmonic-meander + roundabout geometry
 * with ZERO `Math.acos` calls and zero pole pinching.
 */
export function sampleRoadInto(
  ux: number,
  uy: number,
  uz: number,
  out: RoadSample,
): RoadSample {
  out.onRoad = false;
  out.isShoulder = false;
  out.isCenterline = false;
  out.isDash = false;
  out.isRoundabout = false;
  out.roadId = ROAD_ID_NONE;
  out.distMeters = 999;

  // Evaluate the 3 highways (no Math.acos: |dot| * R matches arc length within < 0.2% near roads)
  const eqDist = Math.abs(uy) <= EQ_MAX_DOT ? Math.abs(uy) * PLANET_RADIUS : 999;
  const ridgeDist = evalBeltwayDistMeters(RIDGEWAY, ux, uy, uz);
  const coastalDist = evalBeltwayDistMeters(COASTAL, ux, uy, uz);

  // Determine nearest road surface and shoulder
  let bestRoadId = ROAD_ID_NONE;
  let bestDist = 999;
  let roadsOnPoint = 0;

  if (eqDist <= ROAD_EQUATORIAL_HALF_WIDTH) {
    roadsOnPoint++;
    bestRoadId = ROAD_ID_EQUATORIAL;
    bestDist = eqDist;
  }
  if (ridgeDist <= ROAD_SCENIC_HALF_WIDTH) {
    roadsOnPoint++;
    if (bestRoadId === ROAD_ID_NONE || ridgeDist < bestDist) {
      bestRoadId = ROAD_ID_RIDGEWAY;
      bestDist = ridgeDist;
    }
  }
  if (coastalDist <= ROAD_SCENIC_HALF_WIDTH) {
    roadsOnPoint++;
    if (bestRoadId === ROAD_ID_NONE || coastalDist < bestDist) {
      bestRoadId = ROAD_ID_COASTAL;
      bestDist = coastalDist;
    }
  }

  // Check the 4 smooth paved roundabouts (equator |uy| guard skips ~85% of pixels immediately)
  let rbDist = 999;
  if (Math.abs(uy) <= ROUNDABOUT_MAX_ABS_Y) {
    for (let i = 0; i < ROUNDABOUTS.length; i++) {
      const rb = ROUNDABOUTS[i];
      const dot = ux * rb.cx + uy * rb.cy + uz * rb.cz;
      if (dot >= ROUNDABOUT_OUTER_CHECK_DOT) {
        const d = roundaboutDistMeters(rb, ux, uy, uz);
        if (d < rbDist) rbDist = d;
      }
    }
  }

  // Inner landscaped rotary island cuts out incoming highway lanes cleanly
  if (rbDist < ROUNDABOUT_INNER_RADIUS) {
    out.onRoad = false;
    out.isRoundabout = true;
    out.isShoulder = rbDist >= ROUNDABOUT_INNER_RADIUS - 0.62;
    out.roadId = ROAD_ID_ROUNDABOUT;
    out.distMeters = rbDist;
    return out;
  }

  // Paved roundabout ring surface
  if (rbDist <= ROUNDABOUT_OUTER_RADIUS) {
    out.onRoad = true;
    out.isRoundabout = true;
    out.roadId = ROAD_ID_ROUNDABOUT;
    out.distMeters = rbDist;
    // White dashed lane/yield ring centered midway around the rotary
    if (Math.abs(rbDist - 8.85) < 0.22) {
      // Compute crisp dash phase only on the tiny ring band
      let bestRb = ROUNDABOUTS[0];
      let bestDot = -2;
      for (let i = 0; i < ROUNDABOUTS.length; i++) {
        const rb = ROUNDABOUTS[i];
        const dot = ux * rb.cx + uy * rb.cy + uz * rb.cz;
        if (dot > bestDot) {
          bestDot = dot;
          bestRb = rb;
        }
      }
      // Project onto local tangent (east/north relative to equator roundabout)
      const tx = -bestRb.cz;
      const tz = bestRb.cx;
      const dx = ux - bestRb.cx;
      const dy = uy - bestRb.cy;
      const dz = uz - bestRb.cz;
      const localX = dx * tx + dz * tz;
      const localY = dy;
      const ang = Math.atan2(localY, localX) + Math.PI;
      const arc = ang * 8.85;
      if (arc % RB_RING_DASH_PERIOD < RB_RING_DASH_ON) out.isDash = true;
    }
    return out;
  }

  // Incoming highway asphalt punches smoothly through the roundabout outer curb
  if (bestRoadId !== ROAD_ID_NONE) {
    out.onRoad = true;
    out.roadId = bestRoadId;
    out.distMeters = bestDist;

    // Suppress paint stripes inside the overlapping core of Ridgeway x Coastal crossroads
    if (roadsOnPoint === 1 && rbDist > ROUNDABOUT_OUTER_RADIUS) {
      if (bestRoadId === ROAD_ID_EQUATORIAL) {
        // Wide enough separation so both stripes + dark gap stay razor crisp at 2048x1024
        if (bestDist >= 0.36 && bestDist <= 0.78) {
          out.isCenterline = true;
        } else if (Math.abs(bestDist - 3.95) <= 0.22) {
          let ang = Math.atan2(uz, ux);
          if (ang < 0) ang += Math.PI * 2;
          if ((ang * PLANET_RADIUS) % EQ_DASH_PERIOD < EQ_DASH_ON) {
            out.isDash = true;
          }
        }
      } else {
        const beltway = bestRoadId === ROAD_ID_RIDGEWAY ? RIDGEWAY : COASTAL;
        if (bestDist <= 0.22) {
          const arc = evalBeltwayArcMeters(beltway, ux, uy, uz);
          if (arc % SCENIC_DASH_PERIOD < SCENIC_DASH_ON) {
            out.isCenterline = true;
            out.isDash = true;
          }
        }
      }
    }
    return out;
  }

  // Check concrete curbs & gravel shoulders (road or outer roundabout ring)
  let bestShoulderRoad = ROAD_ID_NONE;
  let bestShoulderDist = 999;

  if (rbDist <= ROUNDABOUT_OUTER_RADIUS + ROUNDABOUT_SHOULDER_WIDTH) {
    bestShoulderRoad = ROAD_ID_ROUNDABOUT;
    bestShoulderDist = rbDist;
    out.isRoundabout = true;
  }

  const eqShoulderMax = ROAD_EQUATORIAL_HALF_WIDTH + ROAD_EQUATORIAL_SHOULDER_WIDTH;
  if (eqDist <= eqShoulderMax) {
    const excess = eqDist - ROAD_EQUATORIAL_HALF_WIDTH;
    if (bestShoulderRoad === ROAD_ID_NONE || excess < bestShoulderDist - ROAD_EQUATORIAL_HALF_WIDTH) {
      bestShoulderRoad = ROAD_ID_EQUATORIAL;
      bestShoulderDist = eqDist;
      out.isRoundabout = false;
    }
  }

  const scShoulderMax = ROAD_SCENIC_HALF_WIDTH + ROAD_SCENIC_SHOULDER_WIDTH;
  if (ridgeDist <= scShoulderMax) {
    if (bestShoulderRoad === ROAD_ID_NONE || ridgeDist < bestShoulderDist) {
      bestShoulderRoad = ROAD_ID_RIDGEWAY;
      bestShoulderDist = ridgeDist;
      out.isRoundabout = false;
    }
  }
  if (coastalDist <= scShoulderMax) {
    if (bestShoulderRoad === ROAD_ID_NONE || coastalDist < bestShoulderDist) {
      bestShoulderRoad = ROAD_ID_COASTAL;
      bestShoulderDist = coastalDist;
      out.isRoundabout = false;
    }
  }

  if (bestShoulderRoad !== ROAD_ID_NONE) {
    out.isShoulder = true;
    out.roadId = bestShoulderRoad;
    out.distMeters = bestShoulderDist;
    return out;
  }

  // Record closest road distance when nearby (useful for tests & soft verge transitions)
  out.distMeters = Math.min(eqDist, ridgeDist, coastalDist, rbDist);
  return out;
}

/**
 * Sample the 3D spherical road network at unit-sphere direction `(ux, uy, uz)`.
 * Pass an optional reusable `out` object in tight loops to avoid allocations.
 */
export function sampleRoadAtUnit(
  ux: number,
  uy: number,
  uz: number,
  out?: RoadSample,
): RoadSample {
  if (out) return sampleRoadInto(ux, uy, uz, out);
  return sampleRoadInto(ux, uy, uz, {
    onRoad: false,
    isShoulder: false,
    isCenterline: false,
    isDash: false,
    isRoundabout: false,
    roadId: ROAD_ID_NONE,
    distMeters: 999,
  });
}

/**
 * Check whether `(lat, lon)` (radians) sits on any road, roundabout, or within
 * `marginMeters` of the road asphalt edge.
 */
export function isNearRoad(lat: number, lon: number, marginMeters = 0): boolean {
  const cosLat = Math.cos(lat);
  const ux = cosLat * Math.cos(lon);
  const uy = Math.sin(lat);
  const uz = cosLat * Math.sin(lon);

  if (Math.abs(uy) <= (ROAD_EQUATORIAL_HALF_WIDTH + marginMeters) * INV_R) {
    return true;
  }
  const ridgeDist = evalBeltwayDistMeters(RIDGEWAY, ux, uy, uz, marginMeters);
  if (ridgeDist <= ROAD_SCENIC_HALF_WIDTH + marginMeters) {
    return true;
  }
  const coastalDist = evalBeltwayDistMeters(COASTAL, ux, uy, uz, marginMeters);
  if (coastalDist <= ROAD_SCENIC_HALF_WIDTH + marginMeters) {
    return true;
  }
  for (let i = 0; i < ROUNDABOUTS.length; i++) {
    const rb = ROUNDABOUTS[i];
    if (roundaboutDistMeters(rb, ux, uy, uz) <= ROUNDABOUT_OUTER_RADIUS + marginMeters) {
      return true;
    }
  }
  return false;
}

const FOOTPRINT_OFFSETS_13: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
  [-0.5, -0.5],
  [0.5, -0.5],
  [-0.5, 0.5],
  [0.5, 0.5],
];

const _fpMat = new THREE.Matrix4();
const _fpPoint = new THREE.Vector3();
const _fpSample: RoadSample = {
  onRoad: false,
  isShoulder: false,
  isCenterline: false,
  isDash: false,
  isRoundabout: false,
  roadId: ROAD_ID_NONE,
  distMeters: 999,
};

/**
 * Check a 13-point OBB grid (center, 4 corners, 4 edge midpoints, 4 quarter-points)
 * transformed via `surfaceTransformMatrix` against BOTH `isNearRoad(..., marginMeters)`
 * and `sampleRoadAtUnit` (zero asphalt, zero shoulder, zero roundabout ring).
 */
export function isOrientedFootprintClearOfRoads(
  lat: number,
  lon: number,
  heading: number,
  hx: number,
  hz: number,
  marginMeters = 2.2,
): boolean {
  const mat = surfaceTransformMatrix(lat, lon, heading, 0);
  _fpMat.copy(mat);
  for (let i = 0; i < FOOTPRINT_OFFSETS_13.length; i++) {
    const [fx, fz] = FOOTPRINT_OFFSETS_13[i];
    _fpPoint.set(fx * hx, 0, fz * hz).applyMatrix4(_fpMat).normalize();
    sampleRoadInto(_fpPoint.x, _fpPoint.y, _fpPoint.z, _fpSample);
    if (_fpSample.onRoad || _fpSample.isShoulder || _fpSample.isRoundabout) {
      return false;
    }
    const pLat = Math.asin(THREE.MathUtils.clamp(_fpPoint.y, -1, 1));
    const pLon = Math.atan2(_fpPoint.z, _fpPoint.x);
    if (isNearRoad(pLat, pLon, marginMeters)) {
      return false;
    }
  }
  return true;
}

/** Returns fresh unit-sphere center vectors for the 4 paved roundabout/rotary intersections. */
export function getRoundaboutCenters(): THREE.Vector3[] {
  return ROUNDABOUTS.map((rb) => new THREE.Vector3(rb.cx, rb.cy, rb.cz));
}

/** Returns fresh unit-length normal vectors for the 2 tilted scenic meandering beltways. */
export function getScenicBeltwayNormals(): THREE.Vector3[] {
  return SCENIC_BELTWAYS.map((b) => new THREE.Vector3(b.nx, b.ny, b.nz));
}

/**
 * Returns the exact unit-sphere centerline point on scenic beltway `beltwayIndex` (`0` = Ridgeway,
 * `1` = Coastal Switchback) at azimuth `angleRad`, useful for routing traffic and roadside clusters.
 */
export function getScenicBeltwayPoint(
  beltwayIndex: number,
  angleRad: number,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  const b = SCENIC_BELTWAYS[Math.abs(beltwayIndex) % SCENIC_BELTWAYS.length];
  const sinPhi = b.meanderAmp * Math.sin(SCENIC_MEANDER_FREQ * angleRad);
  const cosPhi = Math.sqrt(Math.max(0, 1 - sinPhi * sinPhi));
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  return target
    .set(
      cosPhi * (cosA * b.ux + sinA * b.vx) + sinPhi * b.nx,
      cosPhi * (cosA * b.uy + sinA * b.vy) + sinPhi * b.ny,
      cosPhi * (cosA * b.uz + sinA * b.vz) + sinPhi * b.nz,
    )
    .normalize();
}

/** Expose whether a unit point lies inside a roundabout inner landscaped island (non-road). */
export function isInsideRoundaboutIsland(ux: number, uy: number, uz: number): boolean {
  for (let i = 0; i < ROUNDABOUTS.length; i++) {
    const rb = ROUNDABOUTS[i];
    if (ux * rb.cx + uy * rb.cy + uz * rb.cz >= ROUNDABOUT_INNER_CHECK_DOT) {
      if (roundaboutDistMeters(rb, ux, uy, uz) < ROUNDABOUT_INNER_RADIUS) return true;
    }
  }
  return false;
}
