import * as THREE from 'three';

export type RampApproachResult = 'launch' | 'back_hit' | 'none';

export interface RampEvalInput {
  truckPos: THREE.Vector3;
  truckVel: THREE.Vector3;
  truckAlt: number;
  rampPos: THREE.Vector3;
  /** Unit vector pointing UP the ramp slope (from low entry lip to high jump lip). */
  rampForward: THREE.Vector3;
  /** Optional oriented lateral axis for exact rectangular footprint testing. */
  rampRight?: THREE.Vector3;
  radius?: number;
  halfWidth?: number;
  halfLength?: number;
  minSpeed?: number;
  maxAlt?: number;
}

const _delta = new THREE.Vector3();
const _velDir = new THREE.Vector3();

/**
 * Evaluates a directional one-way jump ramp.
 * - Approaching from the low lip along `rampForward` launches the rig.
 * - Approaching from the high back side opposes `rampForward` and triggers a solid wall bounce.
 * - Sideways approaches or low speeds pass through as `'none'`.
 */
export function evaluateDirectionalRamp(input: RampEvalInput): {
  kind: RampApproachResult;
  approachDot: number;
  speed: number;
} {
  const maxAlt = input.maxAlt ?? 1.35;
  if (input.truckAlt > maxAlt) {
    return { kind: 'none', approachDot: 0, speed: input.truckVel.length() };
  }

  _delta.copy(input.truckPos).sub(input.rampPos);
  if (
    input.rampRight &&
    typeof input.halfWidth === 'number' &&
    typeof input.halfLength === 'number'
  ) {
    const lx = Math.abs(_delta.dot(input.rampRight));
    const lz = Math.abs(_delta.dot(input.rampForward));
    if (lx > input.halfWidth || lz > input.halfLength) {
      return { kind: 'none', approachDot: 0, speed: input.truckVel.length() };
    }
  } else {
    const radius = input.radius ?? 4.5;
    if (_delta.lengthSq() > radius * radius) {
      return { kind: 'none', approachDot: 0, speed: input.truckVel.length() };
    }
  }

  const speed = input.truckVel.length();
  if (speed < 1.5) {
    return { kind: 'none', approachDot: 0, speed };
  }

  _velDir.copy(input.truckVel).multiplyScalar(1 / speed);
  const approachDot = _velDir.dot(input.rampForward);
  const minSpeed = input.minSpeed ?? 12.0;

  if (approachDot >= 0.42 && speed >= minSpeed) {
    return { kind: 'launch', approachDot, speed };
  }
  if (approachDot <= -0.35 && speed >= 6.0) {
    return { kind: 'back_hit', approachDot, speed };
  }
  return { kind: 'none', approachDot, speed };
}

/**
 * Returns the world-space uphill launch vector for the collapsed gas station canopy.
 * `roofPivot.rotation.z = tiltRad` raises local +X (`canopyRight`) when `tiltRad > 0`
 * and lowers it when `tiltRad < 0`.
 */
export function getCanopyRampDirection(
  canopyRight: THREE.Vector3,
  tiltRad: number,
): THREE.Vector3 {
  return canopyRight
    .clone()
    .multiplyScalar(tiltRad >= 0 ? 1 : -1)
    .normalize();
}
