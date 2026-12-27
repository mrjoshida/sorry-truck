export type CanopyPhase = 'intact' | 'sagging' | 'collapsing' | 'collapsed';

export interface CanopyFireballOffset {
  x: number;
  y: number;
  z: number;
}

export type CanopyEvent =
  | {
      type: 'sag';
      headline: 'OPE! & GO CANOPY GROANING!';
    }
  | {
      type: 'collapse';
      dollars: 50_000;
      label: 'GAS STATION LEVELED!';
      headline: 'OPE! & GO CANOPY COMPLETELY FLATTENED!';
    };

export interface CanopyStateSnapshot {
  explodedCount: number;
  phase: CanopyPhase;
  collapseProgress01: number;
  tiltRad: number;
  dropOffsetM: number;
  slowMoScale: number;
  leveledTriggered: boolean;
}

export interface CanopyFrameState extends CanopyStateSnapshot {
  fireballOffsets: CanopyFireballOffset[];
}

export const DEFAULT_TOTAL_PUMPS = 4;
export const CANOPY_COLLAPSE_DOLLARS = 50_000;
export const CANOPY_SLOW_MO_SCALE = 0.35;
export const CANOPY_SLOW_MO_DURATION_S = 0.45;
export const CANOPY_COLLAPSE_DURATION_S = 1.35;
export const CANOPY_DROP_HEIGHT_M = 4.6;

const SLOW_MO_HOLD_RATIO = 0.25;
const FALL_END_RATIO = 0.62;
const SAG_TILT_BASE_RAD = 0.085;
const SAG_TILT_STEP_RAD = 0.035;
const SAG_DROP_BASE_M = -0.32;
const SAG_DROP_STEP_M = -0.2;
const COLLAPSE_PEAK_TILT_RAD = 0.28;
const COLLAPSE_FINAL_TILT_RAD = 0.24;
const BOUNCE_PEAK_M = 0.38;

interface FireballCue {
  triggerTimeS: number;
  offset: CanopyFireballOffset;
}

const FIREBALL_CUES: readonly FireballCue[] = [
  { triggerTimeS: 0.0, offset: { x: -0.75, y: 0.25, z: 0.2 } },
  { triggerTimeS: 0.16, offset: { x: 0.72, y: 0.3, z: -0.25 } },
  { triggerTimeS: 0.32, offset: { x: -0.22, y: 0.48, z: 0.45 } },
  { triggerTimeS: 0.52, offset: { x: 0.32, y: 0.22, z: 0.35 } },
  { triggerTimeS: 0.78, offset: { x: 0.0, y: 0.08, z: -0.1 } },
  { triggerTimeS: 1.02, offset: { x: -0.52, y: 0.15, z: -0.4 } },
];

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Pure state machine and kinematics controller for the OPE! & GO gas canopy.
 * Tracks individual pump explosions, drives a groan/sag phase at half damage,
 * and triggers a dramatic slow-mo gravity collapse with cascading fireball cues
 * once all pumps are destroyed.
 *
 * Sign convention: dropOffsetM is a signed vertical Y offset in meters
 * (0 when intact, negative as the canopy drops toward the ground).
 */
export class CanopyCollapse {
  private readonly totalPumps: number;
  private readonly sagThreshold: number;
  private readonly explodedPumps = new Set<number>();

  private phase: CanopyPhase = 'intact';
  private collapseProgress01 = 0;
  private tiltRad = 0;
  private dropOffsetM = 0;
  private slowMoScale = 1.0;
  private leveledTriggered = false;

  private sagTargetTiltRad = 0;
  private sagTargetDropM = 0;
  private sagPulseTimerS = 0;
  private sagStartTiltRad = 0;
  private sagStartDropM = 0;
  private tiltSign: 1 | -1 = 1;

  private collapseElapsedS = 0;
  private slowMoElapsedS = 0;
  private nextFireballIdx = 0;

