export type WaterTowerPhase = 'intact' | 'buckling' | 'toppling' | 'fallen';

export type WaterTowerEvent =
  | {
      type: 'buckle';
      dollars: 10_000;
      label: 'WATER TOWER BUCKLING!';
      headline: 'WATER TOWER LEGS BENT! DOWNTOWN NERVOUS!';
    }
  | {
      type: 'topple';
      dollars: 45_000;
      label: 'WATER TOWER TOPPLED!';
      headline: 'WATER TOWER DOWN! DOWNTOWN FLASH FLOOD!';
    };

export interface WaterTowerStateSnapshot {
  phase: WaterTowerPhase;
  hits: number;
  toppleProgress01: number;
  tiltRad: number;
  slowMoScale: number;
  floodActive: boolean;
  floodProgress01: number;
  floodRadiusM: number;
}

export interface WaterTowerFrameState extends WaterTowerStateSnapshot {
  floodBurstNow: boolean;
}

export const WATER_TOWER_HITS_REQUIRED = 2;
export const WATER_TOWER_HEAVY_ONE_SHOT_SPEED = 26;
export const WATER_TOWER_TOPPLE_DURATION_S = 1.35;
export const WATER_TOWER_FINAL_TILT_RAD = 1.42;
export const WATER_TOWER_TOPPLE_DOLLARS = 45_000;
export const WATER_TOWER_BUCKLE_DOLLARS = 10_000;
export const WATER_TOWER_FLOOD_WRECK_RADIUS_M = 20;
export const WATER_TOWER_FLOOD_PUSH_RADIUS_M = 34;
export const WATER_TOWER_FLOOD_DURATION_S = 2.6;

const SLOW_MO_SCALE = 0.4;
const SLOW_MO_DURATION_S = 0.38;
const SLOW_MO_HOLD_RATIO = 0.28;
const BUCKLE_TARGET_TILT_RAD = 0.16;
const IMPACT_RATIO = 0.62;
const PEAK_TILT_RAD = 1.48;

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
 * Pure headless-safe state machine for the Downtown Small Earth Water Tower.
 * 2 normal hits (or 1 heavy / invincible ram) topples the steel legs, bursts a
 * flash-flood shockwave across downtown on ground impact, and leaves a fallen
 * hydro-boost ramp behind.
 */
export class WaterTowerCollapse {
  private phase: WaterTowerPhase = 'intact';
  private hits = 0;
  private toppleProgress01 = 0;
  private tiltRad = 0;
  private slowMoScale = 1.0;

  private bucklePulseTimerS = 0;
  private toppleElapsedS = 0;
  private toppleStartTiltRad = 0;
  private slowMoElapsedS = 0;

  private floodTriggered = false;
  private floodElapsedS = 0;
  private floodActive = false;
  private floodProgress01 = 0;
  private floodRadiusM = 0;

  reset(): void {
    this.phase = 'intact';
    this.hits = 0;
    this.toppleProgress01 = 0;
    this.tiltRad = 0;
    this.slowMoScale = 1.0;

    this.bucklePulseTimerS = 0;
    this.toppleElapsedS = 0;
    this.toppleStartTiltRad = 0;
    this.slowMoElapsedS = 0;

    this.floodTriggered = false;
    this.floodElapsedS = 0;
    this.floodActive = false;
    this.floodProgress01 = 0;
    this.floodRadiusM = 0;
  }

  registerHit(impactSpeed: number, forceOneShot = false): WaterTowerEvent | null {
    if (this.phase === 'toppling' || this.phase === 'fallen') return null;

    this.hits += 1;
    const isOneShot = forceOneShot || impactSpeed >= WATER_TOWER_HEAVY_ONE_SHOT_SPEED;

    if (isOneShot || this.hits >= WATER_TOWER_HITS_REQUIRED) {
      this.toppleStartTiltRad = this.tiltRad;
      this.phase = 'toppling';
      this.toppleElapsedS = 0;
      this.toppleProgress01 = 0;
      this.slowMoElapsedS = 0;
      this.slowMoScale = SLOW_MO_SCALE;
      return {
        type: 'topple',
        dollars: WATER_TOWER_TOPPLE_DOLLARS,
        label: 'WATER TOWER TOPPLED!',
        headline: 'WATER TOWER DOWN! DOWNTOWN FLASH FLOOD!',
      };
    }

    this.phase = 'buckling';
    this.bucklePulseTimerS = 0.7;
    return {
      type: 'buckle',
      dollars: WATER_TOWER_BUCKLE_DOLLARS,
      label: 'WATER TOWER BUCKLING!',
      headline: 'WATER TOWER LEGS BENT! DOWNTOWN NERVOUS!',
    };
  }

