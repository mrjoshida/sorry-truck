import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SPIN_360_DOLLARS,
  SPIN_720_DOLLARS,
  StuntTracker,
  triggerHaptic,
} from '../src/core/StuntTracker';

describe('StuntTracker', () => {
  it('awards no trick for grounded driving or short airborne hops below 290 degrees', () => {
    const tracker = new StuntTracker();

    const ground = tracker.update(0.05, { airborne: false, steer: 1, drift: true, airTime: 0 });
    expect(ground).toEqual({ visualSpinYawRad: 0, landingTrick: null, spinRateRad: 0 });

    // Short airborne spin (~0.35s) stays well under 290 degrees.
    let airTime = 0;
    for (let i = 0; i < 7; i++) {
      airTime += 0.05;
      const res = tracker.update(0.05, { airborne: true, steer: 1, drift: true, airTime });
      expect(res.landingTrick).toBeNull();
    }

    const landing = tracker.update(0.05, { airborne: false, steer: 0, drift: false, airTime: 0 });
    expect(landing.landingTrick).toBeNull();
    expect(landing.spinRateRad).toBe(0);
  });

  it('awards 360 APOLOGY SPIN! when airborne yaw reaches >= 290 degrees and eases back to 0 on landing', () => {
    const tracker = new StuntTracker();
    let airTime = 0;
    let lastYaw = 0;

    // Steer left + drift for 0.85s -> well over 290 deg and under 620 deg.
    for (let i = 0; i < 17; i++) {
      airTime += 0.05;
      const res = tracker.update(0.05, { airborne: true, steer: -1, drift: true, airTime });
      expect(res.landingTrick).toBeNull();
      lastYaw = res.visualSpinYawRad;
    }

    const airDegrees = (Math.abs(lastYaw) * 180) / Math.PI;
    expect(airDegrees).toBeGreaterThanOrEqual(290);
    expect(airDegrees).toBeLessThan(620);

    const landing = tracker.update(0.05, { airborne: false, steer: 0, drift: false, airTime: 0 });
    expect(landing.landingTrick).toEqual({
      id: 'spin360',
      label: '360 APOLOGY SPIN!',
      dollars: SPIN_360_DOLLARS,
      degrees: Math.round(airDegrees),
    });

    // Subsequent grounded frames smoothly ease visual yaw back to 0 without re-awarding.
    let prevAbs = Math.abs(landing.visualSpinYawRad);
    for (let i = 0; i < 20; i++) {
      const settled = tracker.update(0.05, { airborne: false, steer: 0, drift: false, airTime: 0 });
      expect(settled.landingTrick).toBeNull();
      expect(Math.abs(settled.visualSpinYawRad)).toBeLessThanOrEqual(prevAbs);
      prevAbs = Math.abs(settled.visualSpinYawRad);
    }
    expect(prevAbs).toBe(0);
  });

  it('awards 720 DOUBLE SORRY!! when airborne yaw reaches >= 620 degrees', () => {
    const tracker = new StuntTracker();
    let airTime = 0;
    let lastYaw = 0;

    // Steer right + drift for 1.65s -> past 620 deg.
    for (let i = 0; i < 33; i++) {
      airTime += 0.05;
      const res = tracker.update(0.05, { airborne: true, steer: 1, drift: true, airTime });
      lastYaw = res.visualSpinYawRad;
    }

    const airDegrees = (Math.abs(lastYaw) * 180) / Math.PI;
    expect(airDegrees).toBeGreaterThanOrEqual(620);

    const landing = tracker.update(0.05, { airborne: false, steer: 0, drift: false, airTime: 0 });
    expect(landing.landingTrick).toEqual({
      id: 'spin720',
      label: '720 DOUBLE SORRY!!',
      dollars: SPIN_720_DOLLARS,
      degrees: Math.round(airDegrees),
    });
  });

  it('does not build spin without holding drift and clears state on reset()', () => {
    const tracker = new StuntTracker();
    for (let i = 0; i < 20; i++) {
      const res = tracker.update(0.05, {
        airborne: true,
        steer: 1,
        drift: false,
        airTime: (i + 1) * 0.05,
      });
      expect(res.visualSpinYawRad).toBe(0);
      expect(res.spinRateRad).toBe(0);
    }

    tracker.update(0.8, { airborne: true, steer: 1, drift: true, airTime: 1.0 });
    tracker.reset();
    const afterReset = tracker.update(0.05, { airborne: false, steer: 0, drift: false, airTime: 0 });
    expect(afterReset).toEqual({ visualSpinYawRad: 0, landingTrick: null, spinRateRad: 0 });
  });

  it('keeps air drag momentum when drift is briefly released and tolerates invalid dt/steer', () => {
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
