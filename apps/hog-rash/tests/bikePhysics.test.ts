import { describe, expect, it } from 'vitest';
import {
  applyBikeDamage,
  checkNearMiss,
  createInitialBikeState,
  stepBikePhysics,
} from '../src/game/BikePhysics';
import type { ChunkHazard } from '../src/world/HighwaySpline';

describe('BikePhysics', () => {
  it('accelerates faster and tops out higher on pit-viper than the-pack', () => {
    const pack = createInitialBikeState('the-pack');
    const viper = createInitialBikeState('pit-viper');
    const consumedA = new Set<string>();
    const consumedB = new Set<string>();

    for (let i = 0; i < 120; i++) {
      stepBikePhysics(pack, { throttle: 1, steer: 0, boost: false, brake: false }, 0.05, [], consumedA);
      stepBikePhysics(viper, { throttle: 1, steer: 0, boost: false, brake: false }, 0.05, [], consumedB);
    }

    expect(viper.speedMps).toBeGreaterThan(pack.speedMps);
    expect(viper.baseTopSpeedMps).toBeGreaterThan(pack.baseTopSpeedMps);
  });

  it('clamps lateral steering at guardrails and emits scrape event', () => {
    const bike = createInitialBikeState('sorrry-hog');
    const consumed = new Set<string>();
    let scraped = false;
    for (let i = 0; i < 90; i++) {
      const evs = stepBikePhysics(bike, { throttle: 1, steer: 1, boost: false, brake: false }, 0.05, [], consumed);
      if (evs.some((e) => e.type === 'guardrail_scrape')) scraped = true;
    }
    expect(scraped).toBe(true);
    expect(bike.lateralX).toBeLessThan(6.65);
    expect(Math.abs(bike.leanRad)).toBeLessThanOrEqual(0.461);
  });

  it('launches on stunt ramp, awards landing bonus, and triggers boost arch', () => {
    const bike = createInitialBikeState('pit-viper');
    bike.s = 98;
    bike.lateralX = 0;
    bike.speedMps = 46;
    const hazards: ChunkHazard[] = [
      { id: 'r1', kind: 'ramp', s: 100, lateralX: 0, halfWidth: 2, halfLength: 3 },
      { id: 'a1', kind: 'boost_arch', s: 102, lateralX: 0, halfWidth: 5, halfLength: 2 },
    ];
    const consumed = new Set<string>();
    let launched = false;
    let landed = false;
    let boosted = false;

    for (let i = 0; i < 60; i++) {
      const evs = stepBikePhysics(bike, { throttle: 1, steer: 0, boost: false, brake: false }, 0.05, hazards, consumed);
      if (evs.some((e) => e.type === 'ramp_launch')) launched = true;
      if (evs.some((e) => e.type === 'ramp_land')) landed = true;
      if (evs.some((e) => e.type === 'boost_arch')) boosted = true;
    }
    expect(launched).toBe(true);
    expect(landed).toBe(true);
    expect(boosted).toBe(true);
    expect(bike.totalAirRamps).toBe(1);
  });

  it('refills nitro on near-miss and marks busted at zero HP', () => {
    const bike = createInitialBikeState('the-pack');
    bike.s = 50;
    bike.lateralX = 0;
    bike.speedMps = 40;
    bike.nitro = 20;
    const target = { id: 'c1', s: 50.5, lateralX: 2.2, halfWidth: 1.0, nearMissAwarded: false };
    expect(checkNearMiss(bike, target)).toBe(true);
    expect(bike.nitro).toBe(32);
    expect(checkNearMiss(bike, target)).toBe(false);

    const evs: ReturnType<typeof stepBikePhysics> = [];
    applyBikeDamage(bike, 500, evs, true);
    expect(bike.busted).toBe(true);
    expect(evs.some((e) => e.type === 'busted')).toBe(true);
  });
});
