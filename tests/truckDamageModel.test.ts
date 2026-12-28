import { describe, expect, it } from 'vitest';
import {
  ALL_WHEEL_IDS,
  PIT_STOP_REPAIR_DURATION_S,
  TruckDamageModel,
} from '../src/core/TruckDamageModel';

describe('TruckDamageModel', () => {
  it('starts fully intact and applies directional L/R headlight, lens, bumper, and stack damage', () => {
    const model = new TruckDamageModel();
    const init = model.getSnapshot();
    expect(init.blownCount).toBe(0);
    expect(init.headlightL).toBe('intact');
    expect(init.headlightR).toBe('intact');
    expect(init.rightLensMissing).toBe(false);
    expect(init.steeringPull).toBe(0);
    expect(init.rearGripScale).toBe(1);

    const flRes = model.applyDirectionalImpact(-0.8, 1.8, 0.72, 0.6);
    expect(flRes.newlyBlownWheels).toContain('FL');
    expect(flRes.newlyBrokeHeadlight).toBe('L');
    expect(model.getSnapshot().headlightL).toBe('broken');
    expect(model.getSnapshot().headlightR).toBe('intact');
    expect(model.getSnapshot().steeringPull).toBeLessThan(0);

    const frRes = model.applyDirectionalImpact(0.9, 1.5, 0.8, 0.5);
    expect(frRes.newlyBrokeHeadlight).toBe('R');
    expect(frRes.poppedRightLens).toBe(true);
    expect(frRes.crookedBumper).toBe(true);
    expect(frRes.bentStack).toBe(true);
    const snap = model.getSnapshot();
    expect(snap.rightLensMissing).toBe(true);
    expect(snap.bumperCrooked01).toBeGreaterThan(0.5);
    expect(snap.stackRightBent01).toBeGreaterThan(0.5);
    expect(snap.radiatorSteam).toBe(true);
  });

  it('blows axles progressively on spike strips from front to mid-rear to back-rear', () => {
    const model = new TruckDamageModel();
    const first = model.applySpikeStripHit(0.9);
    expect(first.newlyBlownWheels).toEqual(['FL', 'FR']);
    expect(model.getSnapshot().blownCount).toBe(2);
    expect(model.getSnapshot().steeringPull).toBe(0);

    const second = model.applySpikeStripHit(0.7);
    expect(second.newlyBlownWheels).toEqual(['RL1', 'RR1']);
    expect(model.getSnapshot().anyRearBlown).toBe(true);
    expect(model.getSnapshot().rearGripScale).toBeCloseTo(0.8, 4);

    const third = model.applySpikeStripHit(0.5);
    expect(third.newlyBlownWheels).toEqual(['RL2', 'RR2']);
    expect(model.getSnapshot().blownCount).toBe(6);
    expect(model.getSnapshot().rearGripScale).toBeCloseTo(0.6, 4);

    const fourth = model.applySpikeStripHit(0.3);
    expect(fourth.newlyBlownWheels).toEqual([]);
  });

  it('shreds rear tires progressively during prolonged high-speed drifting', () => {
    const model = new TruckDamageModel();
    let blownTotal: string[] = [];
    for (let i = 0; i < 60; i++) {
      blownTotal.push(...model.updateDriftWear(0.25, true, 28, 0.3));
    }
    expect(blownTotal.length).toBeGreaterThanOrEqual(1);
    expect(blownTotal.every((w) => w.startsWith('R'))).toBe(true);
    expect(model.getSnapshot().wheels.FL).toBe(true);
    expect(model.getSnapshot().wheels.FR).toBe(true);
  });

  it('choreographs 0.85s pit-stop restoration snapping tires, bumper, stack, lens, and lights back', () => {
    const model = new TruckDamageModel();
    model.syncFromHealth(0.1, true);
    expect(model.getSnapshot().blownCount).toBe(6);
    expect(model.getSnapshot().rightLensMissing).toBe(true);

    model.startPitStopRepair(true);
    const popped: string[] = [];
    let snappedBumper = false;
    let snappedStack = false;
    let snappedLens = false;
    let flashed = false;
    let finished = false;

    for (let i = 0; i < 20; i++) {
      const ev = model.update(PIT_STOP_REPAIR_DURATION_S / 15);
      popped.push(...ev.poppedWheels);
      if (ev.snappedBumper) snappedBumper = true;
      if (ev.snappedStack) snappedStack = true;
      if (ev.snappedLens) snappedLens = true;
      if (ev.flashedHeadlights) flashed = true;
      if (ev.finished) finished = true;
    }

    expect(popped.length).toBe(ALL_WHEEL_IDS.length);
    expect(snappedBumper).toBe(true);
    expect(snappedStack).toBe(true);
    expect(snappedLens).toBe(true);
    expect(flashed).toBe(true);
    expect(finished).toBe(true);

    const end = model.getSnapshot();
    expect(end.blownCount).toBe(0);
    expect(end.bumperCrooked01).toBe(0);
    expect(end.stackRightBent01).toBe(0);
    expect(end.rightLensMissing).toBe(false);
    expect(end.headlightL).toBe('intact');
    expect(end.headlightR).toBe('intact');
    expect(end.radiatorSteam).toBe(false);
  });
});
