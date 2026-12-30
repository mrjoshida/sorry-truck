import * as THREE from 'three';
import type { BuildingCollider } from './BuildingArchitect';

export interface ChopperSwatResult {
  swatted: boolean;
  viaShockwave: boolean;
  dollars: number;
  label: string;
  headline: string;
}

export interface RooftopShearHit {
  buildingId: number;
  hitPos: THREE.Vector3;
  tangentPush: THREE.Vector3;
  dollars: number;
  label: string;
}

export interface AirSlamResult {
  triggered: boolean;
  radiusM: number;
  label: string;
}

export const CHOPPER_SWAT_BODY_RADIUS_M = 8.8;
export const CHOPPER_SWAT_WAVE_RADIUS_M = 15.5;
export const CHOPPER_SWAT_MIN_ALT_M = 1.4;
export const CHOPPER_SWAT_WAVE_MIN_ALT_M = 1.1;
export const CHOPPER_SWAT_DOLLARS = 50_000;
export const ROOFTOP_SHEAR_DOLLARS = 18_000;
export const AIR_SLAM_MIN_PEAK_ALT_M = 2.8;

const _delta = new THREE.Vector3();
const _up = new THREE.Vector3();
const _push = new THREE.Vector3();

/**
 * Pure evaluator for midair News Chopper swats (direct airborne ram OR midair
 * "I'M SORRRY!" shockwave blast near the low-swooping news helicopter).
 */
export function evaluateChopperSwat(params: {
  truckPos: THREE.Vector3;
  truckAlt: number;
  chopperPos: THREE.Vector3;
  chopperActive: boolean;
  chopperSwatted: boolean;
  apologyBurstActive: boolean;
}): ChopperSwatResult {
  if (!params.chopperActive || params.chopperSwatted) {
    return { swatted: false, viaShockwave: false, dollars: 0, label: '', headline: '' };
  }

  const distSq = params.truckPos.distanceToSquared(params.chopperPos);

  if (
    params.truckAlt >= CHOPPER_SWAT_MIN_ALT_M &&
    distSq <= CHOPPER_SWAT_BODY_RADIUS_M * CHOPPER_SWAT_BODY_RADIUS_M
  ) {
    return {
      swatted: true,
      viaShockwave: false,
      dollars: CHOPPER_SWAT_DOLLARS,
      label: 'CHOPPER SWAT!!',
      headline: 'RIG SWATS NEWS CHOPPER OUT OF MIDAIR!',
    };
  }

  if (
    params.apologyBurstActive &&
    params.truckAlt >= CHOPPER_SWAT_WAVE_MIN_ALT_M &&
    distSq <= CHOPPER_SWAT_WAVE_RADIUS_M * CHOPPER_SWAT_WAVE_RADIUS_M
  ) {
    return {
      swatted: true,
      viaShockwave: true,
      dollars: CHOPPER_SWAT_DOLLARS,
      label: 'SKY SORRY SWAT!!',
      headline: 'MIDAIR APOLOGY BLASTS NEWS CHOPPER OUT OF THE SKY!',
    };
  }

  return { swatted: false, viaShockwave: false, dollars: 0, label: '', headline: '' };
}

/**
 * Pure evaluator for airborne semi rooftop shearing against intact buildings.
 * Triggers when the flying rig skims the upper roofline band without killing
 * jump momentum.
 */
export function evaluateRooftopShear(params: {
  truckPos: THREE.Vector3;
  truckForward: THREE.Vector3;
  truckAlt: number;
  buildings: readonly BuildingCollider[];
  recentShearIds: Set<number>;
}): RooftopShearHit | null {
  if (params.truckAlt < 2.2) return null;

  const truckLen = params.truckPos.length();
  if (truckLen < 1e-4) return null;
  _up.copy(params.truckPos).divideScalar(truckLen);

  for (const b of params.buildings) {
    if (b.demolished || b.landmarkKind !== undefined) continue;
    if (b.buildingId === undefined || params.recentShearIds.has(b.buildingId)) continue;

    const h = b.height ?? 7.5;
    const minBand = Math.max(2.2, h - 2.2);
    const maxBand = h + 2.8;
    if (params.truckAlt < minBand || params.truckAlt > maxBand) continue;

    // Project delta onto the local sphere tangent plane at the building
    _delta.subVectors(params.truckPos, b.pos);
    _delta.addScaledVector(_up, -_delta.dot(_up));

    const maxHorizR = Math.hypot(b.hx, b.hz) + 2.6;
    if (_delta.lengthSq() > maxHorizR * maxHorizR) continue;

    _push.copy(_delta);
    if (_push.lengthSq() < 1e-4) {
      _push.copy(params.truckForward).negate();
    } else {
      _push.normalize();
    }

    const hitPos = b.pos.clone().addScaledVector(_up, Math.max(1.5, h * 0.55));
    return {
      buildingId: b.buildingId,
      hitPos,
      tangentPush: _push.clone(),
      dollars: ROOFTOP_SHEAR_DOLLARS,
      label: 'ROOFTOP SHEAR!!',
    };
  }

  return null;
}

/**
 * Pure evaluator for Big Air Touchdown Slam shockwaves when the semi crashes
 * back down from a tall jump.
 */
export function evaluateAirSlam(params: {
  landedBigAir: boolean;
  peakAirAlt: number;
}): AirSlamResult {
  if (!params.landedBigAir && params.peakAirAlt < AIR_SLAM_MIN_PEAK_ALT_M) {
    return { triggered: false, radiusM: 0, label: '' };
  }

  const radiusM = THREE.MathUtils.clamp(
    8.5 + (params.peakAirAlt - 2.2) * 1.4,
    8.5,
    14.0,
  );
  return {
    triggered: true,
    radiusM,
    label: params.peakAirAlt >= 5.2 ? 'FROM THE TOP ROPE!!' : 'AIR SLAM!!',
  };
}
