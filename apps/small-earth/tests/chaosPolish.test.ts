import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { PropPhysicsPool, type PropHitEvent } from '../src/world/PropPhysicsPool';
import { BystanderCrowd } from '../src/entities/BystanderCrowd';
import { CivilianTraffic } from '../src/entities/CivilianTraffic';
import { PoliceDirector } from '../src/entities/PoliceDirector';
import { PLANET_RADIUS, surfacePoint } from '../src/world/PlanetMath';

function makeMockRapierWorld() {
  return {
    createRigidBody: vi.fn(() => ({
      setLinvel: vi.fn(),
      setAngvel: vi.fn(),
    })),
    createCollider: vi.fn(),
    removeRigidBody: vi.fn(),
  };
}

function makeMockRapier() {
  const chain = {
    setTranslation: () => chain,
    setRotation: () => chain,
    setLinearDamping: () => chain,
    setAngularDamping: () => chain,
    setDensity: () => chain,
    setRestitution: () => chain,
  };
  return {
    RigidBodyDesc: { dynamic: () => chain },
    ColliderDesc: { ball: () => chain },
  };
}

describe('P2-3 destruction chain reactions & panic polish', () => {
  it('chains PropPhysicsPool.triggerBlast into nearby gas pumps without infinite recursion', () => {
    const world = makeMockRapierWorld();
    const rapier = makeMockRapier();
    const pool = new PropPhysicsPool(world as never, rapier as never);

    const pumpA = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    pumpA.position.set(110, 0, 4);
    const pumpB = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    pumpB.position.set(110, 0, 12);
    const coneC = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    coneC.position.set(110, 0, 18);

    pool.register('gaspump', 5000, 'GAS PUMP', 1.2, pumpA);
    pool.register('gaspump', 5000, 'GAS PUMP', 1.2, pumpB);
    pool.register('cone', 500, 'CONE', 0.6, coneC);

    const events: PropHitEvent[] = [];
    const origin = new THREE.Vector3(110, 0, 0);
    const totalHits = pool.triggerBlast(origin, 7.0, 16, (ev) => events.push(ev), 'POLE ARC CHAIN!', 1);

    // pumpA hit in initial wave -> chains into pumpB (hop 1) -> stops at maxChainDepth=1 so coneC stays intact!
    expect(totalHits).toBe(2);
    expect(events).toHaveLength(2);
    expect(events[0].label).toBe('POLE ARC CHAIN!');
    expect(events[1].label).toBe('GAS PUMP CHAIN!');
  });

  it('triggers high-intensity panic scatter and resets cleanly in BystanderCrowd', () => {
    const scene = new THREE.Scene();
    const crowd = new BystanderCrowd(scene);
    const origin = surfacePoint(0.114, 0.50, 0);

    crowd.scatterFrom(origin, 34, true);
    crowd.update(0.016, origin, 1.0);
    expect(crowd.getStats().byBehavior.dive).toBeGreaterThan(0);

    crowd.reset();
    crowd.update(0.016, new THREE.Vector3(0, -110, 0), 2.0);
    expect(crowd.getStats().byBehavior.dive).toBe(0);
    expect(crowd.getStats().drawCalls).toBe(6);
  });

  it('swerves intact CivilianTraffic cars laterally with body roll and recovers cleanly on reset', () => {
    const scene = new THREE.Scene();
    const traffic = new CivilianTraffic(scene);
    const mockParticles = { emitSparks: vi.fn() } as never;
    const farTruck = new THREE.Vector3(0, 110, 0);
    const zeroVel = new THREE.Vector3();

    // Target an actual equatorial car position
    const firstCarOrigin = surfacePoint(0.036, 0.35, 0);
    const swerved = traffic.panicSwerveFrom(firstCarOrigin, 28);
    expect(swerved).toBeGreaterThan(0);

    traffic.update(0.25, farTruck, zeroVel, mockParticles);
    const active = traffic.getCarStateForTest().filter((c) => Math.abs(c.swerveOffsetM) > 0.2);
    expect(active.length).toBeGreaterThan(0);
    expect(Math.abs(active[0].swerveRollRad)).toBeGreaterThan(0.01);

    // Westbound equatorial car (index 1, dir = -1, lat = -0.036) must swerve strictly AWAY from origin
    traffic.reset();
    const internalCars = (traffic as unknown as { cars: Array<{ lane: string; dir: number; pos: THREE.Vector3 }> }).cars;
    const westCar = internalCars[1];
    expect(westCar.lane).toBe('equator');
    expect(westCar.dir).toBe(-1);
    const westOrigin = surfacePoint(-0.018, (1 / 10) * Math.PI * 2 + 0.35, 0);
    const distBefore = westCar.pos.distanceTo(westOrigin);
    expect(traffic.panicSwerveFrom(westOrigin, 12)).toBeGreaterThanOrEqual(1);
    traffic.update(0.016, farTruck, zeroVel, mockParticles);
    traffic.update(0.08, farTruck, zeroVel, mockParticles);
    const distAfter = westCar.pos.distanceTo(westOrigin);
    expect(distAfter).toBeGreaterThan(distBefore);

    traffic.reset();
    expect(traffic.getCarStateForTest().every((c) => c.swerveTimer === 0 && c.swerveOffsetM === 0 && c.swerveRollRad === 0)).toBe(true);
  });

  it('slows, damps, and suppresses PIT kicks for cruisers caught in PoliceDirector.applyRubbleTrap', () => {
    const scene = new THREE.Scene();
    const director = new PoliceDirector(scene);
    const unitPos = new THREE.Vector3(0, PLANET_RADIUS, 0);
    const vel = new THREE.Vector3(0, 0, -25);
    const internal = director as unknown as {
      template: THREE.Group;
      units: Array<Record<string, unknown>>;
    };
    internal.template = new THREE.Group();
    internal.units.push({
      mesh: new THREE.Group(),
      pos: unitPos.clone(),
      forward: new THREE.Vector3(0, 0, -1),
      vel: vel.clone(),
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

    const mockParticles = {
      emitSparks: vi.fn(),
      emitFlame: vi.fn(),
      emitExhaustSmoke: vi.fn(),
      emitExplosion: vi.fn(),
      emitWaterGeyser: vi.fn(),
      emitRepairBurst: vi.fn(),
    };
    const trapped = director.applyRubbleTrap(unitPos, 8.0, 1.4, mockParticles as never);
    expect(trapped).toBe(1);
    expect((internal.units[0].rubbleSlowTimer as number)).toBeCloseTo(1.4, 2);
    expect((internal.units[0].vel as THREE.Vector3).length()).toBeCloseTo(15.0, 1);

    // Second trap tick while already trapped must NOT compound velocity damping
    director.applyRubbleTrap(unitPos, 8.0, 1.4, mockParticles as never);
    expect((internal.units[0].vel as THREE.Vector3).length()).toBeCloseTo(15.0, 1);

    // Interceptor trapped in rubble must NOT deal PIT yaw kick during ram contact (altitude < 2.2)
    const res = director.update(
      1 / 60,
      unitPos.clone().add(new THREE.Vector3(1.5, 0, 0)).normalize().multiplyScalar(PLANET_RADIUS),
      new THREE.Vector3(0, 0, -1),
      new THREE.Vector3(0, 0, -10),
      5,
      false,
      mockParticles as never,
      0,
      false,
      [],
      2_000_000,
    );
    expect(res.pitYawKickRad).toBe(0);
    expect((internal.units[0].rubbleSlowTimer as number)).toBeLessThan(1.4);

    director.reset();
    expect(director.getActiveCount()).toBe(0);
  });
});
