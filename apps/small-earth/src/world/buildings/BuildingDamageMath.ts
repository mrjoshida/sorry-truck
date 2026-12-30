import type * as THREE from 'three';
import { PLANET_RADIUS } from '../PlanetMath';

export type BuildingStyle = 'brick' | 'commercial' | 'slate' | 'house';

export interface BuildingCollider {
  pos: THREE.Vector3;
  right: THREE.Vector3;
  forward: THREE.Vector3;
  hx: number;
  hz: number;
  radius: number;
  height?: number;
  buildingId?: number;
  landmarkKind?:
    | 'water_tower'
    | 'bridge_pier'
    | 'lighthouse'
    | 'silo'
    | 'billboard'
    | 'container_stack';
  landmarkId?: number;
  demolishable?: boolean;
  demolished?: boolean;
}

export interface BuildingDestructionEvent {
  pos: THREE.Vector3;
  up: THREE.Vector3;
  dollars: number;
  label: string;
  stage: number;
  demolished: boolean;
  headline: string;
}

export interface StageImpactEvaluation {
  triggered: boolean;
  nextStage: number;
  dollars: number;
  label: string;
  debrisCount: number;
  demolished: boolean;
  headline: string;
}

export interface FacadeFacePlacement {
  axis: 'x' | 'z';
  sign: 1 | -1;
  offsetX: number;
  offsetZ: number;
  rotY: number;
}

export interface NearestBuildingOptions {
  demolishableOnly?: boolean;
  intactOnly?: boolean;
}

export const BUILDING_MIN_IMPACT_SPEED = 6.5;
export const BUILDING_IMPACT_COOLDOWN = 2.5;
export const BUILDING_MAX_STAGE = 3;
export const BUILDING_DEBRIS_POOL_SIZE = 320;
export const BUILDING_RUBBLE_POOL_SIZE = 192;
export const BUILDING_VISIBILITY_DIST = 108;
export const BUILDING_DEBRIS_GRAVITY = 24.0;
export const BUILDING_DEBRIS_FLOOR_RADIUS = PLANET_RADIUS + 0.15;
export const BUILDING_DEMOLISHABLE_MAX_HEIGHT = 8.5;
export const BUILDING_SHUDDER_DURATION = 0.45;
export const BUILDING_COLLAPSE_DURATION = 1.1;
export const BUILDING_STAGE2_TILT_RAD = (4 * Math.PI) / 180;
export const BUILDING_COLLAPSE_TILT_RAD = (16 * Math.PI) / 180;

const STAGE1_HEADLINE = 'LOCAL STOREFRONT SHATTERS IN DUSK HIT';
const STAGE2_HEADLINE = 'BRICK FACADE CRUMBLES ONTO MAIN STREET';
const STAGE3_DEMOLISH_HEADLINE = 'BUILDING FLATTENED! TRUCK PLOWS RUINS';
const STAGE3_TOWER_HEADLINE = 'DOWNTOWN TOWER PANCAKES! DUST PLUME UP';

/**
 * Pure deterministic stage-transition evaluator for 3-stage building destruction.
 * Stage 0 -> 1: Storefront/awning/glass shatter (+$6,500, 24+ chunks).
 * Stage 1 -> 2: Parapet/rooftop/chimney crumble + ~4 deg tilt (+$10,000, 30+ chunks).
 * Stage 2 -> 3: Full demolition collapse (+$25,000, 48+ slabs) or tall tower pancake (+$22,000).
 */
