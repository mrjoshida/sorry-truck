import { describe, expect, it } from 'vitest';
import {
  CANOPY_COLLAPSE_DOLLARS,
  CANOPY_COLLAPSE_DURATION_S,
  CANOPY_DROP_HEIGHT_M,
  CANOPY_SLOW_MO_DURATION_S,
  CANOPY_SLOW_MO_SCALE,
  CanopyCollapse,
} from '../src/world/CanopyCollapse';

describe('CanopyCollapse', () => {
  it('starts intact with clean defaults', () => {
    const canopy = new CanopyCollapse();
    expect(canopy.getState()).toEqual({
      explodedCount: 0,
      phase: 'intact',
      collapseProgress01: 0,
      tiltRad: 0,
      dropOffsetM: 0,
      slowMoScale: 1.0,
      leveledTriggered: false,
    });
  });

  it('ignores duplicate and out-of-range pump indices idempotently', () => {
    const canopy = new CanopyCollapse();
    expect(canopy.notifyPumpExploded(-1)).toBeNull();
    expect(canopy.notifyPumpExploded(4)).toBeNull();
    expect(canopy.notifyPumpExploded(1.5)).toBeNull();
    expect(canopy.notifyPumpExploded(Number.NaN)).toBeNull();

    expect(canopy.notifyPumpExploded(0)).toBeNull();
    expect(canopy.notifyPumpExploded(0)).toBeNull();
    expect(canopy.getState().explodedCount).toBe(1);
    expect(canopy.getState().phase).toBe('intact');
  });

  it('triggers sag at 2 pumps and settles into mild tilt/drop without slow-mo', () => {
    const canopy = new CanopyCollapse();
    expect(canopy.notifyPumpExploded(0)).toBeNull();

    const sagEvent = canopy.notifyPumpExploded(2);
    expect(sagEvent).toEqual({
      type: 'sag',
      headline: 'OPE! & GO CANOPY GROANING!',
    });

    // Re-reporting an already exploded pump or a 3rd pump does not re-emit sag.
    expect(canopy.notifyPumpExploded(2)).toBeNull();
    expect(canopy.notifyPumpExploded(1)).toBeNull();

    const frame = canopy.update(0.25);
    expect(frame.phase).toBe('sagging');
    expect(frame.explodedCount).toBe(3);
    expect(frame.dropOffsetM).toBeLessThan(0);
    expect(frame.dropOffsetM).toBeGreaterThan(-1.2);
    expect(Math.abs(frame.tiltRad)).toBeGreaterThan(0.02);
    expect(frame.slowMoScale).toBe(1.0);
    expect(frame.leveledTriggered).toBe(false);
    expect(frame.fireballOffsets).toEqual([]);
  });

  it('triggers collapse, slow-mo easing, cascading fireballs, bounce settle, and leveled reward at 4 pumps', () => {
    const canopy = new CanopyCollapse();
    canopy.notifyPumpExploded(0);
    canopy.notifyPumpExploded(1);
    canopy.notifyPumpExploded(2);

    const collapseEvent = canopy.notifyPumpExploded(3);
    expect(collapseEvent).toEqual({
      type: 'collapse',
      dollars: CANOPY_COLLAPSE_DOLLARS,
      label: 'GAS STATION LEVELED!',
      headline: 'OPE! & GO CANOPY COMPLETELY FLATTENED!',
    });

    const immediate = canopy.getState();
    expect(immediate.phase).toBe('collapsing');
    expect(immediate.leveledTriggered).toBe(true);
    expect(immediate.slowMoScale).toBeCloseTo(CANOPY_SLOW_MO_SCALE, 5);
    expect(canopy.notifyPumpExploded(3)).toBeNull();

    const allFireballs: Array<{ x: number; y: number; z: number }> = [];
    let sawMidSlowMo = false;
    let sawBounceLift = false;
    let prevDrop = 0;

    for (let i = 0; i < 40; i++) {
      const dt = 0.05;
      const frame = canopy.update(dt);
      allFireballs.push(...frame.fireballOffsets);

      const elapsed = (i + 1) * dt;
      if (elapsed > 0.1 && elapsed < CANOPY_SLOW_MO_DURATION_S - 0.05) {
        if (frame.slowMoScale > CANOPY_SLOW_MO_SCALE && frame.slowMoScale < 1.0) {
          sawMidSlowMo = true;
        }
      }
      if (elapsed >= CANOPY_SLOW_MO_DURATION_S + 0.01) {
        expect(frame.slowMoScale).toBe(1.0);
      }
      if (prevDrop <= -CANOPY_DROP_HEIGHT_M + 0.05 && frame.dropOffsetM > prevDrop + 0.01) {
        sawBounceLift = true;
      }
      prevDrop = frame.dropOffsetM;
    }

    expect(sawMidSlowMo).toBe(true);
    expect(sawBounceLift).toBe(true);
    expect(allFireballs.length).toBeGreaterThanOrEqual(4);
    for (const fb of allFireballs) {
      expect(Math.abs(fb.x)).toBeLessThanOrEqual(1);
      expect(fb.y).toBeGreaterThanOrEqual(0);
      expect(fb.y).toBeLessThanOrEqual(1);
      expect(Math.abs(fb.z)).toBeLessThanOrEqual(1);
    }

    // No duplicate fireball cues fire after collapse finishes.
    const post = canopy.update(0.2);
    expect(post.phase).toBe('collapsed');
    expect(post.collapseProgress01).toBe(1);
    expect(post.dropOffsetM).toBeCloseTo(-CANOPY_DROP_HEIGHT_M, 5);
    expect(Math.abs(post.tiltRad)).toBeGreaterThan(0.2);
    expect(post.slowMoScale).toBe(1.0);
    expect(post.fireballOffsets).toEqual([]);
  });

  it('handles large single dt steps and restores cleanly on reset()', () => {
    const canopy = new CanopyCollapse(4);
    canopy.notifyPumpExploded(0);
    canopy.notifyPumpExploded(1);
    canopy.notifyPumpExploded(2);
    canopy.notifyPumpExploded(3);

    const frame = canopy.update(CANOPY_COLLAPSE_DURATION_S + 1);
    expect(frame.phase).toBe('collapsed');
    expect(frame.collapseProgress01).toBe(1);
    expect(frame.dropOffsetM).toBeCloseTo(-CANOPY_DROP_HEIGHT_M, 5);
    expect(frame.slowMoScale).toBe(1.0);
    expect(frame.fireballOffsets.length).toBe(6);

    canopy.reset();
    expect(canopy.getState()).toEqual({
      explodedCount: 0,
      phase: 'intact',
      collapseProgress01: 0,
      tiltRad: 0,
      dropOffsetM: 0,
      slowMoScale: 1.0,
      leveledTriggered: false,
    });

    // Can re-trigger both events cleanly after reset.
    expect(canopy.notifyPumpExploded(0)).toBeNull();
    expect(canopy.notifyPumpExploded(1)?.type).toBe('sag');
    expect(canopy.notifyPumpExploded(2)).toBeNull();
    expect(canopy.notifyPumpExploded(3)?.type).toBe('collapse');
  });

  it('returns independent state snapshots and tolerates negative or NaN dt', () => {
    const canopy = new CanopyCollapse();
    const snap = canopy.getState();
    snap.explodedCount = 99;
    snap.phase = 'collapsed';
    expect(canopy.getState().explodedCount).toBe(0);
    expect(canopy.getState().phase).toBe('intact');

    canopy.notifyPumpExploded(0);
    canopy.notifyPumpExploded(1);
    canopy.notifyPumpExploded(2);
    canopy.notifyPumpExploded(3);
    const f1 = canopy.update(-1);
    const f2 = canopy.update(Number.NaN);
    expect(f1.collapseProgress01).toBe(0);
    expect(f2.collapseProgress01).toBe(0);
  });

  it('tilts toward the last exploded side and supports custom totalPumps', () => {
    const leftSide = new CanopyCollapse(4);
    leftSide.notifyPumpExploded(3);
    leftSide.notifyPumpExploded(2);
    leftSide.notifyPumpExploded(1);
    leftSide.notifyPumpExploded(0);
    const leftFinal = leftSide.update(CANOPY_COLLAPSE_DURATION_S);
    expect(leftFinal.tiltRad).toBeLessThan(0);

    const small = new CanopyCollapse(1);
    expect(small.notifyPumpExploded(0)?.type).toBe('collapse');
  });
});
