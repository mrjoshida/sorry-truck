import type { JobFormId } from '../core/JobFormManager';

export type MusicCollisionKind = 'light' | 'medium' | 'heavy' | 'demolition' | 'landing';

export interface MusicStateInput {
  combo: number;
  wantedStars: number;
  airborne: boolean;
  bareRims: boolean;
  health01: number;
  turboActive: boolean;
  chromeActive: boolean;
  jobForm?: JobFormId;
}

export interface MusicCollisionReaction {
  riffNoteHz?: number;
  powerChordRootHz?: number;
}

export interface MusicReactorFrame {
  bpm: number;
  stepDurationSec: number;
  filterCutoffHz: number;
  highpassHz: number;
  pitchMultiplier: number;
  pitchCents: number;
  dropTwang: boolean;
  cowbellEnabled: boolean;
  overdriveAmount: number;
  flutterCents: number;
  chaosDrive01: number;
  airborneShimmer01: number;
  jobFormAccent: JobFormId;
}

const MIN_BPM = 142;
const MAX_BPM = 164;
const TURBO_BPM_BOOST = 14;

const DEFAULT_LPF_HZ = 18000;
const DEMOLITION_LPF_HZ = 320;
const DEMOLITION_LPF_DURATION_SEC = 0.85;
const HEAVY_LPF_HZ = 1400;
const HEAVY_LPF_DURATION_SEC = 0.42;
const LANDING_LPF_HZ = 4200;
const LANDING_LPF_DURATION_SEC = 0.28;

const DEFAULT_HPF_HZ = 20;
const MAX_AIRBORNE_HPF_HZ = 420;
const HPF_RATIO = MAX_AIRBORNE_HPF_HZ / DEFAULT_HPF_HZ;

const SPRING_OMEGA = 18;
const SPRING_ZETA = 0.82;
const MAX_SUBSTEP_SEC = 0.02;
const MAX_TOTAL_DT_SEC = 10;

const FLUTTER_MAX_CENTS = 14;
const RIFF_RESET_SEC = 1.6;

/** Ascending E-minor pentatonic blues scale for light prop/guardrail streaks. */
const PENTATONIC_RIFF_HZ = [329.63, 392.0, 440.0, 493.88, 587.33, 659.25, 783.99] as const;

/** In-key E-minor / A-minor / B-minor power-chord roots. */
const POWER_CHORD_ROOTS_HZ = [82.41, 110.0, 123.47] as const;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/**
 * Headless-safe, allocation-free state machine driving collision-reactive chase music:
 * cassette pitch-skip dips, demolition LPF beat-drops, ascending blues-pentatonic streaks,
 * airborne HPF shimmer, bare-rim/low-health analog tape flutter, and chaos overdrive/cowbell.
 */
export class MusicReactor {
  private bpm = MIN_BPM;
  private filterCutoffHz = DEFAULT_LPF_HZ;
  private lpfSweepStartHz = DEFAULT_LPF_HZ;
  private lpfSweepElapsed = 0;
  private lpfSweepDuration = 0;

  private impactPitchCents = 0;
  private impactPitchVel = 0;
  private flutterPhase = 0;
  private flutterDepth = 0;
  private flutterCents = 0;

  private beatDropStepsRemaining = 0;
  private riffStreakIndex = 0;
  private riffIdleSec = 0;
  private chordCursor = 0;
  private comboMilestoneReached: 0 | 1 | 2 | 3 = 0;
  private jobFormAccent: JobFormId = 'stock';

  private airborneShimmer01 = 0;
  private chaosDrive01 = 0;
  private cowbellEnabled = false;
  private overdriveAmount = 0;

  private readonly frame: MusicReactorFrame = {
    bpm: MIN_BPM,
    stepDurationSec: 60 / MIN_BPM / 2,
    filterCutoffHz: DEFAULT_LPF_HZ,
    highpassHz: DEFAULT_HPF_HZ,
    pitchMultiplier: 1,
    pitchCents: 0,
    dropTwang: false,
    cowbellEnabled: false,
    overdriveAmount: 0,
    flutterCents: 0,
    chaosDrive01: 0,
    airborneShimmer01: 0,
    jobFormAccent: 'stock',
  };

  private readonly telemetry: MusicReactorFrame = { ...this.frame };

