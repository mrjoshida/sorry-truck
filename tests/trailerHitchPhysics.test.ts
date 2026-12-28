import { describe, expect, it } from 'vitest';
import { PLANET_RADIUS } from '../src/world/PlanetMath';
import {
  MAX_JACKKNIFE_RAD,
  TRAILER_TONGUE_LEN,
  TRUCK_HITCH_BACK_OFFSET,
  attachTrailerBehindTruck,
  stepTrailerHitch,
  type Vec3,
} from '../src/world/TrailerHitchPhysics';

function len3(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function normalize3(v: Vec3): Vec3 {
  const l = len3(v);
  return [v[0] / l, v[1] / l, v[2] / l];
}

function projectTangent(v: Vec3, up: Vec3): Vec3 {
  const d = dot3(v, up);
  return normalize3([v[0] - up[0] * d, v[1] - up[1] * d, v[2] - up[2] * d]);
}

function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

describe('TrailerHitchPhysics (Small Earth R=110m)', () => {
  it('grounds trailer on PLANET_RADIUS with exact hitch-to-trailer spacing and converges straight', () => {
    let truckPos: Vec3 = [0, PLANET_RADIUS, 0];
    const truckFwd: Vec3 = [0, 0, 1];
    let state = attachTrailerBehindTruck(truckPos, truckFwd, 0);

    // Seed an initial kinked angle and confirm straight driving converges it toward 0
    state = { ...state, angularVelRad: 1.2, jackknifeAngleRad: 0.45 };
    const dt = 1 / 60;
    for (let i = 0; i < 180; i++) {
      const up = normalize3(truckPos);
      const fwd = projectTangent(truckFwd, up);
      truckPos = normalize3([
        truckPos[0] + fwd[0] * 24 * dt,
        truckPos[1] + fwd[1] * 24 * dt,
        truckPos[2] + fwd[2] * 24 * dt,
      ]).map((c) => c * PLANET_RADIUS) as Vec3;

      state = stepTrailerHitch(state, {
        dt,
        truckPos,
        truckForward: fwd,
        truckSpeed: 24,
        truckLateralVel: 0,
        truckAltitude: 0,
        isDrifting: false,
        steerInput: 0,
      });

      expect(len3(state.trailerPos)).toBeCloseTo(PLANET_RADIUS, 2);
      expect(dist3(state.hitchPos, state.trailerPos)).toBeCloseTo(TRAILER_TONGUE_LEN, 1);
      expect(dist3(truckPos, state.hitchPos)).toBeCloseTo(TRUCK_HITCH_BACK_OFFSET, 1);
    }

    expect(Math.abs(state.jackknifeAngleRad)).toBeLessThan(0.08);
  });

  it('swings wide during hard drifting to build whipIntensity01 > 0.35', () => {
    let truckPos: Vec3 = [PLANET_RADIUS, 0, 0];
    let truckFwd: Vec3 = [0, 0, 1];
    let state = attachTrailerBehindTruck(truckPos, truckFwd, 0);
    let maxWhip = 0;
    const dt = 1 / 60;

    for (let i = 0; i < 90; i++) {
      const up = normalize3(truckPos);
      truckFwd = projectTangent(truckFwd, up);
      truckPos = normalize3([
        truckPos[0] + truckFwd[0] * 26 * dt,
        truckPos[1] + truckFwd[1] * 26 * dt,
        truckPos[2] + truckFwd[2] * 26 * dt,
      ]).map((c) => c * PLANET_RADIUS) as Vec3;

      state = stepTrailerHitch(state, {
        dt,
        truckPos,
        truckForward: truckFwd,
        truckSpeed: 26,
        truckLateralVel: -9.5,
        isDrifting: true,
        steerInput: 1.0,
      });
      maxWhip = Math.max(maxWhip, state.whipIntensity01);
    }

    expect(maxWhip).toBeGreaterThan(0.35);
    expect(Math.abs(state.jackknifeAngleRad)).toBeGreaterThan(0.25);
  });

  it('hard-clamps jackknife angle within ±MAX_JACKKNIFE_RAD with zero NaN', () => {
    const truckPos: Vec3 = [PLANET_RADIUS, 0, 0];
    const truckFwd: Vec3 = [0, 0, 1];
    let state = attachTrailerBehindTruck(truckPos, truckFwd, 0);

    for (let i = 0; i < 160; i++) {
      state = stepTrailerHitch(state, {
        dt: 1 / 60,
        truckPos,
        truckForward: truckFwd,
        truckSpeed: 34,
        truckLateralVel: i < 80 ? -30 : 30,
        isDrifting: true,
        steerInput: i < 80 ? 1 : -1,
      });
      expect(Number.isFinite(state.jackknifeAngleRad)).toBe(true);
      expect(Number.isFinite(state.angularVelRad)).toBe(true);
      expect(Math.abs(state.jackknifeAngleRad)).toBeLessThanOrEqual(MAX_JACKKNIFE_RAD + 1e-6);
    }
  });

  it('stays finite, tangent, and pole-flip-free when driving directly over North and South Poles', () => {
    let truckPos: Vec3 = [0, 0, PLANET_RADIUS];
    let truckFwd: Vec3 = [0, 1, 0];
    let state = attachTrailerBehindTruck(truckPos, truckFwd, 0);
    const dt = 1 / 60;

    // Drive a full meridian loop crossing both exact +Y (North Pole) and -Y (South Pole)
    for (let i = 0; i < 360; i++) {
      const prevFwd = truckFwd;
      truckPos = normalize3([
        truckPos[0] + truckFwd[0] * 30 * dt,
        truckPos[1] + truckFwd[1] * 30 * dt,
        truckPos[2] + truckFwd[2] * 30 * dt,
      ]).map((c) => c * PLANET_RADIUS) as Vec3;
      const up = normalize3(truckPos);
      truckFwd = projectTangent(truckFwd, up);
      expect(dot3(truckFwd, prevFwd)).toBeGreaterThan(0.9);

      state = stepTrailerHitch(state, {
        dt,
        truckPos,
        truckForward: truckFwd,
        truckSpeed: 30,
        isDrifting: i % 50 < 15,
        steerInput: i % 50 < 15 ? 0.5 : 0,
      });

      for (const v of [state.hitchPos, state.trailerPos, state.trailerForward, state.trailerTailPos]) {
        expect(Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])).toBe(true);
      }
      const trUp = normalize3(state.trailerPos);
      expect(Math.abs(dot3(state.trailerForward, trUp))).toBeLessThan(1e-4);
      expect(dot3(state.trailerForward, truckFwd)).toBeGreaterThan(0.2);
    }
  });
});
