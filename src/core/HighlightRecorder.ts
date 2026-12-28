import type { JobFormId, JobFormTier } from './JobFormManager';
import type { ChopperReplayPose } from '../entities/NewsChopper';
import type { PoliceReplayPose } from '../entities/PoliceDirector';
import type { TrailerReplayPose } from '../entities/LoggingTrailer';
import { ALL_WHEEL_IDS, type TruckDamageSnapshot } from './TruckDamageModel';

export type HighlightEventKind =
  | 'chopper_swat'
  | 'air_slam'
  | 'landmark'
  | 'demolition'
  | 'rooftop_shear'
  | 'trailer_whip'
  | 'trailer_shatter'
  | 'timber_log_drop'
  | 'stunt'
  | 'job_form'
  | 'cop_wreck'
  | 'gas_pump'
  | 'domino'
  | 'pole_snap'
  | 'blowout'
  | 'apology_blast'
  | 'big_air'
  | 'combo';

export interface HighlightTruckPose {
  pos: [number, number, number];
  forward: [number, number, number];
  altitude: number;
  altVel: number;
  bodyRoll: number;
  extraSpinYawRad: number;
  wheelSpin: number;
  steerVisualAngle: number;
  jawOpen: number;
  wince01: number;
  health01: number;
  jobForm: JobFormId;
  jobTier?: JobFormTier;
  blownWheelMask: number;
  rightLensMissing: boolean;
  bumperCrooked01: number;
  stackRightBent01: number;
}

export interface HighlightKeyframe {
  timeSec: number;
  eventScore: number;
  eventLabel: string | null;
  combo: number;
  dollarsOwed: number;
  impactFlash?: number;
  truck: HighlightTruckPose;
  police: PoliceReplayPose[];
  chopper: ChopperReplayPose;
  trailer?: TrailerReplayPose;
}

export interface HighlightClip {
  frames: HighlightKeyframe[];
  score: number;
  label: string;
  peakIdx: number;
}

export const HIGHLIGHT_SAMPLE_INTERVAL_SEC = 1 / 12;
export const HIGHLIGHT_WINDOW_FRAMES = 28;
export const HIGHLIGHT_POST_PEAK_FRAMES = 10;
export const HIGHLIGHT_MIN_CLIP_FRAMES = 8;

const EVENT_WEIGHTS: Record<HighlightEventKind, number> = {
  trailer_shatter: 155,
  chopper_swat: 140,
  trailer_whip: 130,
  landmark: 120,
  demolition: 95,
  rooftop_shear: 90,
  job_form: 75,
  air_slam: 65,
  timber_log_drop: 65,
  cop_wreck: 60,
  gas_pump: 55,
  stunt: 48,
  domino: 40,
  pole_snap: 35,
  blowout: 30,
  apology_blast: 28,
  big_air: 25,
  combo: 22,
};

export function packBlownWheelMask(dmg: Pick<TruckDamageSnapshot, 'wheels'>): number {
  let mask = 0;
  for (let i = 0; i < ALL_WHEEL_IDS.length; i++) {
    if (!dmg.wheels[ALL_WHEEL_IDS[i]]) mask |= 1 << i;
  }
  return mask;
}

function cloneKeyframe(kf: HighlightKeyframe): HighlightKeyframe {
  return {
    timeSec: kf.timeSec,
    eventScore: kf.eventScore,
    eventLabel: kf.eventLabel,
    combo: kf.combo,
    dollarsOwed: kf.dollarsOwed,
    impactFlash: kf.impactFlash ?? 0,
    truck: {
      ...kf.truck,
      pos: [kf.truck.pos[0], kf.truck.pos[1], kf.truck.pos[2]],
      forward: [kf.truck.forward[0], kf.truck.forward[1], kf.truck.forward[2]],
    },
    police: kf.police.map((p) => ({
      ...p,
      pos: [p.pos[0], p.pos[1], p.pos[2]],
      forward: [p.forward[0], p.forward[1], p.forward[2]],
    })),
    chopper: {
      ...kf.chopper,
      pos: [kf.chopper.pos[0], kf.chopper.pos[1], kf.chopper.pos[2]],
      quat: [kf.chopper.quat[0], kf.chopper.quat[1], kf.chopper.quat[2], kf.chopper.quat[3]],
    },
    trailer: kf.trailer
      ? {
          visible: kf.trailer.visible,
          pos: [kf.trailer.pos[0], kf.trailer.pos[1], kf.trailer.pos[2]],
          forward: [kf.trailer.forward[0], kf.trailer.forward[1], kf.trailer.forward[2]],
          wheelSpin: kf.trailer.wheelSpin,
          wreckRoll: kf.trailer.wreckRoll,
          wreckPitch: kf.trailer.wreckPitch,
          wreckScale: kf.trailer.wreckScale,
          loadVisible: kf.trailer.loadVisible,
          wreckProgress01: kf.trailer.wreckProgress01,
          wreckSideSign: kf.trailer.wreckSideSign,
        }
      : undefined,
  };
}