  update(dt: number): WaterTowerFrameState {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    let floodBurstNow = false;

    if (this.phase === 'buckling') {
      const alpha = 1 - Math.exp(-8 * safeDt);
      this.bucklePulseTimerS = Math.max(0, this.bucklePulseTimerS - safeDt);
      const groan =
        this.bucklePulseTimerS > 0
          ? Math.sin(this.bucklePulseTimerS * 24) * (this.bucklePulseTimerS / 0.7) * 0.032
          : 0;
      this.tiltRad =
        this.tiltRad + (BUCKLE_TARGET_TILT_RAD - this.tiltRad) * alpha + groan * (safeDt > 0 ? 1 : 0);
      this.slowMoScale = 1.0;
    } else if (this.phase === 'toppling') {
      this.toppleElapsedS += safeDt;
      this.slowMoElapsedS += safeDt;

      const slowU = clamp01(this.slowMoElapsedS / SLOW_MO_DURATION_S);
      if (slowU >= 1) {
        this.slowMoScale = 1.0;
      } else {
        const easeBack = smoothstep(SLOW_MO_HOLD_RATIO, 1, slowU);
        this.slowMoScale = SLOW_MO_SCALE + (1.0 - SLOW_MO_SCALE) * easeBack;
      }

      this.toppleProgress01 = clamp01(this.toppleElapsedS / WATER_TOWER_TOPPLE_DURATION_S);

      if (this.toppleProgress01 < IMPACT_RATIO) {
        const fallT = this.toppleProgress01 / IMPACT_RATIO;
        const gravityEase = fallT * fallT;
        this.tiltRad = this.toppleStartTiltRad + (PEAK_TILT_RAD - this.toppleStartTiltRad) * gravityEase;
      } else {
        if (!this.floodTriggered) {
          this.floodTriggered = true;
          this.floodActive = true;
          this.floodElapsedS = 0;
          this.floodProgress01 = 0;
          this.floodRadiusM = 4;
          floodBurstNow = true;
        }
        if (this.toppleProgress01 < 1) {
          const settleT = (this.toppleProgress01 - IMPACT_RATIO) / (1 - IMPACT_RATIO);
          const damping = 1 - settleT;
          this.tiltRad =
            WATER_TOWER_FINAL_TILT_RAD +
            (PEAK_TILT_RAD - WATER_TOWER_FINAL_TILT_RAD) * Math.cos(settleT * Math.PI * 1.5) * damping;
        } else {
          this.phase = 'fallen';
          this.toppleProgress01 = 1;
          this.tiltRad = WATER_TOWER_FINAL_TILT_RAD;
          this.slowMoScale = 1.0;
        }
      }
    } else if (this.phase === 'fallen' && this.slowMoScale < 1.0) {
      this.slowMoElapsedS += safeDt;
      const slowU = clamp01(this.slowMoElapsedS / SLOW_MO_DURATION_S);
      const easeBack = smoothstep(SLOW_MO_HOLD_RATIO, 1, slowU);
      this.slowMoScale = slowU >= 1 ? 1.0 : SLOW_MO_SCALE + (1.0 - SLOW_MO_SCALE) * easeBack;
    }

    if (this.floodActive) {
      this.floodElapsedS += safeDt;
      this.floodProgress01 = clamp01(this.floodElapsedS / WATER_TOWER_FLOOD_DURATION_S);
      const expandEase = 1 - (1 - this.floodProgress01) * (1 - this.floodProgress01);
      this.floodRadiusM = 4 + (WATER_TOWER_FLOOD_PUSH_RADIUS_M - 4) * expandEase;
      if (this.floodProgress01 >= 1) {
        this.floodActive = false;
      }
    }

    return {
      ...this.getState(),
      floodBurstNow,
    };
  }

  getState(): WaterTowerStateSnapshot {
    return {
      phase: this.phase,
      hits: this.hits,
      toppleProgress01: this.toppleProgress01,
      tiltRad: this.tiltRad === 0 ? 0 : this.tiltRad,
      slowMoScale: this.slowMoScale,
      floodActive: this.floodActive,
      floodProgress01: this.floodProgress01,
      floodRadiusM: this.floodRadiusM,
    };
  }
}
