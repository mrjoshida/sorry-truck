import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  AIR_SLAM_MIN_PEAK_ALT_M,
  CHOPPER_SWAT_DOLLARS,
  ROOFTOP_SHEAR_DOLLARS,
  evaluateAirSlam,
  evaluateChopperSwat,
  evaluateRooftopShear,
} from '../src/world/MidairCollisionSystem';
import { PLANET_RADIUS } from '../src/world/PlanetMath';
import type { BuildingCollider } from '../src/world/BuildingArchitect';

describe('MidairCollisionSystem', () => {
  it('detects direct midair chopper swat when airborne and close', () => {
    const res = evaluateChopperSwat({
      truckPos: new THREE.Vector3(0, PLANET_RADIUS + 6.0, 0),
      truckAlt: 6.0,
      chopperPos: new THREE.Vector3(3, PLANET_RADIUS + 9.0, 2),
      chopperActive: true,
      chopperSwatted: false,
      apologyBurstActive: false,
    });
    expect(res.swatted).toBe(true);
    expect(res.viaShockwave).toBe(false);
    expect(res.dollars).toBe(CHOPPER_SWAT_DOLLARS);
    expect(res.label).toBe('CHOPPER SWAT!!');
  });

  it('rejects chopper swat when too low, inactive, or already swatted', () => {
    const base = {
      truckPos: new THREE.Vector3(0, PLANET_RADIUS + 0.5, 0),
      truckAlt: 0.5,
      chopperPos: new THREE.Vector3(0, PLANET_RADIUS + 2.0, 0),
      chopperActive: true,
      chopperSwatted: false,
      apologyBurstActive: true,
    };
    expect(evaluateChopperSwat(base).swatted).toBe(false);
    expect(
      evaluateChopperSwat({ ...base, truckAlt: 5.0, chopperActive: false }).swatted,
    ).toBe(false);
    expect(
      evaluateChopperSwat({ ...base, truckAlt: 5.0, chopperSwatted: true }).swatted,
    ).toBe(false);
  });

  it('detects midair apology shockwave chopper swat at extended radius', () => {
    const res = evaluateChopperSwat({
      truckPos: new THREE.Vector3(0, PLANET_RADIUS + 3.0, 0),
      truckAlt: 3.0,
      chopperPos: new THREE.Vector3(0, PLANET_RADIUS + 14.5, 5.0), // ~12.5m away
      chopperActive: true,
      chopperSwatted: false,
      apologyBurstActive: true,
    });
    expect(res.swatted).toBe(true);
    expect(res.viaShockwave).toBe(true);
    expect(res.label).toBe('SKY SORRY SWAT!!');
  });

  it('detects rooftop shear inside the upper roofline band and respects dedup set', () => {
    const building: BuildingCollider = {
      pos: new THREE.Vector3(0, PLANET_RADIUS + 4.0, 0),
      right: new THREE.Vector3(1, 0, 0),
      forward: new THREE.Vector3(0, 0, 1),
      hx: 4.5,
      hz: 4.5,
      radius: 6.4,
      height: 8.0,
      buildingId: 7,
      demolished: false,
    };

    const hit = evaluateRooftopShear({
      truckPos: new THREE.Vector3(2.0, PLANET_RADIUS + 7.4, 1.0),
      truckForward: new THREE.Vector3(0, 0, 1),
      truckAlt: 7.4,
      buildings: [building],
      recentShearIds: new Set(),
    });
    expect(hit).not.toBeNull();
    expect(hit?.buildingId).toBe(7);
    expect(hit?.dollars).toBe(ROOFTOP_SHEAR_DOLLARS);

    expect(
      evaluateRooftopShear({
        truckPos: new THREE.Vector3(2.0, PLANET_RADIUS + 7.4, 1.0),
        truckForward: new THREE.Vector3(0, 0, 1),
        truckAlt: 7.4,
        buildings: [building],
        recentShearIds: new Set([7]),
      }),
    ).toBeNull();

    expect(
      evaluateRooftopShear({
        truckPos: new THREE.Vector3(2.0, PLANET_RADIUS + 2.5, 1.0),
        truckForward: new THREE.Vector3(0, 0, 1),
        truckAlt: 2.5,
        buildings: [building],
        recentShearIds: new Set(),
      }),
    ).toBeNull();
  });

  it('evaluates Air Slam threshold and clamps shockwave radius cleanly', () => {
    expect(evaluateAirSlam({ landedBigAir: false, peakAirAlt: 1.5 }).triggered).toBe(false);
    const mid = evaluateAirSlam({ landedBigAir: false, peakAirAlt: AIR_SLAM_MIN_PEAK_ALT_M });
    expect(mid.triggered).toBe(true);
    expect(mid.radiusM).toBeGreaterThanOrEqual(8.5);
    expect(mid.label).toBe('AIR SLAM!!');

    const huge = evaluateAirSlam({ landedBigAir: true, peakAirAlt: 11.0 });
    expect(huge.triggered).toBe(true);
    expect(huge.radiusM).toBeLessThanOrEqual(14.0);
    expect(huge.label).toBe('FROM THE TOP ROPE!!');
  });
});
