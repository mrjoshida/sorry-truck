import { describe, expect, it } from 'vitest';
import {
  pickSpacedTrafficSpawnS,
  resolveEnemyTrafficAvoidanceLatX,
  resolveEnemyTrafficHit,
  resolveHazardAvoidanceLatX,
  resolveVehicleHazardHit,
} from '../src/entities/TrafficAndRivals';
import type { ChunkHazard } from '../src/world/HighwaySpline';

describe('TrafficAndRivals helpers', () => {
  it('shifts un-staggered rivals around oncoming and forward traffic within guardrails', () => {
    const cars = [{ active: true, oncoming: true, s: 120, lateralX: -1.4, halfWidth: 1.05 }];
    const avoided = resolveEnemyTrafficAvoidanceLatX(100, -1.4, cars, 5.55);
    expect(Math.abs(avoided - -1.4)).toBeGreaterThanOrEqual(2.3);
    expect(Math.abs(avoided)).toBeLessThanOrEqual(5.55);

    const rightEdgeCar = [{ active: true, oncoming: false, s: 110, lateralX: 4.5, halfWidth: 1.05 }];
    const shiftedLeft = resolveEnemyTrafficAvoidanceLatX(100, 4.4, rightEdgeCar, 5.55);
    expect(shiftedLeft).toBeLessThan(2.5);
  });

  it('resolves oncoming head-on KO with player assist detection and cooldown guard', () => {
    const rival = {
      hp: 85,
      kind: 'rival' as const,
      lateralX: -1.8,
      lateralKnockVel: -8.0,
      staggerTimer: 0.4,
      knockedOut: false,
    };
    const oncomingCar = {
      active: true,
      oncoming: true,
      isPatrol: false,
      s: 100.5,
      lateralX: -1.4,
      halfWidth: 1.05,
      enemyHitCooldownSec: 0,
    };

    const hit = resolveEnemyTrafficHit(rival, oncomingCar, 100, 1.5);
    expect(hit.collided).toBe(true);
    expect(hit.knockedOut).toBe(true);
    expect(hit.oncoming).toBe(true);
    expect(hit.playerAssisted).toBe(true);
    expect(hit.launchVy).toBeGreaterThan(10);

    // Unassisted collision when rival was neither hit nor knocked sideways
    const unassisted = resolveEnemyTrafficHit(
      { ...rival, lateralKnockVel: 0 },
      oncomingCar,
      100,
      0,
    );
    expect(unassisted.collided).toBe(true);
    expect(unassisted.playerAssisted).toBe(false);

    // Cooldown prevents repeated hits on the same car
    const cooled = resolveEnemyTrafficHit(rival, { ...oncomingCar, enemyHitCooldownSec: 0.5 }, 100, 1.5);
    expect(cooled.collided).toBe(false);
  });

  it('damages bosses heavily without instant one-shotting on a forward slam', () => {
    const boss = {
      hp: 230,
      kind: 'boss' as const,
      lateralX: 1.6,
      lateralKnockVel: 6.0,
      staggerTimer: 0.5,
      knockedOut: false,
    };
    const fwdCar = {
      active: true,
      oncoming: false,
      isPatrol: false,
      s: 100,
      lateralX: 1.4,
      halfWidth: 1.05,
      enemyHitCooldownSec: 0,
    };

    const fwdHit = resolveEnemyTrafficHit(boss, fwdCar, 100, 1.0);
    expect(fwdHit.collided).toBe(true);
    expect(fwdHit.knockedOut).toBe(false);
    expect(fwdHit.damage).toBe(55);

    const lowBossOncoming = resolveEnemyTrafficHit({ ...boss, hp: 80 }, { ...fwdCar, oncoming: true }, 100, 1.0);
    expect(lowBossOncoming.knockedOut).toBe(true);
    expect(lowBossOncoming.damage).toBe(95);
  });

  it('enforces minimum longitudinal spacing when recycling civilian traffic', () => {
    const existing = [320, 395];
    const spawned = pickSpacedTrafficSpawnS(100, existing, 0.0, 75);
    for (const otherS of existing) {
      expect(Math.abs(spawned - otherS)).toBeGreaterThanOrEqual(75);
    }

    // Boundary check at rand01 = 1.0 stays strictly below the 1050m recycle cap
    const nearCap = [520];
    const capSpawn = pickSpacedTrafficSpawnS(100, nearCap, 1.0, 75);
    expect(Math.abs(capSpawn - 520)).toBeGreaterThanOrEqual(75);
    expect(capSpawn).toBeLessThan(100 + 1050);

    // Wrecked cars are ignored by enemy-vs-traffic collision
    const wreckedHit = resolveEnemyTrafficHit(
      { hp: 85, kind: 'rival', lateralX: 1.4, lateralKnockVel: 8.0, staggerTimer: 0.4, knockedOut: false },
      { active: true, oncoming: false, isPatrol: true, s: 100, lateralX: 1.4, halfWidth: 1.05, enemyHitCooldownSec: 0, wrecked: true },
      100,
      1.0,
    );
    expect(wreckedHit.collided).toBe(false);
  });

  it('steers vehicles around barriers and oncoming cars around rear ramp faces', () => {
    const barrier: ChunkHazard = { id: 'b1', kind: 'barrier', s: 118, lateralX: 1.4, halfWidth: 1.55, halfLength: 0.75 };
    const avoided = resolveHazardAvoidanceLatX(100, 1.4, 1.05, false, [barrier], 5.35);
    expect(Math.abs(avoided - 1.4)).toBeGreaterThanOrEqual(2.5);
    expect(Math.abs(avoided)).toBeLessThanOrEqual(5.35);

    const ramp: ChunkHazard = { id: 'r1', kind: 'ramp', s: 100, lateralX: -1.4, halfWidth: 1.85, halfLength: 2.9 };
    const oncomingAvoid = resolveHazardAvoidanceLatX(125, -1.4, 1.05, true, [ramp], 5.35);
    expect(Math.abs(oncomingAvoid - -1.4)).toBeGreaterThanOrEqual(2.8);
    // Forward vehicle intentionally takes ramps rather than avoiding them
    expect(resolveHazardAvoidanceLatX(80, -1.4, 1.05, false, [ramp], 5.35)).toBe(-1.4);
  });

  it('resolves ramp launches, barrier damage/KOs, airborne skips, and oil slicks for NPC vehicles', () => {
    const hazards: ChunkHazard[] = [
      { id: 'r1', kind: 'ramp', s: 100, lateralX: 1.2, halfWidth: 1.85, halfLength: 2.9 },
      { id: 'b1', kind: 'barrier', s: 150, lateralX: -1.4, halfWidth: 1.55, halfLength: 0.75 },
      { id: 'o1', kind: 'oil_slick', s: 200, lateralX: 2.0, halfWidth: 1.45, halfLength: 3.1 },
    ];

    const bikeRamp = resolveVehicleHazardHit(
      { s: 100, lateralX: 1.0, halfWidth: 0.65, airborneY: 0, speedMps: 46, oncoming: false, kind: 'bike', lastHazardId: '' },
      hazards,
    );
    expect(bikeRamp.kind).toBe('ramp');
    expect(bikeRamp.launchVy).toBeGreaterThanOrEqual(9.5);

    const cruiserRamp = resolveVehicleHazardHit(
      { s: 100, lateralX: 1.0, halfWidth: 1.05, airborneY: 0, speedMps: 40, oncoming: false, kind: 'cruiser', lastHazardId: '' },
      hazards,
    );
    expect(cruiserRamp.kind).toBe('ramp');
    expect(cruiserRamp.launchVy).toBeGreaterThanOrEqual(9.2);

    const civBarrier = resolveVehicleHazardHit(
      { s: 150, lateralX: -1.4, halfWidth: 1.05, airborneY: 0, speedMps: 29, oncoming: false, kind: 'civ', lastHazardId: '' },
      hazards,
    );
    expect(civBarrier.kind).toBe('barrier');
    expect(civBarrier.damage).toBe(0);

    const oncomingRamp = resolveVehicleHazardHit(
      { s: 100, lateralX: 1.0, halfWidth: 1.05, airborneY: 0, speedMps: 28, oncoming: true, kind: 'civ', lastHazardId: '' },
      hazards,
    );
    expect(oncomingRamp.kind).toBe('none');

    const cruiserBarrier = resolveVehicleHazardHit(
      { s: 150, lateralX: -1.4, halfWidth: 1.05, airborneY: 0, speedMps: 40, oncoming: false, kind: 'cruiser', lastHazardId: '' },
      hazards,
    );
    expect(cruiserBarrier.kind).toBe('barrier');
    expect(cruiserBarrier.damage).toBe(75);

    const airborneSkip = resolveVehicleHazardHit(
      { s: 150, lateralX: -1.4, halfWidth: 1.05, airborneY: 1.4, speedMps: 40, oncoming: false, kind: 'cruiser', lastHazardId: '' },
      hazards,
    );
    expect(airborneSkip.kind).toBe('none');

    const oilHit = resolveVehicleHazardHit(
      { s: 200, lateralX: 2.0, halfWidth: 0.65, airborneY: 0, speedMps: 44, oncoming: false, kind: 'bike', lastHazardId: '' },
      hazards,
    );
    expect(oilHit.kind).toBe('oil_slick');
  });
});
