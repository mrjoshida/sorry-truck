import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { BuildingCollider } from '../src/world/BuildingArchitect';
import { PLANET_RADIUS } from '../src/world/PlanetMath';
import {
  computeWallSlideResponse,
  resolveCircleBuildingOBB,
  resolveTruckCapsuleBuilding,
} from '../src/world/CollisionMath';

function makeBuilding(overrides: Partial<BuildingCollider> = {}): BuildingCollider {
  const hx = overrides.hx ?? 4;
  const hz = overrides.hz ?? 4;
  return {
    pos: new THREE.Vector3(0, PLANET_RADIUS, 0),
    right: new THREE.Vector3(1, 0, 0),
    forward: new THREE.Vector3(0, 0, -1),
    hx,
    hz,
    radius: Math.hypot(hx, hz),
    height: 12,
    ...overrides,
  };
}

describe('CollisionMath', () => {
  it('slides cleanly on glancing wall scrapes while bouncing hard on head-on slams', () => {
    const push = new THREE.Vector3(1, 0, 0);

    // Glancing brush: -3 normal, -26 tangential
    const glancing = computeWallSlideResponse(new THREE.Vector3(-3, 0, -26), push);
    expect(glancing.isHardSlam).toBe(false);
    expect(glancing.impactSpeed).toBeCloseTo(3, 4);
    expect(Math.abs(glancing.velocity.z)).toBeGreaterThan(24);
    expect(glancing.velocity.x).toBeGreaterThan(0);

    // Head-on slam: -25 normal, -4 tangential
    const slam = computeWallSlideResponse(new THREE.Vector3(-25, 0, -4), push);
    expect(slam.isHardSlam).toBe(true);
    expect(slam.impactSpeed).toBeCloseTo(25, 4);
    expect(slam.velocity.x).toBeGreaterThan(6);
  });

  it('uses a 2-sphere capsule for the semi so nose/tail register without wide side air-gaps', () => {
    const b = makeBuilding({ hx: 3, hz: 3 });
    const fwd = new THREE.Vector3(0, 0, -1);

    // Side pass at x = 4.9 (2.15m single sphere would hit since 4.9 < 5.15; r=1.45 capsule clears 4.45)
    const sideClear = resolveTruckCapsuleBuilding(
      new THREE.Vector3(4.9, PLANET_RADIUS, 0),
      fwd,
      0,
      b,
    );
    expect(sideClear).toBeNull();

    // Front nose graze at z = 5.4 (front sphere at z = 3.95 reaches 3.95 - 1.45 = 2.5 < 3.0)
    const noseHit = resolveTruckCapsuleBuilding(
      new THREE.Vector3(0, PLANET_RADIUS, 5.4),
      fwd,
      0,
      b,
    );
    expect(noseHit).not.toBeNull();
    expect(noseHit!.lever).toBe(1);

    // Rear tail graze at z = -5.3 (rear sphere at z = -3.95 reaches -2.5)
    const rearHit = resolveTruckCapsuleBuilding(
      new THREE.Vector3(0, PLANET_RADIUS, -5.3),
      fwd,
      0,
      b,
    );
    expect(rearHit).not.toBeNull();
    expect(rearHit!.lever).toBe(-1);
  });

  it('respects actual building height for jump clearance and skips demolished ruins', () => {
    const tall = makeBuilding({ height: 18 });
    const short = makeBuilding({ height: 4 });
    const ruins = makeBuilding({ height: 18, demolished: true });

    // Jumping at 8m clears short building but still collides with tall downtown tower
    expect(resolveCircleBuildingOBB(new THREE.Vector3(0, PLANET_RADIUS + 8, 2), 1.5, 8, tall)).not.toBeNull();
    expect(resolveCircleBuildingOBB(new THREE.Vector3(0, PLANET_RADIUS + 8, 2), 1.5, 8, short)).toBeNull();
    expect(resolveCircleBuildingOBB(new THREE.Vector3(0, PLANET_RADIUS, 2), 1.5, 0, ruins)).toBeNull();
  });
});
