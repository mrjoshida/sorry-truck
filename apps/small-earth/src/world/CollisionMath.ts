import * as THREE from 'three';
import type { BuildingCollider } from './BuildingArchitect';

export interface ObbHit {
  tangentPush: THREE.Vector3;
  hitPos: THREE.Vector3;
  pen: number;
  lever: number;
}

export interface WallSlideResponse {
  velocity: THREE.Vector3;
  impactSpeed: number;
  isHardSlam: boolean;
}

const _delta = new THREE.Vector3();
const _frontCenter = new THREE.Vector3();
const _rearCenter = new THREE.Vector3();

/**
 * Exact 2D tangent-plane circle-vs-OBB collision check against a building collider.
 * Respects `b.demolished` and actual `b.height` so tall towers still block big-air jumps.
 */
export function resolveCircleBuildingOBB(
  pos: THREE.Vector3,
  radius: number,
  altitude: number,
  b: BuildingCollider,
  lever = 0,
): ObbHit | null {
  if (b.demolished) return null;
  const clearanceH = b.height ?? 6.0;
  if (altitude > clearanceH + 0.4) return null;

  // Include building height & jump altitude in 3D broadphase so tall towers still block big-air jumps.
  const broadDist = b.radius + radius + 2.0 + clearanceH + Math.abs(altitude);
  _delta.copy(pos).sub(b.pos);
  if (_delta.lengthSq() > broadDist * broadDist) return null;

  const lx = _delta.dot(b.right);
  const lz = _delta.dot(b.forward);
  if (Math.abs(lx) > b.hx + radius || Math.abs(lz) > b.hz + radius) return null;
  const cx = THREE.MathUtils.clamp(lx, -b.hx, b.hx);
  const cz = THREE.MathUtils.clamp(lz, -b.hz, b.hz);
  const dx = lx - cx;
  const dz = lz - cz;
  const dSq = dx * dx + dz * dz;

  if (dSq >= radius * radius) return null;

  let nx = 0;
  let nz = 0;
  let pen = 0;
  if (dSq > 1e-5) {
    const d = Math.sqrt(dSq);
    nx = dx / d;
    nz = dz / d;
    pen = radius - d;
  } else {
    // Inside box fallback: push out along nearest face
    const ox = b.hx - Math.abs(lx);
    const oz = b.hz - Math.abs(lz);
    if (ox < oz) {
      nx = lx >= 0 ? 1 : -1;
      pen = ox + radius;
    } else {
      nz = lz >= 0 ? 1 : -1;
      pen = oz + radius;
    }
  }

  const tangentPush = b.right
    .clone()
    .multiplyScalar(nx)
    .addScaledVector(b.forward, nz)
    .normalize();
  const hitPos = pos.clone().addScaledVector(tangentPush, pen - radius);
  return { tangentPush, hitPos, pen, lever };
}

/**
 * 2-sphere capsule collision check matched to the 6.4m x 2.3m semi-truck.
 * Front sphere (lever = +1) hugs the skull nose; rear sphere (lever = -1) hugs the tail.
 */
export function resolveTruckCapsuleBuilding(
  truckPos: THREE.Vector3,
  truckForward: THREE.Vector3,
  altitude: number,
  b: BuildingCollider,
): ObbHit | null {
  _frontCenter.copy(truckPos).addScaledVector(truckForward, 1.45);
  _rearCenter.copy(truckPos).addScaledVector(truckForward, -1.35);

  const frontHit = resolveCircleBuildingOBB(_frontCenter, 1.45, altitude, b, 1);
  const rearHit = resolveCircleBuildingOBB(_rearCenter, 1.45, altitude, b, -1);

  if (!frontHit) return rearHit;
  if (!rearHit) return frontHit;
  return frontHit.pen >= rearHit.pen ? frontHit : rearHit;
}

/**
 * Splits velocity into normal vs tangential components so glancing wall brushes
 * scrape smoothly along buildings instead of pinballing the truck backwards.
 */
export function computeWallSlideResponse(
  velocity: THREE.Vector3,
  tangentPush: THREE.Vector3,
): WallSlideResponse {
  const vN = velocity.dot(tangentPush);
  const vT = velocity.clone().addScaledVector(tangentPush, -vN);

  if (vN >= 0) {
    return { velocity: velocity.clone(), impactSpeed: 0, isHardSlam: false };
  }

  const impactSpeed = -vN;
  if (impactSpeed <= 8.5) {
    const bounceN = Math.max(0.6, impactSpeed * 0.16);
    const outVel = vT.multiplyScalar(0.94).addScaledVector(tangentPush, bounceN);
    return { velocity: outVel, impactSpeed, isHardSlam: false };
  }

  const restitution = Math.min(0.42, 0.22 + (impactSpeed - 8.5) * 0.012);
  const tangentKeep = Math.max(0.62, 0.88 - (impactSpeed - 8.5) * 0.014);
  const outVel = vT
    .multiplyScalar(tangentKeep)
    .addScaledVector(tangentPush, impactSpeed * restitution + 1.4);
  return { velocity: outVel, impactSpeed, isHardSlam: true };
}
