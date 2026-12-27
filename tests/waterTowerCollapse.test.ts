import { describe, expect, it } from 'vitest';
import {
  WATER_TOWER_FINAL_TILT_RAD,
  WATER_TOWER_FLOOD_PUSH_RADIUS_M,
  WATER_TOWER_TOPPLE_DOLLARS,
  WaterTowerCollapse,
} from '../src/world/WaterTowerCollapse';

describe('WaterTowerCollapse state machine', () => {
  it('progresses intact -> buckling -> toppling -> fallen across 2 normal hits with single flood burst', () => {
    const wt = new WaterTowerCollapse();
    expect(wt.getState().phase).toBe('intact');

    const hit1 = wt.registerHit(14);
    expect(hit1?.type).toBe('buckle');
    expect(wt.getState().phase).toBe('buckling');
    wt.update(0.3);
    expect(wt.getState().tiltRad).toBeGreaterThan(0.05);

    const hit2 = wt.registerHit(14);
    expect(hit2?.type).toBe('topple');
    expect(hit2?.dollars).toBe(WATER_TOWER_TOPPLE_DOLLARS);
    expect(wt.getState().phase).toBe('toppling');

    let burstCount = 0;
    let maxRadius = 0;
    for (let i = 0; i < 60; i++) {
      const frame = wt.update(0.1);
      if (frame.floodBurstNow) burstCount += 1;
      maxRadius = Math.max(maxRadius, frame.floodRadiusM);
    }

    expect(burstCount).toBe(1);
    expect(maxRadius).toBeCloseTo(WATER_TOWER_FLOOD_PUSH_RADIUS_M, 1);
    expect(wt.getState().phase).toBe('fallen');
    expect(wt.getState().tiltRad).toBeCloseTo(WATER_TOWER_FINAL_TILT_RAD, 3);
    expect(wt.getState().floodActive).toBe(false);

    // Further hits ignored while fallen
    expect(wt.registerHit(30, true)).toBeNull();
  });

  it('topples in a single hit on heavy impact or Chrome Bumper forceOneShot and resets cleanly', () => {
    const wt1 = new WaterTowerCollapse();
    expect(wt1.registerHit(28)?.type).toBe('topple');

    const wt2 = new WaterTowerCollapse();
    expect(wt2.registerHit(10, true)?.type).toBe('topple');

    wt2.update(1.0);
    wt2.reset();
    expect(wt2.getState().phase).toBe('intact');
    expect(wt2.getState().hits).toBe(0);
    expect(wt2.getState().tiltRad).toBe(0);
    expect(wt2.getState().floodActive).toBe(false);
    expect(wt2.getState().floodRadiusM).toBe(0);
  });
});