function pickBestLabel(frames: readonly HighlightKeyframe[]): string {
  let bestScore = 0;
  let bestLabel: string | null = null;
  for (const kf of frames) {
    if (kf.eventLabel && kf.eventScore >= bestScore) {
      bestScore = kf.eventScore;
      bestLabel = kf.eventLabel;
    }
  }
  return bestLabel ?? 'HIGHWAY MAYHEM';
}

function findPeakIndex(frames: readonly HighlightKeyframe[]): number {
  if (frames.length === 0) return 0;
  let bestIdx = 0;
  let bestScore = frames[0].eventScore;
  let bestHasLabel = Boolean(frames[0].eventLabel);
  for (let i = 1; i < frames.length; i++) {
    const kf = frames[i];
    const hasLabel = Boolean(kf.eventLabel);
    if (kf.eventScore > bestScore || (kf.eventScore === bestScore && hasLabel && !bestHasLabel)) {
      bestIdx = i;
      bestScore = kf.eventScore;
      bestHasLabel = hasLabel;
    }
  }
  return bestIdx;
}

/**
 * Pure, zero-GPU-readback rolling excitement recorder.
 * Captures 12 Hz lightweight pose keyframes across the run and keeps the single
 * highest-excitement ~2.3s window (with ~1.5s lead-in and ~0.83s aftermath).
 */
export class HighlightRecorder {
  private readonly rolling: HighlightKeyframe[] = [];
  private bestFrames: HighlightKeyframe[] = [];
  private bestScore = -1;
  private bestLabel = 'HIGHWAY MAYHEM';
  private sampleAccum = 0;
  private pendingEventScore = 0;
  private pendingEventWeight = 0;
  private pendingEventLabel: string | null = null;
  private pendingImpactFlash = 0;
  private postPeakCountdown = -1;

  reset(): void {
    this.rolling.length = 0;
    this.bestFrames.length = 0;
    this.bestScore = -1;
    this.bestLabel = 'HIGHWAY MAYHEM';
    this.sampleAccum = 0;
    this.pendingEventScore = 0;
    this.pendingEventWeight = 0;
    this.pendingEventLabel = null;
    this.pendingImpactFlash = 0;
    this.postPeakCountdown = -1;
  }

  recordEvent(kind: HighlightEventKind, label?: string, customWeight?: number): void {
    const w = customWeight ?? EVENT_WEIGHTS[kind];
    this.pendingEventScore += w;
    if (label && w >= this.pendingEventWeight) {
      this.pendingEventWeight = w;
      this.pendingEventLabel = label;
    }
    if (w >= 45) {
      const nextCountdown = kind === 'trailer_shatter' ? 13 : HIGHLIGHT_POST_PEAK_FRAMES;
      this.postPeakCountdown = Math.max(this.postPeakCountdown, nextCountdown);
    }
  }

  sample(
    dt: number,
    input: {
      timeSec: number;
      combo: number;
      dollarsOwed: number;
      nearbyPoliceCount: number;
      impactFlash?: number;
      trailerWhip01?: number;
      truck: HighlightTruckPose;
      police: PoliceReplayPose[];
      chopper: ChopperReplayPose;
      trailer?: TrailerReplayPose;
    },
  ): boolean {
    return this.sampleLazy(dt, input.impactFlash, () => input);
  }

