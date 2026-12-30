import { describe, expect, it } from 'vitest';
import {
  resolveEnemyTrafficAvoidanceLatX,
  resolveEnemyTrafficHit,
} from '../src/entities/TrafficAndRivals';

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
});
