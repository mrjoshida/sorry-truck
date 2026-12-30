import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SPIN_180_DOLLARS,
  SPIN_360_DOLLARS,
  SPIN_540_DOLLARS,
  SPIN_720_DOLLARS,
  SPIN_1080_DOLLARS,
  SPIN_EXTRA_360_DOLLARS,
  SPIN_MAX_EXTRA_SPINS,
  StuntTracker,
  evaluateSpinTrick,
  getSpinTier,
  triggerHaptic,
} from '../src/core/StuntTracker';

describe('evaluateSpinTrick', () => {
  it('maps degree thresholds accurately and caps extra mega spins', () => {
    expect(evaluateSpinTrick(Number.NaN)).toBeNull();
    expect(evaluateSpinTrick(Number.POSITIVE_INFINITY)).toBeNull();
    expect(evaluateSpinTrick(Number.NEGATIVE_INFINITY)).toBeNull();
    expect(evaluateSpinTrick(-200)).toBeNull();
    expect(evaluateSpinTrick(149.9)).toBeNull();
    expect(getSpinTier(Number.NaN)).toBe(0);
    expect(getSpinTier(-200)).toBe(0);
    expect(getSpinTier(Number.POSITIVE_INFINITY)).toBe(0);
    expect(getSpinTier(149.9)).toBe(0);
    expect(getSpinTier(150)).toBe(1);
    expect(getSpinTier(290)).toBe(2);
    expect(getSpinTier(470)).toBe(3);
    expect(getSpinTier(620)).toBe(4);
    expect(getSpinTier(950)).toBe(5);
    expect(getSpinTier(1320)).toBe(6);
    expect(getSpinTier(10_000)).toBe(5 + SPIN_MAX_EXTRA_SPINS);

    expect(evaluateSpinTrick(150)).toMatchObject({
      id: 'spin180',
      tier: 1,
      nominalDegrees: 180,
      dollars: SPIN_180_DOLLARS,
      comboBoost: 1,
    });
    expect(evaluateSpinTrick(290)).toMatchObject({
      id: 'spin360',
      tier: 2,
      nominalDegrees: 360,
      dollars: SPIN_360_DOLLARS,
      comboBoost: 1,
    });
    expect(evaluateSpinTrick(470)).toMatchObject({
      id: 'spin540',
      tier: 3,
      nominalDegrees: 540,
      dollars: SPIN_540_DOLLARS,
      comboBoost: 2,
    });
    expect(evaluateSpinTrick(620)).toMatchObject({
      id: 'spin720',
      tier: 4,
      nominalDegrees: 720,
      dollars: SPIN_720_DOLLARS,
      comboBoost: 2,
    });
    expect(evaluateSpinTrick(950)).toMatchObject({
      id: 'spin1080',
      tier: 5,
      nominalDegrees: 1080,
      dollars: SPIN_1080_DOLLARS,
      comboBoost: 3,
    });
    expect(evaluateSpinTrick(1320)).toMatchObject({
      id: 'spin1080',
      tier: 6,
      nominalDegrees: 1440,
      dollars: SPIN_1080_DOLLARS + SPIN_EXTRA_360_DOLLARS,
      comboBoost: 4,
      label: '1440 MEGA APOLOGY SPIN!!',
    });

    const capped = evaluateSpinTrick(10_000);
    expect(capped).toMatchObject({
      id: 'spin1080',
      tier: 5 + SPIN_MAX_EXTRA_SPINS,
      nominalDegrees: 1080 + SPIN_MAX_EXTRA_SPINS * 360,
      dollars: SPIN_1080_DOLLARS + SPIN_MAX_EXTRA_SPINS * SPIN_EXTRA_360_DOLLARS,
      comboBoost: 4,
    });
  });
});

