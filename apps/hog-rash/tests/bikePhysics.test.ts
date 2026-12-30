import { describe, expect, it } from 'vitest';
import {
  applyBikeDamage,
  checkNearMiss,
  createInitialBikeState,
  healBike,
  isPlayerDrafting,
  stepBikePhysics,
} from '../src/game/BikePhysics';
import type { ChunkHazard, RoadSample } from '../src/world/HighwaySpline';

function makeRoadSample(overrides: Partial<RoadSample> = {}): RoadSample {
  return {
    s: 100,
    centerX: 0,
    elevationY: 0,
    bankRad: 0,
    slopeRad: 0,
    headingRad: 0,
    curvature: 0,
    verticalCurvature: 0,
    biomeIndex: 0,
    biome: 'gorge',
    nextBiome: 'desert',
    biomeBlend: 0,
    ...overrides,
  };
}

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

  it('starts with boosted HP >= 300, grants 1.35s invulnerability, heals safely, and regens out of combat', () => {
    const pack = createInitialBikeState('the-pack');
    const viper = createInitialBikeState('pit-viper');
    const hog = createInitialBikeState('sorrry-hog');
    expect(pack.maxHp).toBeGreaterThanOrEqual(300);
    expect(viper.maxHp).toBeGreaterThanOrEqual(300);
    expect(hog.maxHp).toBeGreaterThanOrEqual(300);

    const evs: ReturnType<typeof stepBikePhysics> = [];
    expect(applyBikeDamage(viper, 40, evs)).toBe(true);
    expect(viper.hp).toBe(viper.maxHp - 40);
    expect(viper.invulnTimer).toBeCloseTo(1.35, 2);
    // Blocked while invuln window active
    expect(applyBikeDamage(viper, 40, evs)).toBe(false);
    expect(viper.hp).toBe(viper.maxHp - 40);

    // healBike clamps to maxHp and flashes heal timer
    expect(healBike(viper, 20)).toBe(20);
    expect(viper.healFlashTimer).toBeGreaterThan(0);
    expect(healBike(viper, 500)).toBe(20);
    expect(viper.hp).toBe(viper.maxHp);

    // Out-of-combat regen starts after 5.5s without damage
    expect(applyBikeDamage(pack, 100, evs, true)).toBe(true);
    const consumed = new Set<string>();
    for (let i = 0; i < 100; i++) {
      stepBikePhysics(pack, { throttle: 0, steer: 0, boost: false, brake: false }, 0.05, [], consumed);
    }
    expect(pack.hp).toBe(pack.maxHp - 100);
    for (let i = 0; i < 60; i++) {
      stepBikePhysics(pack, { throttle: 0, steer: 0, boost: false, brake: false }, 0.05, [], consumed);
    }
    expect(pack.hp).toBeGreaterThan(pack.maxHp - 100);

    // Busted bikes never heal, and NaN damage is safely ignored
    expect(applyBikeDamage(pack, Number.NaN, evs, true)).toBe(false);
    expect(Number.isFinite(pack.hp)).toBe(true);
    applyBikeDamage(pack, 999, evs, true);
    expect(pack.busted).toBe(true);
    expect(healBike(pack, 50)).toBe(0);
  });

  it('pushes bikes outward with centrifugal drift on curves and leans when counter-steering', () => {
    const bike = createInitialBikeState('pit-viper');
    bike.speedMps = 50;
    bike.lateralX = 0;
    const rightCurve = makeRoadSample({ curvature: 0.001, bankRad: -0.04 });
    const consumed = new Set<string>();

    for (let i = 0; i < 15; i++) {
      stepBikePhysics(bike, { throttle: 1, steer: 0, boost: false, brake: false }, 0.05, [], consumed, true, 0, rightCurve, false);
    }
    expect(bike.lateralX).toBeLessThan(-0.8);

    // Counter-steering holds the line while leaning visibly into the right turn
    const holding = createInitialBikeState('pit-viper');
    holding.speedMps = 50;
    for (let i = 0; i < 10; i++) {
      stepBikePhysics(holding, { throttle: 1, steer: 0.35, boost: false, brake: false }, 0.05, [], consumed, true, 0, rightCurve, false);
    }
    expect(holding.leanRad).toBeLessThan(-0.04);
  });

  it('accelerates faster downhill than uphill and triggers crest hops without ramp bonuses', () => {
    const downhill = createInitialBikeState('the-pack');
    const uphill = createInitialBikeState('the-pack');
    downhill.speedMps = 40;
    uphill.speedMps = 40;
    const consumedA = new Set<string>();
    const consumedB = new Set<string>();

    for (let i = 0; i < 10; i++) {
      stepBikePhysics(downhill, { throttle: 0, steer: 0, boost: false, brake: false }, 0.05, [], consumedA, true, 0, makeRoadSample({ slopeRad: -0.1 }), false);
      stepBikePhysics(uphill, { throttle: 0, steer: 0, boost: false, brake: false }, 0.05, [], consumedB, true, 0, makeRoadSample({ slopeRad: 0.1 }), false);
    }
    expect(downhill.speedMps).toBeGreaterThan(uphill.speedMps);

    const crestBike = createInitialBikeState('the-pack');
    crestBike.speedMps = crestBike.baseTopSpeedMps;
    const crestSample = makeRoadSample({ verticalCurvature: -0.0008 });
    let hopped = false;
    let rampLanded = false;
    for (let i = 0; i < 35; i++) {
      const evs = stepBikePhysics(crestBike, { throttle: 1, steer: 0, boost: false, brake: false }, 0.05, [], consumedA, true, 0, crestSample, false);
      if (evs.some((e) => e.type === 'crest_hop')) hopped = true;
      if (evs.some((e) => e.type === 'ramp_land')) rampLanded = true;
    }
    expect(hopped).toBe(true);
    expect(rampLanded).toBe(false);
    expect(crestBike.totalAirRamps).toBe(0);
  });

  it('charges slipstream behind forward traffic and emits burst on pull-out', () => {
    const bike = createInitialBikeState('sorrry-hog');
    bike.s = 100;
    bike.lateralX = 1.4;
    bike.speedMps = 45;
    bike.nitro = 20;
    const cars = [{ active: true, oncoming: false, s: 112, lateralX: 1.4, halfWidth: 1.05 }];
    expect(isPlayerDrafting(bike, cars)).toBe(true);
    expect(isPlayerDrafting(bike, [{ ...cars[0], oncoming: true }])).toBe(false);

    const consumed = new Set<string>();
    const flat = makeRoadSample();
    for (let i = 0; i < 20; i++) {
      stepBikePhysics(bike, { throttle: 1, steer: 0, boost: false, brake: false }, 0.05, [], consumed, true, 0, flat, true);
    }
    expect(bike.draftCharge01).toBeGreaterThanOrEqual(0.85);
    expect(bike.nitro).toBeGreaterThan(20);

    const burstEvs = stepBikePhysics(bike, { throttle: 1, steer: 1, boost: false, brake: false }, 0.05, [], consumed, true, 0, flat, false);
    expect(burstEvs.some((e) => e.type === 'slipstream_burst')).toBe(true);

    // Braking, damage, and active nitro > 1.24x guards
    const brakeBike = createInitialBikeState('sorrry-hog');
    brakeBike.speedMps = 45;
    brakeBike.draftCharge01 = 0.95;
    const brakeEvs = stepBikePhysics(brakeBike, { throttle: -1, steer: 0, boost: false, brake: true }, 0.05, [], consumed, true, 0, flat, false);
    expect(brakeEvs.some((e) => e.type === 'slipstream_burst')).toBe(false);

    const hitBike = createInitialBikeState('sorrry-hog');
    hitBike.speedMps = 45;
    hitBike.draftCharge01 = 0.95;
    const dmgEvs: ReturnType<typeof stepBikePhysics> = [];
    applyBikeDamage(hitBike, 15, dmgEvs, true);
    expect(hitBike.draftCharge01).toBe(0);
    const afterHitEvs = stepBikePhysics(hitBike, { throttle: 1, steer: 0, boost: false, brake: false }, 0.05, [], consumed, true, 0, flat, false);
    expect(afterHitEvs.some((e) => e.type === 'slipstream_burst')).toBe(false);

    const nitroBike = createInitialBikeState('pit-viper');
    nitroBike.nitroActiveTimer = 1.0;
    nitroBike.speedMps = nitroBike.baseTopSpeedMps * 1.27;
    nitroBike.draftCharge01 = 0.95;
    const beforeNitroBurst = nitroBike.speedMps;
    const nitroEvs = stepBikePhysics(nitroBike, { throttle: 1, steer: 0, boost: false, brake: false }, 0.05, [], consumed, true, 0, flat, false);
    expect(nitroEvs.some((e) => e.type === 'slipstream_burst')).toBe(true);
    expect(nitroBike.speedMps).toBeGreaterThanOrEqual(beforeNitroBurst);

    // Defensive NaN guard on external roadSample
    const nanBike = createInitialBikeState('the-pack');
    nanBike.speedMps = 42;
    stepBikePhysics(
      nanBike,
      { throttle: 1, steer: 0, boost: false, brake: false },
      0.05,
      [],
      consumed,
      true,
      0,
      makeRoadSample({ curvature: Number.NaN, slopeRad: Number.NaN, verticalCurvature: Number.NaN }),
      false,
    );
    expect(Number.isFinite(nanBike.speedMps) && Number.isFinite(nanBike.lateralVel)).toBe(true);
    expect(nanBike.speedMps).toBeGreaterThan(40);
  });
});
