import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { computePoliceHeat, pickPoliceUnitType } from '../src/core/PoliceEscalation';
import { PoliceDirector } from '../src/entities/PoliceDirector';
import type { ParticleSystem } from '@sorry-truck/shared/render/ParticleSystem';
import { PLANET_RADIUS } from '../src/world/PlanetMath';

function makeParticles(): ParticleSystem {
  return {
    emitSparks: vi.fn(),
    emitFlame: vi.fn(),
    emitExhaustSmoke: vi.fn(),
    emitExplosion: vi.fn(),
    emitWaterGeyser: vi.fn(),
    emitRepairBurst: vi.fn(),
  } as unknown as ParticleSystem;
}

describe('PoliceEscalation overdrive tiers and PoliceDirector archetypes', () => {
  it('scales overdrive tiers, spike cadence, pool size <= 12, and phases out cruisers at Tier 3', () => {
    const star4 = computePoliceHeat(180_000, 4);
    expect(star4.tier).toBe(0);
    expect(star4.desiredPoolSize).toBe(8);
    expect(star4.usePredictiveIntercept).toBe(false);

    const t0 = computePoliceHeat(500_000, 5);
    expect(t0.tier).toBe(0);
    expect(t0.desiredPoolSize).toBe(10);
    expect(t0.spikeCooldownSec).toBe(18.0);
    expect(t0.spikeCap).toBe(2);

    const t1 = computePoliceHeat(1_500_000, 5);
    expect(t1.tier).toBe(1);
    expect(t1.tierLabel).toBe('STATE PATROL DEPLOYED!');
    expect(t1.usePredictiveIntercept).toBe(true);
    expect(t1.spikeCooldownSec).toBe(12.0);
    expect(t1.spikeCap).toBe(3);

    const t2 = computePoliceHeat(6_000_000, 5);
    expect(t2.tier).toBe(2);
    expect(t2.tierLabel).toBe('HEAVY ENFORCERS EN ROUTE!');
    expect(t2.desiredPoolSize).toBe(11);
    expect(t2.chopperSwoopCooldownSec).toBe(9.0);
    expect(t2.stunRecoveryRate).toBe(1.35);

    const t3 = computePoliceHeat(20_000_000, 5);
    expect(t3.tier).toBe(3);
    expect(t3.tierLabel).toBe('NATIONAL EMERGENCY!');
    expect(t3.desiredPoolSize).toBe(12);
    expect(t3.ramDamageScale).toBe(1.3);
    expect(t3.boxedInFillRate).toBe(1.35);

    for (let slot = 0; slot < t3.desiredPoolSize; slot++) {
      expect(pickPoliceUnitType(slot, 5, 3)).not.toBe('cruiser');
    }
  });

  it('gives Heavy Enforcer 55% shockwave resistance, 2x boxed-in weight, and $50k+ wreck bounty', () => {
    const scene = new THREE.Scene();
    const director = new PoliceDirector(scene);
    const internal = director as unknown as {
      template: THREE.Group;
      units: Array<Record<string, unknown>>;
    };
    internal.template = new THREE.Group();

    const origin = new THREE.Vector3(0, PLANET_RADIUS, 0);
    const cruiserPos = new THREE.Vector3(0, PLANET_RADIUS, 12).normalize().multiplyScalar(PLANET_RADIUS);
    const enforcerPos = new THREE.Vector3(0, PLANET_RADIUS, -12).normalize().multiplyScalar(PLANET_RADIUS);

    const makeUnit = (pos: THREE.Vector3, unitType: 'cruiser' | 'enforcer', hp: number) => {
      const mesh = new THREE.Group();
      scene.add(mesh);
      return {
        mesh,
        pos: pos.clone(),
        forward: new THREE.Vector3(0, 0, -1),
        vel: new THREE.Vector3(),
        flankSide: 1,
        stunTimer: 0,
        ramCooldown: 0,
        trailerHitCooldown: 0,
        nearMissCooldown: 10,
        unitType,
        isSwat: false,
        hp,
        destroyed: false,
        wreckTimer: 0,
        wreckSpinVel: 0,
        wreckRoll: 0,
        wreckPitch: 0,
        wreckSmokeTimer: 0,
        lastAttackerTimer: 0,
        redMat: null,
        blueMat: null,
        clonedMats: [],
        strobePhase: 0,
      };
    };

    const cruiser = makeUnit(cruiserPos, 'cruiser', 100);
    const enforcer = makeUnit(enforcerPos, 'enforcer', 280);
    internal.units.push(cruiser, enforcer);

    director.applyApologyShockwave(origin, 26, false, undefined, makeParticles());
    const cruiserOut = (cruiser.vel as THREE.Vector3).length();
    const enforcerOut = (enforcer.vel as THREE.Vector3).length();
    expect(enforcerOut).toBeCloseTo(cruiserOut * 0.45, 2);
    expect(enforcer.stunTimer as number).toBeLessThan(cruiser.stunTimer as number);

    // Enforcer inside 11m counts as 2 units toward boxedInTimer
    enforcer.pos = new THREE.Vector3(0, PLANET_RADIUS, -8).normalize().multiplyScalar(PLANET_RADIUS);
    cruiser.pos = new THREE.Vector3(0, PLANET_RADIUS, 30).normalize().multiplyScalar(PLANET_RADIUS);
    enforcer.stunTimer = 0;
    const res = director.update(1 / 60, origin, new THREE.Vector3(0, 0, -1), new THREE.Vector3(), 5, false, makeParticles(), 0, false, [], 6_000_000);
    expect(res.nearbyWithin11m).toBe(2);

    // Wrecking Enforcer via drop crush awards $50k+ boss bounty
    const wrecked = director.applyDropCrush(enforcer.pos as THREE.Vector3, 10, 'gantry', makeParticles());
    expect(wrecked.length).toBe(1);
    expect(wrecked[0].unitType).toBe('enforcer');
    expect(wrecked[0].dollars).toBeGreaterThanOrEqual(50_000);
  });

  it('applies PIT yaw kick on State Patrol Interceptor contact and upgrades units in place <= 12', () => {
    const scene = new THREE.Scene();
    const director = new PoliceDirector(scene);
    const internal = director as unknown as {
      template: THREE.Group;
      units: Array<Record<string, unknown>>;
    };
    internal.template = new THREE.Group();

    const origin = new THREE.Vector3(0, PLANET_RADIUS, 0);
    const hitPos = new THREE.Vector3(1.5, PLANET_RADIUS, 0).normalize().multiplyScalar(PLANET_RADIUS);
    const mesh = new THREE.Group();
    scene.add(mesh);
    internal.units.push({
      mesh,
      pos: hitPos.clone(),
      forward: new THREE.Vector3(0, 0, -1),
      vel: new THREE.Vector3(0, 0, -25),
      flankSide: 1,
      stunTimer: 0,
      rubbleSlowTimer: 0,
      ramCooldown: 0,
      trailerHitCooldown: 0,
      nearMissCooldown: 10,
      unitType: 'interceptor',
      isSwat: false,
      hp: 80,
      destroyed: false,
      wreckTimer: 0,
      wreckSpinVel: 0,
      wreckRoll: 0,
      wreckPitch: 0,
      wreckSmokeTimer: 0,
      lastAttackerTimer: 0,
      redMat: null,
      blueMat: null,
      clonedMats: [],
      strobePhase: 0,
    });

    const particles = makeParticles();
    const res = director.update(1 / 60, origin, new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -10), 5, false, particles, 0, false, [], 2_000_000);
    expect(Math.abs(res.pitYawKickRad)).toBeGreaterThan(0.1);
    expect(res.heatTier).toBe(1);

    // Run Tier 3 updates to populate pool; must stay strictly <= 12 units and upgrade far units in place.
    for (let i = 0; i < 20; i++) {
      director.update(1 / 60, origin, new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -20), 5, false, particles, 0, false, [], 15_000_000);
    }
    expect(internal.units.length).toBe(12);
    expect(internal.units.some((u) => u.unitType === 'enforcer')).toBe(true);
    expect(internal.units.some((u) => u.unitType === 'interceptor')).toBe(true);
  });
});
