import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BystanderCrowd } from '../src/entities/BystanderCrowd';
import { surfacePoint } from '../src/world/PlanetMath';

describe('BystanderCrowd (instanced PNW archetypes & behaviors)', () => {
  it('renders 65 stylized bystanders + cup pool in exactly 6 draw calls', () => {
    const scene = new THREE.Scene();
    const crowd = new BystanderCrowd(scene);
    const stats = crowd.getStats();
    expect(stats.agentCount).toBe(65);
    expect(stats.drawCalls).toBe(6);
  });

  it('triggers dive panic on scatterFrom and transitions to apology_react on reactToApology', () => {
    const scene = new THREE.Scene();
    const crowd = new BystanderCrowd(scene);
    const origin = surfacePoint(0.114, 0.50, 0);
    const truckVel = new THREE.Vector3(0, 0, 18);

    crowd.scatterFrom(origin, 32);
    crowd.update(0.016, origin, 1.0, truckVel);
    const afterScatter = crowd.getStats();
    expect(afterScatter.byBehavior.dive).toBeGreaterThan(0);

    const appeased = crowd.reactToApology(origin, 35);
    expect(appeased).toBeGreaterThan(0);
    expect(appeased).toBeLessThanOrEqual(6);
    const afterApology = crowd.getStats();
    expect(afterApology.byBehavior.apology_react).toBe(appeased);
  });

  it('activates anticipatory dive when a fast truck projects straight into a crowd corridor', () => {
    const scene = new THREE.Scene();
    const crowd = new BystanderCrowd(scene);
    const nearCrowd = surfacePoint(0.114, 0.54, 0);
    const velocity = new THREE.Vector3(16, 0, 0);

    crowd.update(0.05, nearCrowd, 2.0, velocity);
    crowd.update(0.05, nearCrowd, 2.05, velocity);
    expect(crowd.getStats().byBehavior.dive).toBeGreaterThan(0);
  });
});