describe('StuntTracker', () => {
  it('awards no trick for grounded driving or short airborne hops below 150 degrees', () => {
    const tracker = new StuntTracker();

    const ground = tracker.update(0.05, { airborne: false, steer: 1, drift: true, airTime: 0 });
    expect(ground).toEqual({
      visualSpinYawRad: 0,
      landingTrick: null,
      milestoneTrick: null,
      spinRateRad: 0,
      airDegrees: 0,
    });

    // Short airborne spin (~0.30s plain steer) stays well under 150 degrees.
    let airTime = 0;
    for (let i = 0; i < 6; i++) {
      airTime += 0.05;
      const res = tracker.update(0.05, { airborne: true, steer: 1, drift: false, airTime });
      expect(res.landingTrick).toBeNull();
      expect(res.milestoneTrick).toBeNull();
    }

    const landing = tracker.update(0.05, { airborne: false, steer: 0, drift: false, airTime: 0 });
    expect(landing.landingTrick).toBeNull();
    expect(landing.spinRateRad).toBe(0);
    expect(landing.airDegrees).toBe(0);
  });

  it('builds spin from plain midair steering without drift and awards 180 and 360 tiers', () => {
    const tracker180 = new StuntTracker();
    let lastDeg = 0;
    const milestones180: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = tracker180.update(0.05, {
        airborne: true,
        steer: 1,
        drift: false,
        airTime: (i + 1) * 0.05,
      });
      if (res.milestoneTrick) milestones180.push(res.milestoneTrick.nominalDegrees);
      lastDeg = res.airDegrees;
    }
    expect(lastDeg).toBeGreaterThanOrEqual(150);
    expect(lastDeg).toBeLessThan(290);
    expect(milestones180).toEqual([180]);
    expect(tracker180.getState().airborne).toBe(true);
    expect(tracker180.getState().highestMilestoneTier).toBe(1);

    const land180 = tracker180.update(0.05, { airborne: false, steer: 0, drift: false, airTime: 0 });
    expect(land180.landingTrick).toEqual({
      id: 'spin180',
      tier: 1,
      nominalDegrees: 180,
      label: '180 POLITE TWIST!',
      dollars: SPIN_180_DOLLARS,
      comboBoost: 1,
      degrees: Math.round(lastDeg),
    });

    const tracker360 = new StuntTracker();
    let lastYaw = 0;
    let airDeg = 0;
    const milestones360: number[] = [];
    for (let i = 0; i < 20; i++) {
      const res = tracker360.update(0.05, {
        airborne: true,
        steer: -1,
        drift: false,
        airTime: (i + 1) * 0.05,
      });
      if (res.milestoneTrick) milestones360.push(res.milestoneTrick.nominalDegrees);
      lastYaw = res.visualSpinYawRad;
      airDeg = res.airDegrees;
    }
    expect(airDeg).toBeGreaterThanOrEqual(290);
    expect(airDeg).toBeLessThan(470);
    expect(milestones360).toEqual([180, 360]);

    const land360 = tracker360.update(0.05, { airborne: false, steer: 0, drift: false, airTime: 0 });
    expect(land360.landingTrick).toEqual({
      id: 'spin360',
      tier: 2,
      nominalDegrees: 360,
      label: '360 APOLOGY SPIN!',
      dollars: SPIN_360_DOLLARS,
      comboBoost: 1,
      degrees: Math.round((Math.abs(lastYaw) * 180) / Math.PI),
    });

    // Subsequent grounded frames smoothly ease visual yaw back to 0 without re-awarding.
    let prevAbs = Math.abs(land360.visualSpinYawRad);
    for (let i = 0; i < 20; i++) {
      const settled = tracker360.update(0.05, { airborne: false, steer: 0, drift: false, airTime: 0 });
      expect(settled.landingTrick).toBeNull();
      expect(Math.abs(settled.visualSpinYawRad)).toBeLessThanOrEqual(prevAbs);
      prevAbs = Math.abs(settled.visualSpinYawRad);
    }
    expect(prevAbs).toBe(0);
  });

  it('turbo-spins faster with drift + steer through 540, 720, 1080, and 1440+ tiers', () => {
    const tracker = new StuntTracker();
    const milestones: number[] = [];

    // 0.90s drift + steer -> 540 tier
    let deg = 0;
    for (let i = 0; i < 18; i++) {
      const res = tracker.update(0.05, { airborne: true, steer: 1, drift: true, airTime: (i + 1) * 0.05 });
      if (res.milestoneTrick) milestones.push(res.milestoneTrick.nominalDegrees);
      deg = res.airDegrees;
    }
    expect(deg).toBeGreaterThanOrEqual(470);
    expect(deg).toBeLessThan(620);
    expect(milestones).toEqual([180, 360, 540]);

    // Continue to 1.25s -> 720 tier
    for (let i = 0; i < 7; i++) {
      const res = tracker.update(0.05, { airborne: true, steer: 1, drift: true, airTime: (19 + i) * 0.05 });
      if (res.milestoneTrick) milestones.push(res.milestoneTrick.nominalDegrees);
      deg = res.airDegrees;
    }
    expect(deg).toBeGreaterThanOrEqual(620);
    expect(deg).toBeLessThan(950);
    expect(milestones).toEqual([180, 360, 540, 720]);

    // Continue to 1.85s -> 1080 tier
    for (let i = 0; i < 12; i++) {
      const res = tracker.update(0.05, { airborne: true, steer: 1, drift: true, airTime: (26 + i) * 0.05 });
      if (res.milestoneTrick) milestones.push(res.milestoneTrick.nominalDegrees);
      deg = res.airDegrees;
    }
    expect(deg).toBeGreaterThanOrEqual(950);
    expect(deg).toBeLessThan(1310);
    expect(milestones).toEqual([180, 360, 540, 720, 1080]);

    // Continue to 2.45s -> 1440+ mega tier
    for (let i = 0; i < 12; i++) {
      const res = tracker.update(0.05, { airborne: true, steer: 1, drift: true, airTime: (38 + i) * 0.05 });
      if (res.milestoneTrick) milestones.push(res.milestoneTrick.nominalDegrees);
      deg = res.airDegrees;
    }
    expect(deg).toBeGreaterThanOrEqual(1310);
    expect(milestones).toEqual([180, 360, 540, 720, 1080, 1440]);

    const landing = tracker.update(0.05, { airborne: false, steer: 0, drift: false, airTime: 0 });
    expect(landing.landingTrick).toEqual({
      id: 'spin1080',
      tier: 6,
      nominalDegrees: 1440,
      label: '1440 MEGA APOLOGY SPIN!!',
      dollars: SPIN_1080_DOLLARS + SPIN_EXTRA_360_DOLLARS,
      comboBoost: 4,
      degrees: Math.round(deg),
    });
  });

  it('emits each milestone only once even if reversed and awards nothing if net spin unwinds below 150', () => {
    const tracker = new StuntTracker();
    const milestones: number[] = [];

    // Spin past 180 deg
    for (let i = 0; i < 12; i++) {
      const res = tracker.update(0.05, { airborne: true, steer: 1, drift: false, airTime: (i + 1) * 0.05 });
      if (res.milestoneTrick) milestones.push(res.milestoneTrick.nominalDegrees);
    }
    expect(milestones).toEqual([180]);

    // Reverse steer long enough to unwind below 150, cross 0, and pass >= 180 in the opposite direction
    let crossedBelow150 = false;
    let finalDeg = 0;
    for (let i = 0; i < 32; i++) {
      const res = tracker.update(0.05, { airborne: true, steer: -1, drift: false, airTime: (13 + i) * 0.05 });
      if (res.airDegrees < 150) crossedBelow150 = true;
      if (res.milestoneTrick) milestones.push(res.milestoneTrick.nominalDegrees);
      finalDeg = res.airDegrees;
    }
    expect(crossedBelow150).toBe(true);
    expect(finalDeg).toBeGreaterThanOrEqual(180);
    expect(milestones).toEqual([180]);

    // Test unwinding to <150 before landing gives null landingTrick
    const unwindTracker = new StuntTracker();
    for (let i = 0; i < 11; i++) {
      unwindTracker.update(0.05, { airborne: true, steer: 1, drift: false, airTime: (i + 1) * 0.05 });
    }
    expect(unwindTracker.getState().airDegrees).toBeGreaterThanOrEqual(150);
    for (let i = 0; i < 11; i++) {
      unwindTracker.update(0.05, { airborne: true, steer: -1, drift: false, airTime: (12 + i) * 0.05 });
    }
    expect(unwindTracker.getState().airDegrees).toBeLessThan(150);
    const landed = unwindTracker.update(0.05, { airborne: false, steer: 0, drift: false, airTime: 0 });
    expect(landed.landingTrick).toBeNull();
  });

  it('clears state on reset(), exposes getState(), keeps momentum on release, and tolerates invalid inputs', () => {
    const tracker = new StuntTracker();
    const spun = tracker.update(0.2, { airborne: true, steer: 1, drift: true, airTime: 0.2 });
    expect(Math.abs(spun.spinRateRad)).toBeGreaterThan(0);

    const coasted = tracker.update(0.05, { airborne: true, steer: 0, drift: false, airTime: 0.25 });
    expect(Math.abs(coasted.spinRateRad)).toBeGreaterThan(0);
    expect(Math.abs(coasted.spinRateRad)).toBeLessThan(Math.abs(spun.spinRateRad));

    const safe = tracker.update(Number.NaN, {
      airborne: true,
      steer: Number.NaN,
      drift: true,
      airTime: 0.25,
    });
    expect(Number.isFinite(safe.visualSpinYawRad)).toBe(true);
    expect(Number.isFinite(safe.spinRateRad)).toBe(true);
    expect(Number.isFinite(safe.airDegrees)).toBe(true);

    tracker.reset();
    expect(tracker.getState()).toEqual({
      airborne: false,
      airDegrees: 0,
      visualSpinYawRad: 0,
      spinRateRad: 0,
      highestMilestoneTier: 0,
    });
    const afterReset = tracker.update(0.05, { airborne: false, steer: 0, drift: false, airTime: 0 });
    expect(afterReset).toEqual({
      visualSpinYawRad: 0,
      landingTrick: null,
      milestoneTrick: null,
      spinRateRad: 0,
      airDegrees: 0,
    });
  });
});

describe('triggerHaptic', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns false safely when navigator is unavailable or vibrate is missing', () => {
    vi.stubGlobal('navigator', undefined);
    expect(triggerHaptic(30)).toBe(false);

    vi.stubGlobal('navigator', {});
    expect(triggerHaptic([20, 10, 20])).toBe(false);
  });

  it('respects enabled flag and prefers-reduced-motion media query', () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    vi.stubGlobal('window', {
      matchMedia: vi.fn((query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
      })),
    });

    expect(triggerHaptic(50, false)).toBe(false);
    expect(triggerHaptic(50, true)).toBe(false);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('invokes navigator.vibrate when supported and allowed, and swallows errors', () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    vi.stubGlobal('window', {
      matchMedia: vi.fn(() => ({ matches: false })),
    });

    expect(triggerHaptic([15, 25], true)).toBe(true);
    expect(vibrate).toHaveBeenCalledWith([15, 25]);

    vibrate.mockImplementationOnce(() => {
      throw new Error('blocked');
    });
    expect(triggerHaptic(40, true)).toBe(false);
  });
});