export function evaluateBuildingStageImpact(
  currentStage: number,
  cooldownRemaining: number,
  impactSpeed: number,
  demolishable = true,
): StageImpactEvaluation {
  if (
    !Number.isFinite(impactSpeed) ||
    !Number.isFinite(cooldownRemaining) ||
    currentStage >= BUILDING_MAX_STAGE ||
    cooldownRemaining > 0 ||
    impactSpeed < BUILDING_MIN_IMPACT_SPEED
  ) {
    return {
      triggered: false,
      nextStage: currentStage,
      dollars: 0,
      label: '',
      debrisCount: 0,
      demolished: false,
      headline: '',
    };
  }

  const speedBonus = Math.floor(Math.max(0, impactSpeed - BUILDING_MIN_IMPACT_SPEED) * 0.35);
  if (currentStage <= 0) {
    return {
      triggered: true,
      nextStage: 1,
      dollars: 6500,
      label: 'STOREFRONT SMASHED!',
      debrisCount: Math.min(30, Math.max(24, 24 + speedBonus)),
      demolished: false,
      headline: STAGE1_HEADLINE,
    };
  }

  if (currentStage === 1) {
    return {
      triggered: true,
      nextStage: 2,
      dollars: 10000,
      label: 'FACADE CRUMBLED!',
      debrisCount: Math.min(38, Math.max(30, 30 + speedBonus)),
      demolished: false,
      headline: STAGE2_HEADLINE,
    };
  }

  if (demolishable) {
    return {
      triggered: true,
      nextStage: 3,
      dollars: 25000,
      label: 'BUILDING DEMOLISHED!!',
      debrisCount: Math.min(60, Math.max(48, 48 + speedBonus)),
      demolished: true,
      headline: STAGE3_DEMOLISH_HEADLINE,
    };
  }

  return {
    triggered: true,
    nextStage: 3,
    dollars: 22000,
    label: 'TOWER PANCAKED!!',
    debrisCount: Math.min(60, Math.max(48, 48 + speedBonus)),
    demolished: false,
    headline: STAGE3_TOWER_HEADLINE,
  };
}

/**
 * Choose which of a building's 4 vertical faces best matches `hitNormal` so the
 * hidden crack/scorch scar decal reveals directly on the impacted wall.
 */
export function selectFacadeFace(
  hitNormal: THREE.Vector3,
  right: THREE.Vector3,
  forward: THREE.Vector3,
  hx: number,
  hz: number,
  skinOffset = 0.06,
): FacadeFacePlacement {
  const dotFwd = hitNormal.dot(forward);
  const dotRight = hitNormal.dot(right);

  if (Math.abs(dotFwd) >= Math.abs(dotRight)) {
    // In Three.js / PlanetMath tangent basis, +forward aligns with local -Z.
    const sign: 1 | -1 = dotFwd >= 0 ? -1 : 1;
    return {
      axis: 'z',
      sign,
      offsetX: 0,
      offsetZ: sign * (hz + skinOffset),
      rotY: sign > 0 ? 0 : Math.PI,
    };
  }

  const sign: 1 | -1 = dotRight >= 0 ? 1 : -1;
  return {
    axis: 'x',
    sign,
    offsetX: sign * (hx + skinOffset),
    offsetZ: 0,
    rotY: sign > 0 ? Math.PI / 2 : -Math.PI / 2,
  };
}

/**
 * Pure spherical gravity + surface bounce integrator for one debris chunk.
 * Mutates `pos` and `vel` in-place to avoid per-frame allocations.
 */
export function stepSphericalDebris(
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  dt: number,
  gravity = BUILDING_DEBRIS_GRAVITY,
  floorRadius = BUILDING_DEBRIS_FLOOR_RADIUS,
): boolean {
  let r = pos.length();
  if (r < 1e-4) return false;
  const invR = 1 / r;
  const nx = pos.x * invR;
  const ny = pos.y * invR;
  const nz = pos.z * invR;

  vel.x -= nx * gravity * dt;
  vel.y -= ny * gravity * dt;
  vel.z -= nz * gravity * dt;

  pos.x += vel.x * dt;
  pos.y += vel.y * dt;
  pos.z += vel.z * dt;

  r = pos.length();
  if (r < floorRadius && r > 1e-4) {
    const fInvR = 1 / r;
    const fnx = pos.x * fInvR;
    const fny = pos.y * fInvR;
    const fnz = pos.z * fInvR;

    pos.x = fnx * floorRadius;
    pos.y = fny * floorRadius;
    pos.z = fnz * floorRadius;

    const vn = vel.x * fnx + vel.y * fny + vel.z * fnz;
    if (vn < 0) {
      const vtX = vel.x - fnx * vn;
      const vtY = vel.y - fny * vn;
      const vtZ = vel.z - fnz * vn;
      const bounce = -vn * 0.34;
      const friction = 0.76;
      vel.x = vtX * friction + fnx * bounce;
      vel.y = vtY * friction + fny * bounce;
      vel.z = vtZ * friction + fnz * bounce;
      return true;
    }
  }
  return false;
}