  constructor(totalPumps: number = DEFAULT_TOTAL_PUMPS) {
    const normalized = Number.isFinite(totalPumps) ? Math.floor(totalPumps) : DEFAULT_TOTAL_PUMPS;
    this.totalPumps = Math.max(1, normalized);
    this.sagThreshold = Math.max(1, Math.floor(this.totalPumps / 2));
  }

  reset(): void {
    this.explodedPumps.clear();
    this.phase = 'intact';
    this.collapseProgress01 = 0;
    this.tiltRad = 0;
    this.dropOffsetM = 0;
    this.slowMoScale = 1.0;
    this.leveledTriggered = false;

    this.sagTargetTiltRad = 0;
    this.sagTargetDropM = 0;
    this.sagPulseTimerS = 0;
    this.sagStartTiltRad = 0;
    this.sagStartDropM = 0;
    this.tiltSign = 1;

    this.collapseElapsedS = 0;
    this.slowMoElapsedS = 0;
    this.nextFireballIdx = 0;
  }

  notifyPumpExploded(pumpIndex: number): CanopyEvent | null {
    if (!Number.isInteger(pumpIndex) || pumpIndex < 0 || pumpIndex >= this.totalPumps) {
      return null;
    }
    if (this.explodedPumps.has(pumpIndex)) {
      return null;
    }

    this.explodedPumps.add(pumpIndex);
    const count = this.explodedPumps.size;
    this.tiltSign = pumpIndex < this.totalPumps / 2 ? -1 : 1;

    if (count >= this.totalPumps && !this.leveledTriggered) {
      this.sagStartTiltRad = this.tiltRad;
      this.sagStartDropM = this.dropOffsetM;
      this.phase = 'collapsing';
      this.leveledTriggered = true;
      this.collapseElapsedS = 0;
      this.collapseProgress01 = 0;
      this.slowMoElapsedS = 0;
      this.slowMoScale = CANOPY_SLOW_MO_SCALE;
      this.nextFireballIdx = 0;

      return {
        type: 'collapse',
        dollars: CANOPY_COLLAPSE_DOLLARS,
        label: 'GAS STATION LEVELED!',
        headline: 'OPE! & GO CANOPY COMPLETELY FLATTENED!',
      };
    }

    if (count >= this.sagThreshold && !this.leveledTriggered) {
      const enteringSag = this.phase === 'intact';
      const extraPumps = Math.max(0, count - this.sagThreshold);
      this.phase = 'sagging';
      this.sagTargetTiltRad = this.tiltSign * (SAG_TILT_BASE_RAD + extraPumps * SAG_TILT_STEP_RAD);
      this.sagTargetDropM = SAG_DROP_BASE_M + extraPumps * SAG_DROP_STEP_M;
      this.sagPulseTimerS = 0.65;

      if (enteringSag) {
        return {
          type: 'sag',
          headline: 'OPE! & GO CANOPY GROANING!',
        };
      }
    }

    return null;
  }

