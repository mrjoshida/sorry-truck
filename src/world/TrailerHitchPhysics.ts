import { PLANET_RADIUS } from './PlanetMath';

export type Vec3 = [number, number, number];

export const TRUCK_HITCH_BACK_OFFSET = 3.25;
export const TRAILER_TONGUE_LEN = 3.35;
export const TRAILER_TAIL_OFFSET = 3.2;
export const MAX_JACKKNIFE_RAD = 1.05;

const SOFT_JACKKNIFE_RAD = 0.78;

export interface TrailerHitchState {
  hitchPos: Vec3;
  trailerPos: Vec3;
  trailerForward: Vec3;
  trailerTailPos: Vec3;
  trailerAlt: number;
  jackknifeAngleRad: number;
  angularVelRad: number;
  whipIntensity01: number;
  wheelSpin: number;
}

export interface TrailerHitchStepInput {
  dt: number;
  truckPos: Vec3;
  truckForward: Vec3;
  truckSpeed: number;
  truckLateralVel?: number;
  truckAltitude?: number;
  isDrifting?: boolean;
  steerInput?: number;
}

function len3(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function normalizeInto(v: Vec3, fallback: Vec3 = [0, 1, 0]): Vec3 {
  const l = len3(v);
  if (!Number.isFinite(l) || l < 1e-6) {
    return [fallback[0], fallback[1], fallback[2]];
  }
  return [v[0] / l, v[1] / l, v[2] / l];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function scaleToRadius(v: Vec3, r: number): Vec3 {
  const n = normalizeInto(v, [0, 1, 0]);
  return [n[0] * r, n[1] * r, n[2] * r];
}

function projectTangent(v: Vec3, up: Vec3): Vec3 {
  const d = dot3(v, up);
  const p: Vec3 = [v[0] - up[0] * d, v[1] - up[1] * d, v[2] - up[2] * d];
  if (dot3(p, p) < 1e-10) {
    const ref: Vec3 = Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    return normalizeInto(cross3(ref, up), [0, 0, 1]);
  }
  return normalizeInto(p, [0, 0, 1]);
}

function rotateAroundAxis(v: Vec3, axisUnit: Vec3, angleRad: number): Vec3 {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const cr = cross3(axisUnit, v);
  const dt = dot3(axisUnit, v);
  return [
    v[0] * c + cr[0] * s + axisUnit[0] * dt * (1 - c),
    v[1] * c + cr[1] * s + axisUnit[1] * dt * (1 - c),
    v[2] * c + cr[2] * s + axisUnit[2] * dt * (1 - c),
  ];
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function createInitialTrailerHitchState(): TrailerHitchState {
  return attachTrailerBehindTruck([0, PLANET_RADIUS, 0], [0, 0, 1], 0);
}

/** Place the articulated logging trailer straight behind the truck's rear hitch point on Small Earth. */
export function attachTrailerBehindTruck(
  truckPos: Vec3,
  truckForward: Vec3,
  truckAltitude = 0,
): TrailerHitchState {
  const safeAlt = Number.isFinite(truckAltitude) ? Math.max(0, truckAltitude * 0.72) : 0;
  const r = PLANET_RADIUS + safeAlt;
  const truckUp = normalizeInto(truckPos, [0, 1, 0]);
  const fwd = projectTangent(truckForward, truckUp);
  const hitchPos = scaleToRadius(
    [
      truckPos[0] - fwd[0] * TRUCK_HITCH_BACK_OFFSET,
      truckPos[1] - fwd[1] * TRUCK_HITCH_BACK_OFFSET,
      truckPos[2] - fwd[2] * TRUCK_HITCH_BACK_OFFSET,
    ],
    r,
  );
  const hitchUp = normalizeInto(hitchPos, truckUp);
  const trailerFwd = projectTangent(fwd, hitchUp);
  const trailerPos = scaleToRadius(
    [
      hitchPos[0] - trailerFwd[0] * TRAILER_TONGUE_LEN,
      hitchPos[1] - trailerFwd[1] * TRAILER_TONGUE_LEN,
      hitchPos[2] - trailerFwd[2] * TRAILER_TONGUE_LEN,
    ],
    r,
  );
  const trailerUp = normalizeInto(trailerPos, hitchUp);
  const finalFwd = projectTangent(trailerFwd, trailerUp);
  const trailerTailPos = scaleToRadius(
    [
      trailerPos[0] - finalFwd[0] * TRAILER_TAIL_OFFSET,
      trailerPos[1] - finalFwd[1] * TRAILER_TAIL_OFFSET,
      trailerPos[2] - finalFwd[2] * TRAILER_TAIL_OFFSET,
    ],
    r,
  );

  return {
    hitchPos,
    trailerPos,
    trailerForward: finalFwd,
    trailerTailPos,
    trailerAlt: safeAlt,
    jackknifeAngleRad: 0,
    angularVelRad: 0,
    whipIntensity01: 0,
    wheelSpin: 0,
  };
}

/**
 * Pure headless spherical tangent-plane articulated hitch solver on Small Earth (R = 110m).
 * Supports drift tail-whip angular momentum, damped jackknife clamping, and pole-safe transport.
 */
export function stepTrailerHitch(
  state: TrailerHitchState,
  input: TrailerHitchStepInput,
): TrailerHitchState {
  const dt = Number.isFinite(input.dt) ? clamp(input.dt, 0, 0.05) : 0;
  if (dt <= 0) return state;

  const targetAlt =
    Number.isFinite(input.truckAltitude) && input.truckAltitude! > 0
      ? input.truckAltitude! * 0.72
      : 0;
  const altLerp = 1 - Math.exp(-8.5 * dt);
  const trailerAlt = state.trailerAlt + (targetAlt - state.trailerAlt) * altLerp;
  const r = PLANET_RADIUS + Math.max(0, trailerAlt);

  const truckUp = normalizeInto(input.truckPos, [0, 1, 0]);
  const truckFwd = projectTangent(input.truckForward, truckUp);
  const hitchPos = scaleToRadius(
    [
      input.truckPos[0] - truckFwd[0] * TRUCK_HITCH_BACK_OFFSET,
      input.truckPos[1] - truckFwd[1] * TRUCK_HITCH_BACK_OFFSET,
      input.truckPos[2] - truckFwd[2] * TRUCK_HITCH_BACK_OFFSET,
    ],
    r,
  );
  const hitchUp = normalizeInto(hitchPos, truckUp);
  const truckFwdAtHitch = projectTangent(truckFwd, hitchUp);
  const truckRightAtHitch = normalizeInto(cross3(truckFwdAtHitch, hitchUp), [1, 0, 0]);

  // Parallel-transport previous trailer heading onto hitch tangent plane (pole-safe)
  const prevFwd = projectTangent(state.trailerForward, hitchUp);

  // Geometric pull direction from previous trailer center toward the hitch pin
  const deltaToHitch: Vec3 = [
    hitchPos[0] - state.trailerPos[0],
    hitchPos[1] - state.trailerPos[1],
    hitchPos[2] - state.trailerPos[2],
  ];
  const dHitch = len3(deltaToHitch);
  const followDir = dHitch > 0.05 ? projectTangent(deltaToHitch, hitchUp) : prevFwd;

  const safeSpeed = Number.isFinite(input.truckSpeed) ? Math.max(0, Math.abs(input.truckSpeed)) : 0;
  const followBlend = clamp((safeSpeed / 12.0) * 5.2 * dt, 0, 0.85);
  const blendedFwd = normalizeInto(
    [
      prevFwd[0] + (followDir[0] - prevFwd[0]) * followBlend,
      prevFwd[1] + (followDir[1] - prevFwd[1]) * followBlend,
      prevFwd[2] + (followDir[2] - prevFwd[2]) * followBlend,
    ],
    truckFwdAtHitch,
  );

  // Signed jackknife angle in hitch tangent plane: + = nose angled right / tail swung left
  const fwdDot = clamp(dot3(blendedFwd, truckFwdAtHitch), -1, 1);
  const rightDot = dot3(blendedFwd, truckRightAtHitch);
  let angle = Math.atan2(rightDot, fwdDot);

  // Centrifugal drift whip torque
  const isDrifting = Boolean(input.isDrifting);
  const steer = Number.isFinite(input.steerInput) ? clamp(input.steerInput!, -1, 1) : 0;
  const latVel = Number.isFinite(input.truckLateralVel) ? input.truckLateralVel! : 0;
  const driftTorque =
    (isDrifting ? steer * (safeSpeed / 16) * 5.8 : steer * (safeSpeed / 26) * 1.4) -
    latVel * 0.24;

  // Soft spring restoring toward zero jackknife angle (stronger past SOFT_JACKKNIFE_RAD)
  const overSoft = Math.max(0, Math.abs(angle) - SOFT_JACKKNIFE_RAD);
  const springK = 3.2 + overSoft * 12.0;
  const prevAngVel = Number.isFinite(state.angularVelRad) ? state.angularVelRad : 0;
  let angVel = prevAngVel + (driftTorque - angle * springK) * dt;
  const damp = isDrifting ? 2.4 : 4.2;
  angVel *= Math.exp(-damp * dt);
  angle += angVel * dt;

  // Hard-clamp jackknife angle and absorb outward angular velocity
  if (angle > MAX_JACKKNIFE_RAD) {
    angle = MAX_JACKKNIFE_RAD;
    if (angVel > 0) angVel *= 0.2;
  } else if (angle < -MAX_JACKKNIFE_RAD) {
    angle = -MAX_JACKKNIFE_RAD;
    if (angVel < 0) angVel *= 0.2;
  }

  // Rotate truckFwdAtHitch by signed angle around hitchUp (positive rightDot = -angle around up)
  const nextFwdAtHitch = projectTangent(
    rotateAroundAxis(truckFwdAtHitch, hitchUp, -angle),
    hitchUp,
  );
  const trailerPos = scaleToRadius(
    [
      hitchPos[0] - nextFwdAtHitch[0] * TRAILER_TONGUE_LEN,
      hitchPos[1] - nextFwdAtHitch[1] * TRAILER_TONGUE_LEN,
      hitchPos[2] - nextFwdAtHitch[2] * TRAILER_TONGUE_LEN,
    ],
    r,
  );
  const trailerUp = normalizeInto(trailerPos, hitchUp);
  const trailerForward = projectTangent(nextFwdAtHitch, trailerUp);
  const trailerTailPos = scaleToRadius(
    [
      trailerPos[0] - trailerForward[0] * TRAILER_TAIL_OFFSET,
      trailerPos[1] - trailerForward[1] * TRAILER_TAIL_OFFSET,
      trailerPos[2] - trailerForward[2] * TRAILER_TAIL_OFFSET,
    ],
    r,
  );

  // Whip intensity combines angular velocity & jackknife sweep angle (scaled down when slow)
  const speedGate = clamp((safeSpeed - 4.0) / 14.0, 0, 1);
  const rawWhip = (Math.abs(angVel) * 0.42 + Math.abs(angle) * 0.58) * speedGate;
  const whipIntensity01 = clamp(rawWhip, 0, 1);
  const wheelSpin = state.wheelSpin + safeSpeed * dt * 1.9;

  return {
    hitchPos,
    trailerPos,
    trailerForward,
    trailerTailPos,
    trailerAlt,
    jackknifeAngleRad: angle,
    angularVelRad: angVel,
    whipIntensity01,
    wheelSpin,
  };
}
