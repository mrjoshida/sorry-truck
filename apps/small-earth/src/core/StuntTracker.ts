import type { StuntTrickId } from '@sorry-truck/shared/types/sharedTypes';

export type { StuntTrickId };

export interface StuntInput {
  airborne: boolean;
  steer: number;
  drift: boolean;
  airTime: number;
}

export interface StuntTrick {
  id: StuntTrickId;
  tier: number;
  nominalDegrees: number;
  label: string;
  dollars: number;
  comboBoost: number;
  degrees: number;
}

export interface StuntMilestone {
  id: StuntTrickId;
  tier: number;
  nominalDegrees: number;
  degrees: number;
}

export interface StuntUpdateResult {
  visualSpinYawRad: number;
  landingTrick: StuntTrick | null;
  milestoneTrick: StuntMilestone | null;
  spinRateRad: number;
  airDegrees: number;
}

export interface StuntTrackerState {
  airborne: boolean;
  airDegrees: number;
  visualSpinYawRad: number;
  spinRateRad: number;
  highestMilestoneTier: number;
}

export const SPIN_180_THRESHOLD_DEG = 150;
export const SPIN_360_THRESHOLD_DEG = 290;
export const SPIN_540_THRESHOLD_DEG = 470;
export const SPIN_720_THRESHOLD_DEG = 620;
export const SPIN_1080_THRESHOLD_DEG = 950;
export const SPIN_EXTRA_STEP_DEG = 360;

export const SPIN_180_DOLLARS = 4_000;
export const SPIN_360_DOLLARS = 10_000;
export const SPIN_540_DOLLARS = 16_000;
export const SPIN_720_DOLLARS = 24_000;
export const SPIN_1080_DOLLARS = 40_000;
export const SPIN_EXTRA_360_DOLLARS = 16_000;
export const SPIN_MAX_EXTRA_SPINS = 10;

export const SPIN_BASE_RATE_RAD = 6.4;
export const SPIN_MAX_RATE_RAD = 11.2;

const SPIN_BASE_ACCEL_RAD_S2 = 28.0;
const SPIN_DRIFT_ACCEL_RAD_S2 = 46.0;
const AIR_DRAG_PER_S = 3.2;
const GROUND_EASE_PER_S = 10.0;
const STEER_DEADZONE = 0.05;
const SETTLE_EPSILON_RAD = 0.001;
const RAD_TO_DEG = 180 / Math.PI;
const TWO_PI = Math.PI * 2;

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function wrapToPi(angleRad: number): number {
  let wrapped = angleRad % TWO_PI;
  if (wrapped > Math.PI) wrapped -= TWO_PI;
  if (wrapped < -Math.PI) wrapped += TWO_PI;
  return normalizeZero(wrapped);
}

/**
 * Allocation-free helper mapping absolute airborne rotation in degrees to its spin tier (0 = none).
 */
export function getSpinTier(absDegrees: number): number {
  if (!Number.isFinite(absDegrees) || absDegrees < SPIN_180_THRESHOLD_DEG) {
    return 0;
  }
  if (absDegrees >= SPIN_1080_THRESHOLD_DEG) {
    const extraSpins = Math.min(
      SPIN_MAX_EXTRA_SPINS,
      Math.floor((absDegrees - SPIN_1080_THRESHOLD_DEG) / SPIN_EXTRA_STEP_DEG),
    );
    return 5 + extraSpins;
  }
  if (absDegrees >= SPIN_720_THRESHOLD_DEG) return 4;
  if (absDegrees >= SPIN_540_THRESHOLD_DEG) return 3;
  if (absDegrees >= SPIN_360_THRESHOLD_DEG) return 2;
  return 1;
}

/**
 * Maps absolute accumulated airborne rotation in degrees to its spin trick tier.
 */
export function evaluateSpinTrick(absDegrees: number): StuntTrick | null {
  if (!Number.isFinite(absDegrees) || absDegrees < SPIN_180_THRESHOLD_DEG) {
    return null;
  }

  const roundedDeg = Math.round(absDegrees);
  if (absDegrees >= SPIN_1080_THRESHOLD_DEG) {
    const extraSpins = Math.min(
      SPIN_MAX_EXTRA_SPINS,
      Math.floor((absDegrees - SPIN_1080_THRESHOLD_DEG) / SPIN_EXTRA_STEP_DEG),
    );
    const nominalDegrees = 1080 + extraSpins * 360;
    return {
      id: 'spin1080',
      tier: 5 + extraSpins,
      nominalDegrees,
      label:
        extraSpins > 0
          ? `${nominalDegrees} MEGA APOLOGY SPIN!!`
          : '1080 TRIPLE APOLOGY!!',
      dollars: SPIN_1080_DOLLARS + extraSpins * SPIN_EXTRA_360_DOLLARS,
      comboBoost: extraSpins > 0 ? 4 : 3,
      degrees: roundedDeg,
    };
  }
  if (absDegrees >= SPIN_720_THRESHOLD_DEG) {
    return {
      id: 'spin720',
      tier: 4,
      nominalDegrees: 720,
      label: '720 DOUBLE SORRY!!',
      dollars: SPIN_720_DOLLARS,
      comboBoost: 2,
      degrees: roundedDeg,
    };
  }
  if (absDegrees >= SPIN_540_THRESHOLD_DEG) {
    return {
      id: 'spin540',
      tier: 3,
      nominalDegrees: 540,
      label: '540 EXCUSE ME SPIN!',
      dollars: SPIN_540_DOLLARS,
      comboBoost: 2,
      degrees: roundedDeg,
    };
  }
  if (absDegrees >= SPIN_360_THRESHOLD_DEG) {
    return {
      id: 'spin360',
      tier: 2,
      nominalDegrees: 360,
      label: '360 APOLOGY SPIN!',
      dollars: SPIN_360_DOLLARS,
      comboBoost: 1,
      degrees: roundedDeg,
    };
  }
  return {
    id: 'spin180',
    tier: 1,
    nominalDegrees: 180,
    label: '180 POLITE TWIST!',
    dollars: SPIN_180_DOLLARS,
    comboBoost: 1,
    degrees: roundedDeg,
  };
}

