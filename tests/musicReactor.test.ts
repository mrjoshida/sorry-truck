import { describe, expect, it } from 'vitest';
import { MusicReactor, type MusicStateInput } from '../src/audio/MusicReactor';

const BASE_STATE: MusicStateInput = {
  combo: 1,
  wantedStars: 0,
  airborne: false,
  bareRims: false,
  health01: 1,
  turboActive: false,
  chromeActive: false,
};

const PENTATONIC = [329.63, 392.0, 440.0, 493.88, 587.33, 659.25, 783.99];
const CHORD_ROOTS = [82.41, 110.0, 123.47];

describe('MusicReactor', () => {
  it('initializes to clean default outlaw chase state', () => {
    const reactor = new MusicReactor();
    const t = reactor.getTelemetry();

    expect(t.bpm).toBe(142);
    expect(t.stepDurationSec).toBeCloseTo(60 / 142 / 2, 6);
    expect(t.filterCutoffHz).toBe(18000);
    expect(t.highpassHz).toBe(20);
    expect(t.pitchCents).toBe(0);
    expect(t.pitchMultiplier).toBe(1);
    expect(t.dropTwang).toBe(false);
    expect(t.cowbellEnabled).toBe(false);
    expect(t.overdriveAmount).toBe(0);
    expect(t.flutterCents).toBe(0);
    expect(t.chaosDrive01).toBe(0);
    expect(t.airborneShimmer01).toBe(0);
    expect(t.jobFormAccent).toBe('stock');
  });

  it('cycles ascending E-minor pentatonic riff notes on light streaks and resets after idle', () => {
    const reactor = new MusicReactor();
    const notes: Array<number | undefined> = [];
    for (let i = 0; i < PENTATONIC.length + 1; i++) {
      notes.push(reactor.onCollision('light', i + 1).riffNoteHz);
    }

    expect(notes).toEqual([...PENTATONIC, PENTATONIC[0]]);
    expect(reactor.getTelemetry().pitchCents).toBe(0);

    // Idle past reset window restarts from root E4
    reactor.update(2.0, BASE_STATE);
    expect(reactor.onCollision('light', 1).riffNoteHz).toBe(PENTATONIC[0]);
  });

  it('triggers cassette skip pitch-bend and in-key power chord on medium hits', () => {
    const reactor = new MusicReactor();
    const r1 = reactor.onCollision('medium', 2);
    const r2 = reactor.onCollision('medium', 3);

    expect(CHORD_ROOTS).toContain(r1.powerChordRootHz);
    expect(CHORD_ROOTS).toContain(r2.powerChordRootHz);
    expect(r1.riffNoteHz).toBeUndefined();

    const immediately = reactor.getTelemetry();
    expect(immediately.pitchCents).toBeLessThanOrEqual(-180);
    expect(immediately.pitchCents).toBeGreaterThanOrEqual(-380);
    expect(immediately.pitchMultiplier).toBeLessThan(0.92);

    // Spring recovers cleanly back to zero
    const mid = reactor.update(0.12, BASE_STATE);
    expect(Math.abs(mid.pitchCents)).toBeLessThan(Math.abs(immediately.pitchCents));
    const settled = reactor.update(0.9, BASE_STATE);
    expect(settled.pitchCents).toBe(0);
    expect(settled.pitchMultiplier).toBe(1);
  });

  it('dips LPF to ~1400 Hz on heavy hits and recovers faster than demolition', () => {
    const reactor = new MusicReactor();
    const reaction = reactor.onCollision('heavy', 4);
    expect(CHORD_ROOTS).toContain(reaction.powerChordRootHz);

    const t0 = reactor.getTelemetry();
    expect(t0.filterCutoffHz).toBeCloseTo(1400, 1);
    expect(t0.pitchCents).toBeLessThanOrEqual(-250);
    expect(t0.pitchCents).toBeGreaterThanOrEqual(-380);
    expect(t0.dropTwang).toBe(false);

    const recovered = reactor.update(0.45, BASE_STATE);
    expect(recovered.filterCutoffHz).toBe(18000);
  });

  it('slams LPF to 320 Hz, dips pitch -380 cents, drops 2 twang steps, and sweeps open over ~0.85s on demolition', () => {
    const reactor = new MusicReactor();
    const reaction = reactor.onCollision('demolition', 6);
    expect(reaction.powerChordRootHz).toBe(82.41);

    const t0 = reactor.getTelemetry();
    expect(t0.filterCutoffHz).toBe(320);
    expect(t0.pitchCents).toBe(-380);
    expect(t0.dropTwang).toBe(true);

    // Consume 2 dropped twang steps
    expect(reactor.consumeDropTwangStep()).toBe(true);
    expect(reactor.getTelemetry().dropTwang).toBe(true);
    expect(reactor.consumeDropTwangStep()).toBe(true);
    expect(reactor.getTelemetry().dropTwang).toBe(false);
    expect(reactor.consumeDropTwangStep()).toBe(false);

    // Heavy hit during demolition drop must NOT jump LPF prematurely brighter
    reactor.update(0.05, BASE_STATE);
    const lowBeforeHeavy = reactor.getTelemetry().filterCutoffHz;
    reactor.onCollision('heavy', 6);
    expect(reactor.getTelemetry().filterCutoffHz).toBe(lowBeforeHeavy);

    // Still deep below 800 Hz near start of sweep, clearly opening mid-sweep, full open at 0.85s
    const midSweep = reactor.update(0.35, BASE_STATE);
    expect(midSweep.filterCutoffHz).toBeGreaterThan(lowBeforeHeavy);
    expect(midSweep.filterCutoffHz).toBeLessThan(18000);

    const opened = reactor.update(0.5, BASE_STATE);
    expect(opened.filterCutoffHz).toBe(18000);
    expect(opened.pitchCents).toBe(0);
  });

  it('ramps airborne HPF shimmer and snaps it to 0 on landing with bass-drop chord punch', () => {
    const reactor = new MusicReactor();
    const airState: MusicStateInput = { ...BASE_STATE, airborne: true };

    const soaring = reactor.update(0.8, airState);
    expect(soaring.airborneShimmer01).toBeGreaterThan(0.95);
    expect(soaring.highpassHz).toBeGreaterThan(350);

    const landingReaction = reactor.onCollision('landing', 3);
    expect(landingReaction.powerChordRootHz).toBe(82.41);

    const landed = reactor.getTelemetry();
    expect(landed.airborneShimmer01).toBe(0);
    expect(landed.highpassHz).toBe(20);
    expect(landed.pitchCents).toBeLessThanOrEqual(-180);
  });

  it('scales BPM smoothly with combo & turbo while strictly clamping to 142..164', () => {
    const reactor = new MusicReactor();

    const low = reactor.update(1.0, { ...BASE_STATE, combo: 1, turboActive: false });
    expect(low.bpm).toBeCloseTo(142, 2);

    const mid = reactor.update(1.0, { ...BASE_STATE, combo: 5, turboActive: false });
    expect(mid.bpm).toBeGreaterThan(148);
    expect(mid.bpm).toBeLessThan(164);

    const turboLowCombo = reactor.update(1.5, { ...BASE_STATE, combo: 1, turboActive: true });
    expect(turboLowCombo.bpm).toBeCloseTo(156, 2);

    const turboClamped = reactor.update(1.5, { ...BASE_STATE, combo: 15, turboActive: true });
    expect(turboClamped.bpm).toBe(164);
    expect(turboClamped.stepDurationSec).toBeCloseTo(60 / 164 / 2, 6);

    const cooled = reactor.update(3.0, { ...BASE_STATE, combo: 1, turboActive: false });
    expect(cooled.bpm).toBeCloseTo(142, 1);
  });

  it('enables +/-14 cent analog tape flutter on bareRims or critical health < 0.30', () => {
    const reactor = new MusicReactor();

    // Healthy with intact tires has zero flutter
    const healthy = reactor.update(0.5, { ...BASE_STATE, bareRims: false, health01: 0.35 });
    expect(healthy.flutterCents).toBe(0);

    let maxAbsBare = 0;
    for (let i = 0; i < 40; i++) {
      const f = reactor.update(0.03, { ...BASE_STATE, bareRims: true, health01: 1 });
      maxAbsBare = Math.max(maxAbsBare, Math.abs(f.flutterCents));
      expect(Math.abs(f.flutterCents)).toBeLessThanOrEqual(14.0001);
    }
    expect(maxAbsBare).toBeGreaterThan(5);

    // Recovers cleanly when fixed, then triggers on low health < 0.30
    const fixed = reactor.update(1.0, { ...BASE_STATE, bareRims: false, health01: 1 });
    expect(fixed.flutterCents).toBe(0);

    let maxAbsLowHp = 0;
    for (let i = 0; i < 40; i++) {
      const f = reactor.update(0.03, { ...BASE_STATE, bareRims: false, health01: 0.22 });
      maxAbsLowHp = Math.max(maxAbsLowHp, Math.abs(f.flutterCents));
      expect(Math.abs(f.flutterCents)).toBeLessThanOrEqual(14.0001);
    }
    expect(maxAbsLowHp).toBeGreaterThan(5);
  });

  it('unlocks cowbell and overdrive when combo >= 5 or chromeActive', () => {
    const reactor = new MusicReactor();

    const calm = reactor.update(0.5, { ...BASE_STATE, combo: 4, chromeActive: false });
    expect(calm.cowbellEnabled).toBe(false);
    expect(calm.overdriveAmount).toBe(0);

    const highCombo = reactor.update(0.8, { ...BASE_STATE, combo: 5, chromeActive: false });
    expect(highCombo.cowbellEnabled).toBe(true);
    expect(highCombo.chaosDrive01).toBeGreaterThan(0.8);
    expect(highCombo.overdriveAmount).toBeGreaterThan(0.8);

    const chromeOnly = reactor.update(0.8, { ...BASE_STATE, combo: 1, chromeActive: true });
    expect(chromeOnly.cowbellEnabled).toBe(true);
    expect(chromeOnly.overdriveAmount).toBeGreaterThan(0.8);

    const cooled = reactor.update(2.0, { ...BASE_STATE, combo: 1, chromeActive: false });
    expect(cooled.cowbellEnabled).toBe(false);
    expect(cooled.overdriveAmount).toBe(0);
    expect(cooled.chaosDrive01).toBeLessThan(0.01);
  });

  it('resets all transient and streak state cleanly via reset()', () => {
    const reactor = new MusicReactor();
    reactor.onCollision('light', 1);
    reactor.onCollision('light', 2);
    reactor.onCollision('demolition', 8);
    reactor.update(0.1, {
      combo: 12,
      wantedStars: 5,
      airborne: true,
      bareRims: true,
      health01: 0.1,
      turboActive: true,
      chromeActive: true,
    });

    reactor.reset();
    const t = reactor.getTelemetry();
    expect(t.bpm).toBe(142);
    expect(t.filterCutoffHz).toBe(18000);
    expect(t.highpassHz).toBe(20);
    expect(t.pitchCents).toBe(0);
    expect(t.pitchMultiplier).toBe(1);
    expect(t.dropTwang).toBe(false);
    expect(t.cowbellEnabled).toBe(false);
    expect(t.overdriveAmount).toBe(0);
    expect(t.flutterCents).toBe(0);
    expect(t.chaosDrive01).toBe(0);
    expect(t.airborneShimmer01).toBe(0);
    expect(reactor.consumeDropTwangStep()).toBe(false);
    expect(reactor.onCollision('light', 1).riffNoteHz).toBe(PENTATONIC[0]);
  });

  it('reuses frame and telemetry objects across updates (zero per-frame allocations)', () => {
    const reactor = new MusicReactor();
    const f1 = reactor.update(0.016, BASE_STATE);
    const f2 = reactor.update(0.016, { ...BASE_STATE, airborne: true });
    expect(f1).toBe(f2);

    const t1 = reactor.getTelemetry();
    const t2 = reactor.getTelemetry();
    expect(t1).toBe(t2);
  });

  it('propagates jobForm accent state and resets back to stock', () => {
    const reactor = new MusicReactor();
    for (const form of ['logging', 'dozer', 'tanker', 'broadcast', 'stock'] as const) {
      const f = reactor.update(0.016, { ...BASE_STATE, jobForm: form });
      expect(f.jobFormAccent).toBe(form);
      expect(reactor.getTelemetry().jobFormAccent).toBe(form);
    }
    reactor.update(0.016, { ...BASE_STATE, jobForm: 'broadcast' });
    reactor.reset();
    expect(reactor.getTelemetry().jobFormAccent).toBe('stock');
  });

  it('fires combo milestone stingers once per climb (5/8/10) and resets below 5 or on reset()', () => {
    const reactor = new MusicReactor();
    expect(reactor.onComboMilestone(Number.NaN)).toBe(0);
    expect(reactor.onComboMilestone(4)).toBe(0);
    expect(reactor.onComboMilestone(5)).toBe(1);
    expect(reactor.onComboMilestone(6)).toBe(0);
    // Non-finite input must not re-arm already fired milestones
    expect(reactor.onComboMilestone(Number.NaN)).toBe(0);
    expect(reactor.onComboMilestone(5)).toBe(0);
    expect(reactor.onComboMilestone(8)).toBe(2);
    expect(reactor.onComboMilestone(9)).toBe(0);
    expect(reactor.onComboMilestone(10)).toBe(3);
    expect(reactor.onComboMilestone(12)).toBe(0);

    // Dropping below 5 re-arms milestones; jumping straight 0 -> 10 fires tier 3 once
    expect(reactor.onComboMilestone(4)).toBe(0);
    expect(reactor.onComboMilestone(10)).toBe(3);
    expect(reactor.onComboMilestone(10)).toBe(0);

    // reset() re-arms milestones
    reactor.reset();
    expect(reactor.onComboMilestone(5)).toBe(1);
  });

  it('applies upward pitch flourish, clears beat drop, and lifts LPF on chopper swat', () => {
    const reactor = new MusicReactor();
    reactor.onCollision('demolition', 6);
    expect(reactor.getTelemetry().filterCutoffHz).toBe(320);
    expect(reactor.getTelemetry().dropTwang).toBe(true);

    reactor.onChopperSwat();
    const peak = reactor.getTelemetry();
    expect(peak.filterCutoffHz).toBe(18000);
    expect(peak.pitchCents).toBe(160);
    expect(peak.dropTwang).toBe(false);
    expect(reactor.consumeDropTwangStep()).toBe(false);
    expect(peak.pitchMultiplier).toBeGreaterThan(1.05);

    const settled = reactor.update(1.0, BASE_STATE);
    expect(settled.pitchCents).toBe(0);
    expect(settled.filterCutoffHz).toBe(18000);
  });
});