  reset(): void {
    this.bpm = MIN_BPM;
    this.filterCutoffHz = DEFAULT_LPF_HZ;
    this.lpfSweepStartHz = DEFAULT_LPF_HZ;
    this.lpfSweepElapsed = 0;
    this.lpfSweepDuration = 0;

    this.impactPitchCents = 0;
    this.impactPitchVel = 0;
    this.flutterPhase = 0;
    this.flutterDepth = 0;
    this.flutterCents = 0;

    this.beatDropStepsRemaining = 0;
    this.riffStreakIndex = 0;
    this.riffIdleSec = 0;
    this.chordCursor = 0;
    this.comboMilestoneReached = 0;
    this.jobFormAccent = 'stock';

    this.airborneShimmer01 = 0;
    this.chaosDrive01 = 0;
    this.cowbellEnabled = false;
    this.overdriveAmount = 0;

    this.syncFrame();
  }

  onCollision(kind: MusicCollisionKind, combo = 1): MusicCollisionReaction {
    const safeCombo = Number.isFinite(combo) ? Math.max(1, combo) : 1;

    if (kind === 'light') {
      const riffNoteHz = PENTATONIC_RIFF_HZ[this.riffStreakIndex];
      this.riffStreakIndex = (this.riffStreakIndex + 1) % PENTATONIC_RIFF_HZ.length;
      this.riffIdleSec = 0;
      this.syncFrame();
      return { riffNoteHz };
    }

    if (kind === 'medium') {
      this.applyPitchDip(-180);
      const root = POWER_CHORD_ROOTS_HZ[this.chordCursor % POWER_CHORD_ROOTS_HZ.length];
      this.chordCursor = (this.chordCursor + 1) % POWER_CHORD_ROOTS_HZ.length;
      this.syncFrame();
      return { powerChordRootHz: root };
    }

    if (kind === 'heavy') {
      const dip = -clamp(250 + Math.min(40, (safeCombo - 1) * 5), 250, 290);
      this.applyPitchDip(dip);
      this.triggerLpfDrop(HEAVY_LPF_HZ, HEAVY_LPF_DURATION_SEC);
      const root = POWER_CHORD_ROOTS_HZ[this.chordCursor % POWER_CHORD_ROOTS_HZ.length];
      this.chordCursor = (this.chordCursor + 1) % POWER_CHORD_ROOTS_HZ.length;
      this.syncFrame();
      return { powerChordRootHz: root };
    }

    if (kind === 'demolition') {
      this.applyPitchDip(-380);
      this.triggerLpfDrop(DEMOLITION_LPF_HZ, DEMOLITION_LPF_DURATION_SEC);
      this.beatDropStepsRemaining = 2;
      this.syncFrame();
      return { powerChordRootHz: POWER_CHORD_ROOTS_HZ[0] };
    }

    // 'landing': snap airborne shimmer shut with bass-drop punch
    this.airborneShimmer01 = 0;
    this.applyPitchDip(-210);
    this.triggerLpfDrop(LANDING_LPF_HZ, LANDING_LPF_DURATION_SEC);
    this.syncFrame();
    return { powerChordRootHz: POWER_CHORD_ROOTS_HZ[0] };
  }

  onComboMilestone(combo: number): 0 | 1 | 2 | 3 {
    if (!Number.isFinite(combo)) {
      return 0;
    }
    if (combo < 5) {
      this.comboMilestoneReached = 0;
      return 0;
    }
    if (combo >= 10 && this.comboMilestoneReached < 3) {
      this.comboMilestoneReached = 3;
      return 3;
    }
    if (combo >= 8 && this.comboMilestoneReached < 2) {
      this.comboMilestoneReached = 2;
      return 2;
    }
    if (combo >= 5 && this.comboMilestoneReached < 1) {
      this.comboMilestoneReached = 1;
      return 1;
    }
    return 0;
  }

  onChopperSwat(): void {
    this.impactPitchCents = 160;
    this.impactPitchVel = 0;
    this.beatDropStepsRemaining = 0;
    this.filterCutoffHz = DEFAULT_LPF_HZ;
    this.lpfSweepStartHz = DEFAULT_LPF_HZ;
    this.lpfSweepElapsed = 0;
    this.lpfSweepDuration = 0;
    this.syncFrame();
  }