/**
 * Tracks airborne yaw spin tricks when steering off stunt ramps (drift boosts spin rate).
 * Emits ascending midair milestones, awards 180/360/540/720/1080+ tricks on touchdown,
 * and eases the visual yaw smoothly back to 0.
 */
export class StuntTracker {
  private wasAirborne = false;
  private airSpinYawRad = 0;
  private visualSpinYawRad = 0;
  private spinRateRad = 0;
  private highestMilestoneTier = 0;

  reset(): void {
    this.wasAirborne = false;
    this.airSpinYawRad = 0;
    this.visualSpinYawRad = 0;
    this.spinRateRad = 0;
    this.highestMilestoneTier = 0;
  }

  getState(): StuntTrackerState {
    return {
      airborne: this.wasAirborne,
      airDegrees: this.wasAirborne ? normalizeZero(Math.abs(this.airSpinYawRad) * RAD_TO_DEG) : 0,
      visualSpinYawRad: normalizeZero(this.visualSpinYawRad),
      spinRateRad: normalizeZero(this.spinRateRad),
      highestMilestoneTier: this.highestMilestoneTier,
    };
  }

  update(dt: number, input: StuntInput): StuntUpdateResult {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const rawSteer = Number.isFinite(input.steer) ? input.steer : 0;
    const steer = Math.max(-1, Math.min(1, rawSteer));
    let landingTrick: StuntTrick | null = null;
    let milestoneTrick: StuntMilestone | null = null;
    let airDegrees = 0;

    if (input.airborne) {
      if (!this.wasAirborne) {
        this.airSpinYawRad = 0;
        this.highestMilestoneTier = 0;
      }

      if (Math.abs(steer) > STEER_DEADZONE) {
        const maxRate = input.drift ? SPIN_MAX_RATE_RAD : SPIN_BASE_RATE_RAD;
        const accel = input.drift ? SPIN_DRIFT_ACCEL_RAD_S2 : SPIN_BASE_ACCEL_RAD_S2;
        const targetRate = -steer * maxRate;
        const maxDelta = accel * safeDt;
        const diff = targetRate - this.spinRateRad;
        if (Math.abs(diff) <= maxDelta) {
          this.spinRateRad = targetRate;
        } else {
          this.spinRateRad += Math.sign(diff) * maxDelta;
        }
      } else {
        this.spinRateRad *= Math.exp(-AIR_DRAG_PER_S * safeDt);
        if (Math.abs(this.spinRateRad) < SETTLE_EPSILON_RAD) {
          this.spinRateRad = 0;
        }
      }

      const deltaYaw = this.spinRateRad * safeDt;
      this.airSpinYawRad += deltaYaw;
      this.visualSpinYawRad += deltaYaw;
      this.wasAirborne = true;

      const absDegrees = Math.abs(this.airSpinYawRad) * RAD_TO_DEG;
      airDegrees = normalizeZero(absDegrees);
      const liveTier = getSpinTier(absDegrees);
      if (liveTier > this.highestMilestoneTier) {
        const liveTrick = evaluateSpinTrick(absDegrees);
        if (liveTrick) {
          this.highestMilestoneTier = liveTrick.tier;
          milestoneTrick = {
            id: liveTrick.id,
            tier: liveTrick.tier,
            nominalDegrees: liveTrick.nominalDegrees,
            degrees: liveTrick.degrees,
          };
        }
      }
    } else {
      if (this.wasAirborne) {
        const absDegrees = Math.abs(this.airSpinYawRad) * RAD_TO_DEG;
        landingTrick = evaluateSpinTrick(absDegrees);

        this.airSpinYawRad = 0;
        this.spinRateRad = 0;
        this.highestMilestoneTier = 0;
        // Wrap to the nearest equivalent angle so landing eases via the shortest arc.
        this.visualSpinYawRad = wrapToPi(this.visualSpinYawRad);
        this.wasAirborne = false;
      } else {
        this.spinRateRad = 0;
        if (this.visualSpinYawRad !== 0) {
          this.visualSpinYawRad *= Math.exp(-GROUND_EASE_PER_S * safeDt);
          if (Math.abs(this.visualSpinYawRad) < SETTLE_EPSILON_RAD) {
            this.visualSpinYawRad = 0;
          }
        }
      }
    }

    return {
      visualSpinYawRad: normalizeZero(this.visualSpinYawRad),
      landingTrick,
      milestoneTrick,
      spinRateRad: normalizeZero(this.spinRateRad),
      airDegrees,
    };
  }
}

/**
 * Safely triggers device vibration when supported and permitted by user motion preferences.
 */
export function triggerHaptic(pattern: number | number[], enabled = true): boolean {
  if (!enabled) return false;
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
    return false;
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return false;
  }
  try {
    return Boolean(navigator.vibrate(pattern));
  } catch {
    return false;
  }
}