  update(dt: number): CanopyFrameState {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const fireballOffsets: CanopyFireballOffset[] = [];

    if (this.phase === 'sagging') {
      const lerpAlpha = 1 - Math.exp(-8 * safeDt);
      this.sagPulseTimerS = Math.max(0, this.sagPulseTimerS - safeDt);
      const groanWave =
        this.sagPulseTimerS > 0
          ? Math.sin(this.sagPulseTimerS * 26) * (this.sagPulseTimerS / 0.65) * 0.022
          : 0;
      const baseTilt = this.tiltRad + (this.sagTargetTiltRad - this.tiltRad) * lerpAlpha;
      this.tiltRad = baseTilt + groanWave * (safeDt > 0 ? 1 : 0);
      this.dropOffsetM = this.dropOffsetM + (this.sagTargetDropM - this.dropOffsetM) * lerpAlpha;
      this.slowMoScale = 1.0;
    } else if (this.phase === 'collapsing') {
      this.collapseElapsedS += safeDt;
      this.slowMoElapsedS += safeDt;

      // Dramatic slow-mo dip holds briefly then eases smoothly back to real time.
      const slowU = clamp01(this.slowMoElapsedS / CANOPY_SLOW_MO_DURATION_S);
      if (slowU >= 1) {
        this.slowMoScale = 1.0;
      } else {
        const easeBack = smoothstep(SLOW_MO_HOLD_RATIO, 1, slowU);
        this.slowMoScale = CANOPY_SLOW_MO_SCALE + (1.0 - CANOPY_SLOW_MO_SCALE) * easeBack;
      }

      // Emit timed cascading fireball burst coordinates once per threshold crossing.
      while (
        this.nextFireballIdx < FIREBALL_CUES.length &&
        this.collapseElapsedS >= FIREBALL_CUES[this.nextFireballIdx].triggerTimeS
      ) {
        const cue = FIREBALL_CUES[this.nextFireballIdx];
        fireballOffsets.push({ ...cue.offset });
        this.nextFireballIdx += 1;
      }

      this.collapseProgress01 = clamp01(this.collapseElapsedS / CANOPY_COLLAPSE_DURATION_S);
      const targetFinalTilt = this.tiltSign * COLLAPSE_FINAL_TILT_RAD;
      const targetPeakTilt = this.tiltSign * COLLAPSE_PEAK_TILT_RAD;

      if (this.collapseProgress01 < FALL_END_RATIO) {
        const fallT = this.collapseProgress01 / FALL_END_RATIO;
        const gravityEase = fallT * fallT;
        this.dropOffsetM =
          this.sagStartDropM + (-CANOPY_DROP_HEIGHT_M - this.sagStartDropM) * gravityEase;
        this.tiltRad = this.sagStartTiltRad + (targetPeakTilt - this.sagStartTiltRad) * gravityEase;
      } else if (this.collapseProgress01 < 1) {
        const settleT = (this.collapseProgress01 - FALL_END_RATIO) / (1 - FALL_END_RATIO);
        const damping = 1 - settleT;
        const bounce = Math.abs(Math.sin(settleT * Math.PI * 1.5)) * damping * damping;
        this.dropOffsetM = -CANOPY_DROP_HEIGHT_M + bounce * BOUNCE_PEAK_M;
        this.tiltRad =
          targetFinalTilt +
          (targetPeakTilt - targetFinalTilt) * Math.cos(settleT * Math.PI * 1.5) * damping;
      } else {
        this.phase = 'collapsed';
        this.collapseProgress01 = 1;
        this.dropOffsetM = -CANOPY_DROP_HEIGHT_M;
        this.tiltRad = targetFinalTilt;
        this.slowMoScale = 1.0;
      }
    } else if (this.phase === 'collapsed') {
      if (this.slowMoScale < 1.0) {
        this.slowMoElapsedS += safeDt;
        const slowU = clamp01(this.slowMoElapsedS / CANOPY_SLOW_MO_DURATION_S);
        const easeBack = smoothstep(SLOW_MO_HOLD_RATIO, 1, slowU);
        this.slowMoScale =
          slowU >= 1 ? 1.0 : CANOPY_SLOW_MO_SCALE + (1.0 - CANOPY_SLOW_MO_SCALE) * easeBack;
      }
    }

    return {
      ...this.getState(),
      fireballOffsets,
    };
  }

  getState(): CanopyStateSnapshot {
    return {
      explodedCount: this.explodedPumps.size,
      phase: this.phase,
      collapseProgress01: this.collapseProgress01,
      tiltRad: this.tiltRad === 0 ? 0 : this.tiltRad,
      dropOffsetM: this.dropOffsetM === 0 ? 0 : this.dropOffsetM,
      slowMoScale: this.slowMoScale,
      leveledTriggered: this.leveledTriggered,
    };
  }
}