  update(dt: number, state: MusicStateInput): MusicReactorFrame {
    const clampedCombo = Number.isFinite(state.combo) ? Math.max(0, state.combo) : 0;
    const clampedStars = Number.isFinite(state.wantedStars) ? clamp(state.wantedStars, 0, 5) : 0;
    const clampedHealth = Number.isFinite(state.health01) ? clamp(state.health01, 0, 1) : 1;
    this.jobFormAccent = state.jobForm ?? 'stock';

    const chaosActive = clampedCombo >= 5 || state.chromeActive;
    const flutterActive = state.bareRims || clampedHealth < 0.3;

    const comboRatio = clamp((Math.max(1, clampedCombo) - 1) / 9, 0, 1);
    const rawTargetBpm = MIN_BPM + comboRatio * (MAX_BPM - MIN_BPM) + (state.turboActive ? TURBO_BPM_BOOST : 0);
    const targetBpm = clamp(rawTargetBpm, MIN_BPM, MAX_BPM);
    const targetChaos = chaosActive
      ? 1
      : clamp(clampedStars * 0.08 + Math.max(0, clampedCombo - 1) * 0.06, 0, 0.45);
    const targetShimmer = state.airborne ? 1 : 0;
    const targetFlutter = flutterActive ? 1 : 0;

    let remaining = Number.isFinite(dt) && dt > 0 ? Math.min(dt, MAX_TOTAL_DT_SEC) : 0;
    while (remaining > 0) {
      const step = remaining > MAX_SUBSTEP_SEC ? MAX_SUBSTEP_SEC : remaining;
      remaining -= step;

      // Damped spring recovery for cassette skip pitch dip
      if (this.impactPitchCents !== 0 || this.impactPitchVel !== 0) {
        const accel = -SPRING_OMEGA * SPRING_OMEGA * this.impactPitchCents
          - 2 * SPRING_ZETA * SPRING_OMEGA * this.impactPitchVel;
        this.impactPitchVel += accel * step;
        this.impactPitchCents += this.impactPitchVel * step;
        if (Math.abs(this.impactPitchCents) < 0.05 && Math.abs(this.impactPitchVel) < 0.5) {
          this.impactPitchCents = 0;
          this.impactPitchVel = 0;
        }
      }

      // Exponential LPF sweep back to 18 kHz
      if (this.lpfSweepDuration > 0) {
        this.lpfSweepElapsed += step;
        if (this.lpfSweepElapsed >= this.lpfSweepDuration) {
          this.filterCutoffHz = DEFAULT_LPF_HZ;
          this.lpfSweepStartHz = DEFAULT_LPF_HZ;
          this.lpfSweepElapsed = 0;
          this.lpfSweepDuration = 0;
        } else {
          const p = this.lpfSweepElapsed / this.lpfSweepDuration;
          const curved = Math.pow(p, 1.35);
          this.filterCutoffHz = this.lpfSweepStartHz * Math.pow(DEFAULT_LPF_HZ / this.lpfSweepStartHz, curved);
        }
      }

      // BPM smoothing (snap cleanly near target so 142 and 164 settle exactly)
      this.bpm += (targetBpm - this.bpm) * (1 - Math.exp(-4.0 * step));
      if (Math.abs(targetBpm - this.bpm) < 0.05) {
        this.bpm = targetBpm;
      }
      this.bpm = clamp(this.bpm, MIN_BPM, MAX_BPM);

      // Airborne HPF shimmer
      const shimmerRate = targetShimmer > this.airborneShimmer01 ? 5.5 : 7.0;
      this.airborneShimmer01 += (targetShimmer - this.airborneShimmer01) * (1 - Math.exp(-shimmerRate * step));
      if (Math.abs(targetShimmer - this.airborneShimmer01) < 0.001) {
        this.airborneShimmer01 = targetShimmer;
      }

      // Chaos drive envelope
      const chaosRate = targetChaos > this.chaosDrive01 ? 4.0 : 2.6;
      this.chaosDrive01 += (targetChaos - this.chaosDrive01) * (1 - Math.exp(-chaosRate * step));
      if (Math.abs(targetChaos - this.chaosDrive01) < 0.001) {
        this.chaosDrive01 = targetChaos;
      }

      // Analog tape flutter wobble (+/-14 cents on bare rims or critical damage)
      const flutterRate = targetFlutter > this.flutterDepth ? 12.0 : 10.0;
      this.flutterDepth += (targetFlutter - this.flutterDepth) * (1 - Math.exp(-flutterRate * step));
      if (this.flutterDepth < 0.001 && targetFlutter === 0) {
        this.flutterDepth = 0;
        this.flutterCents = 0;
      } else {
        this.flutterPhase += step * 11.4;
        const wave = Math.sin(this.flutterPhase) * 0.72 + Math.sin(this.flutterPhase * 2.31 + 1.1) * 0.28;
        this.flutterCents = clamp(wave * FLUTTER_MAX_CENTS * this.flutterDepth, -FLUTTER_MAX_CENTS, FLUTTER_MAX_CENTS);
      }

      // Reset ascending blues riff cursor after brief idle gap
      if (this.riffStreakIndex > 0) {
        this.riffIdleSec += step;
        if (this.riffIdleSec >= RIFF_RESET_SEC) {
          this.riffStreakIndex = 0;
          this.riffIdleSec = 0;
        }
      }
    }

    this.cowbellEnabled = chaosActive;
    this.overdriveAmount = chaosActive ? clamp(0.25 + 0.75 * this.chaosDrive01, 0, 1) : 0;

    this.syncFrame();
    return this.frame;
  }

