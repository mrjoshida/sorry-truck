import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { evaluateDirectionalRamp, getCanopyRampDirection } from '../src/world/RampPhysics';

describe('RampPhysics directional ramp evaluation', () => {
  const rampPos = new THREE.Vector3(0, 110, 0);
  const rampFwd = new THREE.Vector3(0, 0, -1); // Low lip at +Z, high jump lip at -Z
  const rampRight = new THREE.Vector3(1, 0, 0);

  it('launches only from the low entry lip and bounces back from the high rear wall', () => {
    // Straight up the ramp from low side -> launch
    const launch = evaluateDirectionalRamp({
      truckPos: new THREE.Vector3(0, 110, 1),
      truckVel: new THREE.Vector3(0, 0, -22),
      truckAlt: 0,
      rampPos,
      rampForward: rampFwd,
      rampRight,
      halfWidth: 2.8,
      halfLength: 4.1,
      minSpeed: 12,
    });
    expect(launch.kind).toBe('launch');
    expect(launch.approachDot).toBeCloseTo(1, 4);

    // Driven into the high back side -> back_hit (never launch!)
    const backHit = evaluateDirectionalRamp({
      truckPos: new THREE.Vector3(0, 110, -1),
      truckVel: new THREE.Vector3(0, 0, 18),
      truckAlt: 0,
      rampPos,
      rampForward: rampFwd,
      rampRight,
      halfWidth: 2.8,
      halfLength: 4.1,
      minSpeed: 12,
    });
    expect(backHit.kind).toBe('back_hit');
    expect(backHit.approachDot).toBeCloseTo(-1, 4);

    // Sideways pass -> none
    const sideways = evaluateDirectionalRamp({
      truckPos: new THREE.Vector3(0, 110, 0),
      truckVel: new THREE.Vector3(20, 0, 0),
      truckAlt: 0,
      rampPos,
      rampForward: rampFwd,
      rampRight,
      halfWidth: 2.8,
      halfLength: 4.1,
      minSpeed: 12,
    });
    expect(sideways.kind).toBe('none');

    // Too slow uphill -> none
    const tooSlow = evaluateDirectionalRamp({
      truckPos: new THREE.Vector3(0, 110, 0),
      truckVel: new THREE.Vector3(0, 0, -8),
      truckAlt: 0,
      rampPos,
      rampForward: rampFwd,
      rampRight,
      halfWidth: 2.8,
      halfLength: 4.1,
      minSpeed: 12,
    });
    expect(tooSlow.kind).toBe('none');
  });

  it('derives the collapsed canopy uphill direction from tilt sign', () => {
    const right = new THREE.Vector3(1, 0, 0);
    expect(getCanopyRampDirection(right, 0.24).x).toBeCloseTo(1, 4);
    expect(getCanopyRampDirection(right, -0.24).x).toBeCloseTo(-1, 4);
  });
});
