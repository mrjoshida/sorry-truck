import { describe, expect, it } from 'vitest';
import {
  HIGHLIGHT_SAMPLE_INTERVAL_SEC,
  HIGHLIGHT_WINDOW_FRAMES,
  HighlightRecorder,
  packBlownWheelMask,
  type HighlightTruckPose,
} from '../src/core/HighlightRecorder';
import { applyOrderedBayerDither } from '../src/render/HighlightGifExporter';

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

  it('tracks clamped sub-interval impactFlash peaks and reports peakIdx accurately', () => {
    const rec = new HighlightRecorder();
    expect(rec.getBestClip().peakIdx).toBe(0);

    const baseInput = {
      timeSec: 0,
      combo: 0,
      dollarsOwed: 1000,
      nearbyPoliceCount: 0,
      truck: makeTruckPose(),
      police: [],
      chopper: { active: false, pos: [0, 0, 0] as [number, number, number], quat: [0, 0, 0, 1] as [number, number, number, number], swatted: false },
    };

    for (let i = 0; i < 4; i++) {
      rec.sample(HIGHLIGHT_SAMPLE_INTERVAL_SEC + 0.001, {
        ...baseInput,
        timeSec: i * 0.1,
      });
    }

    // Sub-interval flash spike (clamped > 1) must be preserved onto the next emitted frame
    expect(rec.sample(0.02, { ...baseInput, timeSec: 0.42, impactFlash: 1.8 })).toBe(false);
    expect(rec.sample(0.02, { ...baseInput, timeSec: 0.44, impactFlash: 0.25 })).toBe(false);
    rec.recordEvent('rooftop_shear', 'ROOFTOP SHEAR!!');
    expect(rec.sample(HIGHLIGHT_SAMPLE_INTERVAL_SEC, { ...baseInput, timeSec: 0.5, impactFlash: 0.1 })).toBe(true);

    // Trailing frame with omitted impactFlash defaults to 0
    rec.sample(HIGHLIGHT_SAMPLE_INTERVAL_SEC + 0.001, {
      ...baseInput,
      timeSec: 0.6,
      impactFlash: undefined,
    });

    const clip = rec.getBestClip();
    expect(clip.peakIdx).toBe(4);
    expect(clip.frames[clip.peakIdx].eventLabel).toBe('ROOFTOP SHEAR!!');
    expect(clip.frames[clip.peakIdx].impactFlash).toBe(1);
    expect(clip.frames[5].impactFlash).toBe(0);

    rec.reset();
    expect(rec.getBestClip().peakIdx).toBe(0);
  });

  it('applies ordered 4x4 Bayer dithering without altering alpha or protected HUD rects', () => {
    const w = 16;
    const h = 8;
    const buf = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        buf[idx] = 180;
        buf[idx + 1] = 110;
        buf[idx + 2] = 60;
        buf[idx + 3] = 242;
      }
    }
    const skipRects = [{ x: 0, y: 0, w: 4, h: 4 }];
    applyOrderedBayerDither(buf, w, h, 11, skipRects);

    // Protected HUD box pixels stay untouched
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const idx = (y * w + x) * 4;
        expect([buf[idx], buf[idx + 1], buf[idx + 2], buf[idx + 3]]).toEqual([180, 110, 60, 242]);
      }
    }

    // Outside box, flat band breaks into multiple quantized tones while keeping alpha intact
    const uniqueR = new Set<number>();
    for (let y = 0; y < h; y++) {
      for (let x = 4; x < w; x++) {
        const idx = (y * w + x) * 4;
        uniqueR.add(buf[idx]);
        expect(buf[idx + 3]).toBe(242);
      }
    }
    expect(uniqueR.size).toBeGreaterThan(4);
  });

  it('sampleLazy skips capture callback on sub-interval steps while preserving peak impactFlash', () => {
    const rec = new HighlightRecorder();
    let captureCalls = 0;
    const makePayload = () => {
      captureCalls++;
      return {
        timeSec: 0.1,
        combo: 2,
        dollarsOwed: 12000,
        nearbyPoliceCount: 1,
        impactFlash: 0.2,
        truck: makeTruckPose(),
        police: [],
        chopper: { active: false, pos: [0, 0, 0] as [number, number, number], quat: [0, 0, 0, 1] as [number, number, number, number], swatted: false },
      };
    };

    expect(rec.sampleLazy(0.02, 0.92, makePayload)).toBe(false);
    expect(rec.sampleLazy(0.02, 0.35, makePayload)).toBe(false);
    expect(captureCalls).toBe(0);

    expect(rec.sampleLazy(HIGHLIGHT_SAMPLE_INTERVAL_SEC, 0.1, makePayload)).toBe(true);
    expect(captureCalls).toBe(1);
    const clip = rec.getBestClip();
    expect(clip.frames.length).toBe(1);
    expect(clip.frames[0].impactFlash).toBeCloseTo(0.92, 5);
  });

  it('prefers a swinging Timber Boss logging rig clip over a routine Big Air ramp jump', () => {
    const rec = new HighlightRecorder();
    let t = 0;
    const step = (
      alt: number,
      trailerWhip01: number,
      trailerVisible: boolean,
    ) => {
      t += HIGHLIGHT_SAMPLE_INTERVAL_SEC + 0.0005;
      rec.sample(HIGHLIGHT_SAMPLE_INTERVAL_SEC + 0.0005, {
        timeSec: t,
        combo: 2,
        dollarsOwed: 120000,
        nearbyPoliceCount: 2,
        trailerWhip01,
        truck: makeTruckPose({
          altitude: alt,
          jobForm: trailerVisible ? 'logging' : 'stock',
          jobTier: trailerVisible ? 2 : 1,
        }),
        police: [],
        chopper: { active: false, pos: [0, 0, 0], quat: [0, 0, 0, 1], swatted: false },
        trailer: trailerVisible
          ? { visible: true, pos: [0, 110, -6], forward: [0, 0, 1], wheelSpin: t * 5 }
          : undefined,
      });
    };

    // Routine 1.5s Big Air ramp jump + landing slam + stunt
    for (let i = 0; i < 18; i++) step(3.8, 0, false);
    rec.recordEvent('big_air', 'BIG AIR!!');
    rec.recordEvent('stunt', 'BARREL SPIN!!');
    rec.recordEvent('air_slam', 'AIR SLAM!!');
    for (let i = 0; i < 10; i++) step(0, 0, false);

    // Quiet gap
    for (let i = 0; i < 20; i++) step(0, 0, false);

    // Swinging Timber Boss trailer whipping hard & shedding a log
    for (let i = 0; i < 18; i++) step(0, 0.65, true);
    rec.recordEvent('timber_log_drop', 'TIMBER WHIP!!');
    for (let i = 0; i < 10; i++) step(0, 0.55, true);

    const clip = rec.getBestClip();
    expect(clip.label).toBe('TIMBER WHIP!!');
    expect(clip.frames.some((f) => f.trailer?.visible)).toBe(true);
  });

  it('prevents idle or empty trailer drifting from drowning out chopper swat and clamps NaN whip', () => {
    const rec = new HighlightRecorder();
    let t = 0;
    const step = (whip: number, trailerVisible: boolean, alt = 0) => {
      t += HIGHLIGHT_SAMPLE_INTERVAL_SEC + 0.0005;
      rec.sample(HIGHLIGHT_SAMPLE_INTERVAL_SEC + 0.0005, {
        timeSec: t,
        combo: 0,
        dollarsOwed: 50000,
        nearbyPoliceCount: 0,
        trailerWhip01: whip,
        truck: makeTruckPose({ altitude: alt, jawOpen: 0 }),
        police: [],
        chopper: { active: true, pos: [0, 120, 4], quat: [0, 0, 0, 1], swatted: alt > 0 },
        trailer: trailerVisible
          ? { visible: true, pos: [0, 110, -6], forward: [0, 0, 1], wheelSpin: t * 5 }
          : undefined,
      });
    };

    // NaN whip must not poison window score
    step(Number.NaN, true);
    expect(Number.isFinite(rec.getBestClip().score)).toBe(true);

    // 28 frames of empty moderate drifting with trailer (no wrecks, no log drops)
    for (let i = 0; i < 28; i++) step(0.5, true);
    const driftOnlyScore = rec.getBestClip().score;
    expect(driftOnlyScore).toBeLessThanOrEqual(150);

    // Quiet gap, then a real chopper swat + air slam must decisively win
    for (let i = 0; i < 20; i++) step(0, false);
    for (let i = 0; i < 12; i++) step(0, false, 4.0);
    rec.recordEvent('chopper_swat', 'CHOPPER SWAT!!');
    rec.recordEvent('air_slam', 'AIR SLAM!!');
    for (let i = 0; i < 12; i++) step(0, false, 0);

    const clip = rec.getBestClip();
    expect(clip.label).toBe('CHOPPER SWAT!!');
    expect(clip.score).toBeGreaterThan(driftOnlyScore);
  });
});