  consumeDropTwangStep(): boolean {
    if (this.beatDropStepsRemaining <= 0) {
      return false;
    }
    this.beatDropStepsRemaining--;
    this.frame.dropTwang = this.beatDropStepsRemaining > 0;
    return true;
  }

  getTelemetry(): MusicReactorFrame {
    this.telemetry.bpm = this.frame.bpm;
    this.telemetry.stepDurationSec = this.frame.stepDurationSec;
    this.telemetry.filterCutoffHz = this.frame.filterCutoffHz;
    this.telemetry.highpassHz = this.frame.highpassHz;
    this.telemetry.pitchMultiplier = this.frame.pitchMultiplier;
    this.telemetry.pitchCents = this.frame.pitchCents;
    this.telemetry.dropTwang = this.frame.dropTwang;
    this.telemetry.cowbellEnabled = this.frame.cowbellEnabled;
    this.telemetry.overdriveAmount = this.frame.overdriveAmount;
    this.telemetry.flutterCents = this.frame.flutterCents;
    this.telemetry.chaosDrive01 = this.frame.chaosDrive01;
    this.telemetry.airborneShimmer01 = this.frame.airborneShimmer01;
    this.telemetry.jobFormAccent = this.frame.jobFormAccent;
    return this.telemetry;
  }

  private applyPitchDip(targetCents: number): void {
    const dipped = Math.min(this.impactPitchCents, targetCents);
    this.impactPitchCents = clamp(dipped, -380, 0);
    this.impactPitchVel = 0;
  }

  private triggerLpfDrop(targetHz: number, durationSec: number): void {
    if (targetHz <= this.filterCutoffHz) {
      this.filterCutoffHz = targetHz;
      this.lpfSweepStartHz = targetHz;
      this.lpfSweepElapsed = 0;
      this.lpfSweepDuration = durationSec;
    }
  }

  private syncFrame(): void {
    const totalCents = this.impactPitchCents + this.flutterCents;
    this.frame.bpm = this.bpm;
    this.frame.stepDurationSec = 60 / this.bpm / 2;
    this.frame.filterCutoffHz = this.filterCutoffHz;
    this.frame.highpassHz = DEFAULT_HPF_HZ * Math.pow(HPF_RATIO, this.airborneShimmer01);
    this.frame.pitchCents = totalCents;
    this.frame.pitchMultiplier = Math.pow(2, totalCents / 1200);
    this.frame.dropTwang = this.beatDropStepsRemaining > 0;
    this.frame.cowbellEnabled = this.cowbellEnabled;
    this.frame.overdriveAmount = this.overdriveAmount;
    this.frame.flutterCents = this.flutterCents;
    this.frame.chaosDrive01 = this.chaosDrive01;
    this.frame.airborneShimmer01 = this.airborneShimmer01;
    this.frame.jobFormAccent = this.jobFormAccent;
  }
}
