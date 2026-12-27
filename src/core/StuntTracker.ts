export interface StuntInput {
  airborne: boolean;
  steer: number;
  drift: boolean;
  airTime: number;
}

export type StuntTrickId = 'spin360' | 'spin720';

export interface StuntTrick {
  id: StuntTrickId;
  label: '360 APOLOGY SPIN!' | '720 DOUBLE SORRY!!';
  dollars: 8_000 | 18_000;
  degrees: number;
}

export interface StuntUpdateResult {
  visualSpinYawRad: number;
  landingTrick: StuntTrick | null;
  spinRateRad: number;
}

export const SPIN_360_THRESHOLD_DEG = 290;
export const SPIN_720_THRESHOLD_DEG = 620;
export const SPIN_360_DOLLARS = 8_000;
export const SPIN_720_DOLLARS = 18_000;
export const SPIN_MAX_RATE_RAD = 7.8;

const SPIN_ACCEL_RAD_S2 = 30.0;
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
 * Tracks airborne yaw spin tricks when holding drift + steer off stunt ramps.
 * Awards 360/720 tricks on touchdown and eases the visual yaw smoothly back to 0.
 */
export class StuntTracker {
  private wasAirborne = false;
  private airSpinYawRad = 0;
  private visualSpinYawRad = 0;
  private spinRateRad = 0;

  reset(): void {
    this.wasAirborne = false;
    this.airSpinYawRad = 0;
    this.visualSpinYawRad = 0;
    this.spinRateRad = 0;
  }

  update(dt: number, input: StuntInput): StuntUpdateResult {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const rawSteer = Number.isFinite(input.steer) ? input.steer : 0;
    const steer = Math.max(-1, Math.min(1, rawSteer));
    let landingTrick: StuntTrick | null = null;

    if (input.airborne) {
      if (!this.wasAirborne) {
        this.airSpinYawRad = 0;
      }

      if (input.drift && Math.abs(steer) > STEER_DEADZONE) {
        const targetRate = -steer * SPIN_MAX_RATE_RAD;
        const maxDelta = SPIN_ACCEL_RAD_S2 * safeDt;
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
    } else {
      if (this.wasAirborne) {
        const absDegrees = Math.abs(this.airSpinYawRad) * RAD_TO_DEG;
        if (absDegrees >= SPIN_720_THRESHOLD_DEG) {
          landingTrick = {
            id: 'spin720',
            label: '720 DOUBLE SORRY!!',
            dollars: SPIN_720_DOLLARS,
            degrees: Math.round(absDegrees),
          };
        } else if (absDegrees >= SPIN_360_THRESHOLD_DEG) {
          landingTrick = {
            id: 'spin360',
            label: '360 APOLOGY SPIN!',
            dollars: SPIN_360_DOLLARS,
            degrees: Math.round(absDegrees),
          };
        }

        this.airSpinYawRad = 0;
        this.spinRateRad = 0;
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
      spinRateRad: normalizeZero(this.spinRateRad),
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