  /**
   * Zero-allocation sub-interval sampler: tracks peak `impactFlash` every fixed step,
   * and invokes `capture` ONLY when a 12 Hz sample tick is due (~85% fewer pose allocations).
   */
  sampleLazy(
    dt: number,
    impactFlash: number | undefined,
    capture: () => {
      timeSec: number;
      combo: number;
      dollarsOwed: number;
      nearbyPoliceCount: number;
      impactFlash?: number;
      trailerWhip01?: number;
      truck: HighlightTruckPose;
      police: PoliceReplayPose[];
      chopper: ChopperReplayPose;
      trailer?: TrailerReplayPose;
    },
  ): boolean {
    const clampedFlash =
      typeof impactFlash === 'number' && Number.isFinite(impactFlash)
        ? Math.max(0, Math.min(1, impactFlash))
        : 0;
    if (clampedFlash > this.pendingImpactFlash) {
      this.pendingImpactFlash = clampedFlash;
    }

    this.sampleAccum += Math.max(0, dt);
    if (this.sampleAccum < HIGHLIGHT_SAMPLE_INTERVAL_SEC) {
      return false;
    }
    this.sampleAccum -= HIGHLIGHT_SAMPLE_INTERVAL_SEC;
    if (this.sampleAccum > HIGHLIGHT_SAMPLE_INTERVAL_SEC) {
      this.sampleAccum = 0;
    }

    const input = capture();
    if (typeof input.impactFlash === 'number' && Number.isFinite(input.impactFlash)) {
      const capFlash = Math.max(0, Math.min(1, input.impactFlash));
      if (capFlash > this.pendingImpactFlash) {
        this.pendingImpactFlash = capFlash;
      }
    }

    const airBonus = input.truck.altitude > 1.8 ? 4 : 0;
    const whipClamped =
      typeof input.trailerWhip01 === 'number' && Number.isFinite(input.trailerWhip01)
        ? Math.max(0, Math.min(1, input.trailerWhip01))
        : 0;
    const trailerBonus = input.trailer?.visible ? Math.round(whipClamped * 10) : 0;
    const continuousBonus =
      input.truck.jawOpen * 16 +
      Math.min(25, input.combo * 2.2) +
      airBonus +
      trailerBonus +
      Math.min(18, input.nearbyPoliceCount * 5);

    const frameScore = this.pendingEventScore + continuousBonus;
    const eventLabel = this.pendingEventLabel;
    const frameImpactFlash = this.pendingImpactFlash;
    this.pendingEventScore = 0;
    this.pendingEventWeight = 0;
    this.pendingEventLabel = null;
    this.pendingImpactFlash = 0;

    const kf: HighlightKeyframe = {
      timeSec: input.timeSec,
      eventScore: frameScore,
      eventLabel,
      combo: input.combo,
      dollarsOwed: input.dollarsOwed,
      impactFlash: frameImpactFlash,
      truck: {
        ...input.truck,
        pos: [input.truck.pos[0], input.truck.pos[1], input.truck.pos[2]],
        forward: [input.truck.forward[0], input.truck.forward[1], input.truck.forward[2]],
      },
      police: input.police.map((p) => ({
        ...p,
        pos: [p.pos[0], p.pos[1], p.pos[2]],
        forward: [p.forward[0], p.forward[1], p.forward[2]],
      })),
      chopper: {
        ...input.chopper,
        pos: [input.chopper.pos[0], input.chopper.pos[1], input.chopper.pos[2]],
        quat: [input.chopper.quat[0], input.chopper.quat[1], input.chopper.quat[2], input.chopper.quat[3]],
      },
      trailer: input.trailer
        ? {
            visible: input.trailer.visible,
            pos: [input.trailer.pos[0], input.trailer.pos[1], input.trailer.pos[2]],
            forward: [input.trailer.forward[0], input.trailer.forward[1], input.trailer.forward[2]],
            wheelSpin: input.trailer.wheelSpin,
            wreckRoll: input.trailer.wreckRoll,
            wreckPitch: input.trailer.wreckPitch,
            wreckScale: input.trailer.wreckScale,
            loadVisible: input.trailer.loadVisible,
            wreckProgress01: input.trailer.wreckProgress01,
            wreckSideSign: input.trailer.wreckSideSign,
          }
        : undefined,
    };

    this.rolling.push(kf);
    if (this.rolling.length > HIGHLIGHT_WINDOW_FRAMES) {
      this.rolling.shift();
    }

    if (this.postPeakCountdown > 0) {
      this.postPeakCountdown--;
    }

    const readyToLock =
      this.rolling.length >= 12 &&
      (this.postPeakCountdown === 0 || this.postPeakCountdown === -1);

    if (readyToLock || (this.rolling.length >= HIGHLIGHT_MIN_CLIP_FRAMES && this.bestFrames.length === 0)) {
      const windowScore = this.computeWindowScore(this.rolling);
      if (windowScore > this.bestScore) {
        this.bestScore = windowScore;
        this.bestFrames = this.rolling.map(cloneKeyframe);
        this.bestLabel = pickBestLabel(this.bestFrames);
      }
      if (this.postPeakCountdown === 0) {
        this.postPeakCountdown = -1;
      }
    }

    return true;
  }

  private computeWindowScore(frames: readonly HighlightKeyframe[]): number {
    let total = 0;
    for (const kf of frames) total += kf.eventScore;
    return total;
  }

  getBestClip(): HighlightClip {
    // Check if trailing rolling buffer beats saved peak (e.g. peak happened right before BUSTED!)
    if (this.rolling.length > 0) {
      const rollingScore = this.computeWindowScore(this.rolling);
      if (this.bestFrames.length < HIGHLIGHT_MIN_CLIP_FRAMES || rollingScore > this.bestScore) {
        const frames = this.rolling.map(cloneKeyframe);
        return {
          frames,
          score: Math.round(rollingScore),
          label: pickBestLabel(this.rolling),
          peakIdx: findPeakIndex(frames),
        };
      }
    }
    const frames = this.bestFrames.map(cloneKeyframe);
    return {
      frames,
      score: Math.max(0, Math.round(this.bestScore)),
      label: this.bestLabel,
      peakIdx: findPeakIndex(frames),
    };
  }

  getSummary(): { frameCount: number; bestScore: number; bestLabel: string } {
    const clip = this.getBestClip();
    return {
      frameCount: clip.frames.length,
      bestScore: clip.score,
      bestLabel: clip.label,
    };
  }
}
