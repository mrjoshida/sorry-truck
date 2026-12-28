import { describe, expect, it } from 'vitest';
import {
  HIGHLIGHT_SAMPLE_INTERVAL_SEC,
  HIGHLIGHT_WINDOW_FRAMES,
  HighlightRecorder,
  packBlownWheelMask,
  type HighlightTruckPose,
} from '../src/core/HighlightRecorder';

function makeTruckPose(overrides: Partial<HighlightTruckPose> = {}): HighlightTruckPose {
  return {
    pos: [0, 110, 0],
    forward: [0, 0, 1],
    altitude: 0,
    altVel: 0,
    bodyRoll: 0,
    extraSpinYawRad: 0,
    wheelSpin: 0,
    steerVisualAngle: 0,
    jawOpen: 0.1,
    wince01: 0,
    health01: 1,
    jobForm: 'stock',
    blownWheelMask: 0,
    rightLensMissing: false,
    bumperCrooked01: 0,
    stackRightBent01: 0,
    ...overrides,
  };
}

describe('HighlightRecorder', () => {
  it('samples at 12 Hz and caps the rolling window at 28 frames', () => {
    const rec = new HighlightRecorder();
    expect(rec.sample(0.02, {
      timeSec: 0.02,
      combo: 0,
      dollarsOwed: 0,
      nearbyPoliceCount: 0,
      truck: makeTruckPose(),
      police: [],
      chopper: { active: false, pos: [0, 0, 0], quat: [0, 0, 0, 1], swatted: false },
    })).toBe(false);

    for (let i = 0; i < 40; i++) {
      rec.sample(HIGHLIGHT_SAMPLE_INTERVAL_SEC + 0.001, {
        timeSec: i * HIGHLIGHT_SAMPLE_INTERVAL_SEC,
        combo: 1,
        dollarsOwed: i * 1000,
        nearbyPoliceCount: 1,
        truck: makeTruckPose({ wheelSpin: i }),
        police: [],
        chopper: { active: false, pos: [0, 0, 0], quat: [0, 0, 0, 1], swatted: false },
      });
    }

    const clip = rec.getBestClip();
    expect(clip.frames.length).toBeLessThanOrEqual(HIGHLIGHT_WINDOW_FRAMES);
    expect(clip.frames.length).toBeGreaterThanOrEqual(20);
  });

  it('selects the peak chopper swat window over quiet cruising and captures aftermath', () => {
    const rec = new HighlightRecorder();
    let t = 0;
    const step = (combo = 0, alt = 0) => {
      t += HIGHLIGHT_SAMPLE_INTERVAL_SEC + 0.0005;
      rec.sample(HIGHLIGHT_SAMPLE_INTERVAL_SEC + 0.0005, {
        timeSec: t,
        combo,
        dollarsOwed: 50000,
        nearbyPoliceCount: 2,
        truck: makeTruckPose({ altitude: alt, jawOpen: combo > 2 ? 0.9 : 0.1 }),
        police: [],
        chopper: { active: true, pos: [0, 120, 4], quat: [0, 0, 0, 1], swatted: alt > 0 },
      });
    };

    for (let i = 0; i < 16; i++) step(0, 0);
    rec.recordEvent('chopper_swat', 'CHOPPER SWAT!!');
    for (let i = 0; i < 14; i++) step(5, 6.0);
    // Long quiet stretch afterwards should NOT overwrite peak clip
    for (let i = 0; i < 40; i++) step(0, 0);

    const clip = rec.getBestClip();
    expect(clip.label).toBe('CHOPPER SWAT!!');
    expect(clip.score).toBeGreaterThan(140);
    expect(clip.frames.some((f) => f.eventLabel === 'CHOPPER SWAT!!')).toBe(true);
  });

  it('falls back to trailing frames on a very short run and resets cleanly', () => {
    const rec = new HighlightRecorder();
    for (let i = 0; i < 5; i++) {
      rec.sample(HIGHLIGHT_SAMPLE_INTERVAL_SEC + 0.001, {
        timeSec: i * 0.1,
        combo: 1,
        dollarsOwed: 500,
        nearbyPoliceCount: 0,
        truck: makeTruckPose(),
        police: [],
        chopper: { active: false, pos: [0, 0, 0], quat: [0, 0, 0, 1], swatted: false },
      });
    }
    expect(rec.getBestClip().frames.length).toBe(5);

    rec.reset();
    expect(rec.getBestClip().frames.length).toBe(0);
    expect(rec.getSummary().bestScore).toBe(0);
  });

  it('packs blown wheels into a 6-bit mask accurately', () => {
    const mask = packBlownWheelMask({
      wheels: { FL: false, FR: true, RL1: true, RR1: false, RL2: true, RR2: false },
    });
    // FL=bit0 (1), RR1=bit3 (8), RR2=bit5 (32) -> 41
    expect(mask).toBe(41);
  });
});
