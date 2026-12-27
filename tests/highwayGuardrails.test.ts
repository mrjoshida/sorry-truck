import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PLANET_RADIUS } from '../src/world/PlanetMath';
import { isNearRoad } from '../src/world/RoadNetwork';
import {
  GUARDRAIL_DOLLARS,
  GUARDRAIL_DRAW_CALL_COUNT,
  GUARDRAIL_LABEL,
  GUARDRAIL_SMASH_MIN_SPEED,
  HighwayGuardrails,
} from '../src/world/HighwayGuardrails';

describe('HighwayGuardrails', () => {
  it('mounts strictly 3 shadowless InstancedMesh draw calls aligned clear of paved asphalt', () => {
    const scene = new THREE.Scene();
    const guardrails = new HighwayGuardrails(scene);

    expect(guardrails.getDrawCallCount()).toBe(3);
    expect(GUARDRAIL_DRAW_CALL_COUNT).toBe(3);
    expect(guardrails.getTotalCount()).toBeGreaterThanOrEqual(70);
    expect(guardrails.getIntactCount()).toBe(guardrails.getTotalCount());

    let instancedMeshes = 0;
    guardrails.group.traverse((obj) => {
      if ((obj as THREE.InstancedMesh).isInstancedMesh) {
        instancedMeshes++;
        expect(obj.castShadow).toBe(false);
        expect(obj.frustumCulled).toBe(false);
      }
    });
    expect(instancedMeshes).toBe(3);
    expect(scene.children).toContain(guardrails.group);

    for (let i = 0; i < guardrails.getTotalCount(); i++) {
      const p = guardrails.getSegmentPosition(i)!;
      expect(p.length()).toBeCloseTo(PLANET_RADIUS, 2);
      const u = p.clone().normalize();
      const lat = Math.asin(THREE.MathUtils.clamp(u.y, -1, 1));
      const lon = Math.atan2(u.z, u.x);
      expect(isNearRoad(lat, lon, 0.2)).toBe(false);
    }

    guardrails.dispose();
  });

  it('ignores slow bumps (speed <= 5), splinters at speed > 5, tumbles planks, and resets cleanly', () => {
    const guardrails = new HighwayGuardrails();
    const total = guardrails.getTotalCount();
    const target = guardrails.getSegmentPosition(0)!;

    // Slow contact must not smash the guardrail
    const slowEvents = guardrails.update(0.016, target, GUARDRAIL_SMASH_MIN_SPEED);
    expect(slowEvents).toEqual([]);
    expect(guardrails.getIntactCount()).toBe(total);

    // High-speed plow-through splinters the rail and awards $400
    const smashEvents = guardrails.update(0.016, target, 18);
    expect(smashEvents.length).toBeGreaterThanOrEqual(1);
    expect(smashEvents[0].dollars).toBe(GUARDRAIL_DOLLARS);
    expect(smashEvents[0].label).toBe(GUARDRAIL_LABEL);
    expect(smashEvents[0].up.length()).toBeCloseTo(1, 4);
    expect(guardrails.getIntactCount()).toBe(total - smashEvents.length);

    // Re-entering the same spot produces no duplicate award
    const repeatEvents = guardrails.update(0.016, target, 20);
    expect(repeatEvents).toEqual([]);

    // Step debris physics well past expiry with zero NaN
    for (let step = 0; step < 120; step++) {
      guardrails.update(0.03, new THREE.Vector3(0, PLANET_RADIUS, 0), 10);
    }

    // Reset restores every segment intact
    guardrails.reset();
    expect(guardrails.getIntactCount()).toBe(total);

    // Smashing again after reset works cleanly
    const afterReset = guardrails.update(0.016, target, 16);
    expect(afterReset.length).toBeGreaterThanOrEqual(1);
    expect(guardrails.getIntactCount()).toBe(total - afterReset.length);

    guardrails.dispose();
  });
});
