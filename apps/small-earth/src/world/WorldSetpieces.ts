// Pure headless-safe state machines for Small Earth's 5 interactive setpieces:
// Big Ope Suspension Bridge gantry, Harbor Bay Lighthouse, Farm Grain Silos,
// Equatorial Highway Billboards, and Harbor Bay Shipping Container Stacks.

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// 1. Big Ope Suspension Bridge Gantry (EXIT 04)
// ---------------------------------------------------------------------------
export type BridgeGantryPhase = 'intact' | 'buckling' | 'falling' | 'fallen';

export type BridgeGantryEvent =
  | {
      type: 'buckle';
      dollars: 8_000;
      label: 'BRIDGE PIER BUCKLED!';
      headline: 'BRIDGE TOWER SHAKING! HIGHWAY DRIVERS PANIC!';
    }
  | {
      type: 'collapse';
      dollars: 35_000;
      label: 'BRIDGE GANTRY DOWN!';
      headline: 'BIG OPE BRIDGE SIGN DROPS ONTO HIGHWAY!';
    };

export interface BridgeGantryState {
  phase: BridgeGantryPhase;
  hits: number;
  pierSide: -1 | 1;
  progress01: number;
  dropOffsetM: number;
  tiltRad: number;
  slowMoScale: number;
  impactNow: boolean;
}

export const BRIDGE_FALL_DURATION_S = 0.95;
export const BRIDGE_DROP_OFFSET_M = -7.55;
export const BRIDGE_FINAL_TILT_RAD = 0.28;
export const BRIDGE_COLLAPSE_SPEED = 9.0;
export const BRIDGE_CRUSH_RADIUS_M = 16.0;
export const BRIDGE_HAZARD_RADIUS_M = 6.8;

const BRIDGE_SLOW_MO_SCALE = 0.45;
const BRIDGE_SLOW_MO_DURATION_S = 0.34;
const BRIDGE_IMPACT_RATIO = 0.65;

export class BridgeGantryCollapse {
  private phase: BridgeGantryPhase = 'intact';
  private hits = 0;
  private pierSide: -1 | 1 = 1;
  private progress01 = 0;
  private dropOffsetM = 0;
  private tiltRad = 0;
  private slowMoScale = 1.0;
  private elapsedS = 0;
  private slowMoElapsedS = 0;
  private impactTriggered = false;

  reset(): void {
    this.phase = 'intact';
    this.hits = 0;
    this.pierSide = 1;
    this.progress01 = 0;
    this.dropOffsetM = 0;
    this.tiltRad = 0;
    this.slowMoScale = 1.0;
    this.elapsedS = 0;
    this.slowMoElapsedS = 0;
    this.impactTriggered = false;
  }

  registerPierHit(
    pierSide: -1 | 1,
    impactSpeed: number,
    forceOneShot = false,
  ): BridgeGantryEvent | null {
    if (this.phase === 'falling' || this.phase === 'fallen') return null;

    this.hits += 1;
    this.pierSide = pierSide;
    if (forceOneShot || impactSpeed >= BRIDGE_COLLAPSE_SPEED || this.hits >= 2) {
      this.phase = 'falling';
      this.elapsedS = 0;
      this.slowMoElapsedS = 0;
      this.slowMoScale = BRIDGE_SLOW_MO_SCALE;
      return {
        type: 'collapse',
        dollars: 35_000,
        label: 'BRIDGE GANTRY DOWN!',
        headline: 'BIG OPE BRIDGE SIGN DROPS ONTO HIGHWAY!',
      };
    }

    this.phase = 'buckling';
    this.dropOffsetM = -0.35;
    this.tiltRad = 0.04;
    return {
      type: 'buckle',
      dollars: 8_000,
      label: 'BRIDGE PIER BUCKLED!',
      headline: 'BRIDGE TOWER SHAKING! HIGHWAY DRIVERS PANIC!',
    };
  }

  update(dt: number): BridgeGantryState {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    let impactNow = false;

    if (this.phase === 'falling') {
      this.elapsedS += safeDt;
      this.slowMoElapsedS += safeDt;

      const slowU = clamp01(this.slowMoElapsedS / BRIDGE_SLOW_MO_DURATION_S);
      this.slowMoScale =
        slowU >= 1
          ? 1.0
          : BRIDGE_SLOW_MO_SCALE + (1.0 - BRIDGE_SLOW_MO_SCALE) * smoothstep(0.28, 1, slowU);

      this.progress01 = clamp01(this.elapsedS / BRIDGE_FALL_DURATION_S);
      if (this.progress01 < BRIDGE_IMPACT_RATIO) {
        const t = this.progress01 / BRIDGE_IMPACT_RATIO;
        const g = t * t;
        this.dropOffsetM = BRIDGE_DROP_OFFSET_M * g;
        this.tiltRad = BRIDGE_FINAL_TILT_RAD * 1.12 * g;
      } else {
        if (!this.impactTriggered) {
          this.impactTriggered = true;
          impactNow = true;
        }
        if (this.progress01 < 1) {
          const s = (this.progress01 - BRIDGE_IMPACT_RATIO) / (1 - BRIDGE_IMPACT_RATIO);
          const bounce = Math.sin(s * Math.PI) * (1 - s) * 0.45;
          this.dropOffsetM = BRIDGE_DROP_OFFSET_M + bounce;
          this.tiltRad =
            BRIDGE_FINAL_TILT_RAD +
            BRIDGE_FINAL_TILT_RAD * 0.12 * Math.cos(s * Math.PI * 1.5) * (1 - s);
        } else {
          this.phase = 'fallen';
          this.progress01 = 1;
          this.dropOffsetM = BRIDGE_DROP_OFFSET_M;
          this.tiltRad = BRIDGE_FINAL_TILT_RAD;
          this.slowMoScale = 1.0;
        }
      }
    } else if (this.phase === 'fallen' && this.slowMoScale < 1.0) {
      this.slowMoElapsedS += safeDt;
      const slowU = clamp01(this.slowMoElapsedS / BRIDGE_SLOW_MO_DURATION_S);
      this.slowMoScale =
        slowU >= 1
          ? 1.0
          : BRIDGE_SLOW_MO_SCALE + (1.0 - BRIDGE_SLOW_MO_SCALE) * smoothstep(0.28, 1, slowU);
    }

    return {
      phase: this.phase,
      hits: this.hits,
      pierSide: this.pierSide,
      progress01: this.progress01,
      dropOffsetM: this.dropOffsetM === 0 ? 0 : this.dropOffsetM,
      tiltRad: this.tiltRad === 0 ? 0 : this.tiltRad,
      slowMoScale: this.slowMoScale,
      impactNow,
    };
  }

  getState(): BridgeGantryState {
    return {
      phase: this.phase,
      hits: this.hits,
      pierSide: this.pierSide,
      progress01: this.progress01,
      dropOffsetM: this.dropOffsetM === 0 ? 0 : this.dropOffsetM,
      tiltRad: this.tiltRad === 0 ? 0 : this.tiltRad,
      slowMoScale: this.slowMoScale,
      impactNow: false,
    };
  }
}

// ---------------------------------------------------------------------------
// 2. Harbor Bay Lighthouse
// ---------------------------------------------------------------------------
export type LighthousePhase = 'intact' | 'buckling' | 'toppling' | 'fallen';

export type LighthouseEvent =
  | {
      type: 'buckle';
      dollars: 10_000;
      label: 'LIGHTHOUSE CRACKED!';
      headline: 'HARBOR LIGHTHOUSE LEANING OVER BAY!';
    }
  | {
      type: 'topple';
      dollars: 40_000;
      label: 'LIGHTHOUSE TOPPLED!';
      headline: 'LIGHTHOUSE DOWN! FRESNEL FLASH BLINDS POLICE & CHOPPER!';
    };

export interface LighthouseState {
  phase: LighthousePhase;
  hits: number;
  progress01: number;
  tiltRad: number;
  slowMoScale: number;
  flashActive: boolean;
  flashProgress01: number;
  flashRadiusM: number;
  flashBurstNow: boolean;
}

export const LIGHTHOUSE_HITS_REQUIRED = 2;
export const LIGHTHOUSE_HEAVY_ONE_SHOT_SPEED = 24.0;
export const LIGHTHOUSE_TOPPLE_DURATION_S = 1.25;
export const LIGHTHOUSE_FINAL_TILT_RAD = 1.4;
export const LIGHTHOUSE_FLASH_WRECK_RADIUS_M = 14.0;
export const LIGHTHOUSE_FLASH_BLIND_RADIUS_M = 38.0;
export const LIGHTHOUSE_FLASH_DURATION_S = 1.6;
export const LIGHTHOUSE_CHOPPER_DAZZLE_S = 6.5;

const LIGHTHOUSE_SLOW_MO_SCALE = 0.45;
const LIGHTHOUSE_SLOW_MO_DURATION_S = 0.34;
const LIGHTHOUSE_IMPACT_RATIO = 0.62;

export class LighthouseCollapse {
  private phase: LighthousePhase = 'intact';
  private hits = 0;
  private progress01 = 0;
  private tiltRad = 0;
  private slowMoScale = 1.0;
  private toppleElapsedS = 0;
  private toppleStartTiltRad = 0;
  private slowMoElapsedS = 0;
  private bucklePulseS = 0;
  private flashTriggered = false;
  private flashActive = false;
  private flashElapsedS = 0;
  private flashProgress01 = 0;
  private flashRadiusM = 0;

  reset(): void {
    this.phase = 'intact';
    this.hits = 0;
    this.progress01 = 0;
    this.tiltRad = 0;
    this.slowMoScale = 1.0;
    this.toppleElapsedS = 0;
    this.toppleStartTiltRad = 0;
    this.slowMoElapsedS = 0;
    this.bucklePulseS = 0;
    this.flashTriggered = false;
    this.flashActive = false;
    this.flashElapsedS = 0;
    this.flashProgress01 = 0;
    this.flashRadiusM = 0;
  }

  registerHit(impactSpeed: number, forceOneShot = false): LighthouseEvent | null {
    if (this.phase === 'toppling' || this.phase === 'fallen') return null;

    this.hits += 1;
    if (
      forceOneShot ||
      impactSpeed >= LIGHTHOUSE_HEAVY_ONE_SHOT_SPEED ||
      this.hits >= LIGHTHOUSE_HITS_REQUIRED
    ) {
      this.toppleStartTiltRad = this.tiltRad;
      this.phase = 'toppling';
      this.toppleElapsedS = 0;
      this.progress01 = 0;
      this.slowMoElapsedS = 0;
      this.slowMoScale = LIGHTHOUSE_SLOW_MO_SCALE;
      return {
        type: 'topple',
        dollars: 40_000,
        label: 'LIGHTHOUSE TOPPLED!',
        headline: 'LIGHTHOUSE DOWN! FRESNEL FLASH BLINDS POLICE & CHOPPER!',
      };
    }

    this.phase = 'buckling';
    this.bucklePulseS = 0.65;
    return {
      type: 'buckle',
      dollars: 10_000,
      label: 'LIGHTHOUSE CRACKED!',
      headline: 'HARBOR LIGHTHOUSE LEANING OVER BAY!',
    };
  }

  update(dt: number): LighthouseState {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    let flashBurstNow = false;

    if (this.phase === 'buckling') {
      const alpha = 1 - Math.exp(-8 * safeDt);
      this.bucklePulseS = Math.max(0, this.bucklePulseS - safeDt);
      const wobble =
        this.bucklePulseS > 0
          ? Math.sin(this.bucklePulseS * 22) * (this.bucklePulseS / 0.65) * 0.025
          : 0;
      this.tiltRad += (0.14 - this.tiltRad) * alpha + wobble * (safeDt > 0 ? 1 : 0);
      this.slowMoScale = 1.0;
    } else if (this.phase === 'toppling') {
      this.toppleElapsedS += safeDt;
      this.slowMoElapsedS += safeDt;

      const slowU = clamp01(this.slowMoElapsedS / LIGHTHOUSE_SLOW_MO_DURATION_S);
      this.slowMoScale =
        slowU >= 1
          ? 1.0
          : LIGHTHOUSE_SLOW_MO_SCALE +
            (1.0 - LIGHTHOUSE_SLOW_MO_SCALE) * smoothstep(0.28, 1, slowU);

      this.progress01 = clamp01(this.toppleElapsedS / LIGHTHOUSE_TOPPLE_DURATION_S);
      if (this.progress01 < LIGHTHOUSE_IMPACT_RATIO) {
        const t = this.progress01 / LIGHTHOUSE_IMPACT_RATIO;
        this.tiltRad =
          this.toppleStartTiltRad + (1.46 - this.toppleStartTiltRad) * t * t;
      } else {
        if (!this.flashTriggered) {
          this.flashTriggered = true;
          this.flashActive = true;
          this.flashElapsedS = 0;
          this.flashProgress01 = 0;
          this.flashRadiusM = 3;
          flashBurstNow = true;
        }
        if (this.progress01 < 1) {
          const s = (this.progress01 - LIGHTHOUSE_IMPACT_RATIO) / (1 - LIGHTHOUSE_IMPACT_RATIO);
          this.tiltRad =
            LIGHTHOUSE_FINAL_TILT_RAD +
            (1.46 - LIGHTHOUSE_FINAL_TILT_RAD) * Math.cos(s * Math.PI * 1.5) * (1 - s);
        } else {
          this.phase = 'fallen';
          this.progress01 = 1;
          this.tiltRad = LIGHTHOUSE_FINAL_TILT_RAD;
          this.slowMoScale = 1.0;
        }
      }
    } else if (this.phase === 'fallen' && this.slowMoScale < 1.0) {
      this.slowMoElapsedS += safeDt;
      const slowU = clamp01(this.slowMoElapsedS / LIGHTHOUSE_SLOW_MO_DURATION_S);
      this.slowMoScale =
        slowU >= 1
          ? 1.0
          : LIGHTHOUSE_SLOW_MO_SCALE +
            (1.0 - LIGHTHOUSE_SLOW_MO_SCALE) * smoothstep(0.28, 1, slowU);
    }

    if (this.flashActive) {
      this.flashElapsedS += safeDt;
      this.flashProgress01 = clamp01(this.flashElapsedS / LIGHTHOUSE_FLASH_DURATION_S);
      const ease = 1 - (1 - this.flashProgress01) * (1 - this.flashProgress01);
      this.flashRadiusM = 3 + (LIGHTHOUSE_FLASH_BLIND_RADIUS_M - 3) * ease;
      if (this.flashProgress01 >= 1) {
        this.flashActive = false;
      }
    }

    return {
      phase: this.phase,
      hits: this.hits,
      progress01: this.progress01,
      tiltRad: this.tiltRad === 0 ? 0 : this.tiltRad,
      slowMoScale: this.slowMoScale,
      flashActive: this.flashActive,
      flashProgress01: this.flashProgress01,
      flashRadiusM: this.flashRadiusM,
      flashBurstNow,
    };
  }

  getState(): LighthouseState {
    return {
      phase: this.phase,
      hits: this.hits,
      progress01: this.progress01,
      tiltRad: this.tiltRad === 0 ? 0 : this.tiltRad,
      slowMoScale: this.slowMoScale,
      flashActive: this.flashActive,
      flashProgress01: this.flashProgress01,
      flashRadiusM: this.flashRadiusM,
      flashBurstNow: false,
    };
  }
}

// ---------------------------------------------------------------------------
// 3. Farm Grain Silo Dust Burst
// ---------------------------------------------------------------------------
export type SiloPhase = 'intact' | 'bursting' | 'ruined';

export interface SiloEvent {
  type: 'burst';
  dollars: 15_000;
  label: 'GRAIN DUST CLOUD!';
  headline: 'GRAIN SILO EXPLODES! CHAFF CLOUD BLINDS PURSUERS!';
}

export interface SiloState {
  phase: SiloPhase;
  tiltRad: number;
  cloudActive: boolean;
  cloudProgress01: number;
  cloudRadiusM: number;
  dustBurstNow: boolean;
}

export const SILO_MIN_SPEED = 6.0;
export const SILO_TOPPLE_DURATION_S = 0.85;
export const SILO_FINAL_TILT_RAD = 1.45;
export const SILO_DUST_DURATION_S = 3.4;
export const SILO_DUST_RADIUS_M = 28.0;
export const SILO_STUN_DURATION_S = 3.2;

export class SiloDustBurst {
  private phase: SiloPhase = 'intact';
  private elapsedS = 0;
  private tiltRad = 0;
  private burstPending = false;
  private cloudActive = false;
  private cloudProgress01 = 0;
  private cloudRadiusM = 0;

  reset(): void {
    this.phase = 'intact';
    this.elapsedS = 0;
    this.tiltRad = 0;
    this.burstPending = false;
    this.cloudActive = false;
    this.cloudProgress01 = 0;
    this.cloudRadiusM = 0;
  }

  registerHit(impactSpeed: number, forceOneShot = false): SiloEvent | null {
    if (this.phase !== 'intact') return null;
    if (!forceOneShot && impactSpeed < SILO_MIN_SPEED) return null;

    this.phase = 'bursting';
    this.elapsedS = 0;
    this.burstPending = true;
    this.cloudActive = true;
    this.cloudProgress01 = 0;
    this.cloudRadiusM = 3;
    return {
      type: 'burst',
      dollars: 15_000,
      label: 'GRAIN DUST CLOUD!',
      headline: 'GRAIN SILO EXPLODES! CHAFF CLOUD BLINDS PURSUERS!',
    };
  }

  update(dt: number): SiloState {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    let dustBurstNow = false;

    if (this.phase === 'bursting') {
      if (this.burstPending) {
        this.burstPending = false;
        dustBurstNow = true;
      }
      this.elapsedS += safeDt;
      const tiltU = clamp01(this.elapsedS / SILO_TOPPLE_DURATION_S);
      this.tiltRad = SILO_FINAL_TILT_RAD * tiltU * tiltU;

      this.cloudProgress01 = clamp01(this.elapsedS / SILO_DUST_DURATION_S);
      const expandEase = 1 - Math.pow(1 - Math.min(1, this.cloudProgress01 * 2.2), 2);
      this.cloudRadiusM = 3 + (SILO_DUST_RADIUS_M - 3) * expandEase;

      if (this.cloudProgress01 >= 1) {
        this.phase = 'ruined';
        this.tiltRad = SILO_FINAL_TILT_RAD;
        this.cloudActive = false;
        this.cloudProgress01 = 1;
      }
    }

    return {
      phase: this.phase,
      tiltRad: this.tiltRad === 0 ? 0 : this.tiltRad,
      cloudActive: this.cloudActive,
      cloudProgress01: this.cloudProgress01,
      cloudRadiusM: this.cloudRadiusM,
      dustBurstNow,
    };
  }

  getState(): SiloState {
    return {
      phase: this.phase,
      tiltRad: this.tiltRad === 0 ? 0 : this.tiltRad,
      cloudActive: this.cloudActive,
      cloudProgress01: this.cloudProgress01,
      cloudRadiusM: this.cloudRadiusM,
      dustBurstNow: false,
    };
  }
}

// ---------------------------------------------------------------------------
// 4. Equatorial Highway Billboards
// ---------------------------------------------------------------------------
export type BillboardPhase = 'intact' | 'falling' | 'fallen';

export interface BillboardEvent {
  type: 'drop';
  dollars: 10_000;
  label: 'BILLBOARD TOPPLED!';
  headline: 'HIGHWAY BILLBOARD CRASHES ACROSS SHOULDER!';
}

export interface BillboardState {
  phase: BillboardPhase;
  progress01: number;
  tiltRad: number;
  crushNow: boolean;
}

export const BILLBOARD_MIN_SPEED = 6.0;
export const BILLBOARD_FALL_DURATION_S = 0.8;
export const BILLBOARD_FINAL_TILT_RAD = 1.36;
export const BILLBOARD_CRUSH_OFFSET_M = 8.0;
export const BILLBOARD_CRUSH_RADIUS_M = 7.5;

const BILLBOARD_CRUSH_RATIO = 0.65;

export class BillboardDrop {
  private phase: BillboardPhase = 'intact';
  private elapsedS = 0;
  private progress01 = 0;
  private tiltRad = 0;
  private crushTriggered = false;

  reset(): void {
    this.phase = 'intact';
    this.elapsedS = 0;
    this.progress01 = 0;
    this.tiltRad = 0;
    this.crushTriggered = false;
  }

  registerHit(impactSpeed: number, forceOneShot = false): BillboardEvent | null {
    if (this.phase !== 'intact') return null;
    if (!forceOneShot && impactSpeed < BILLBOARD_MIN_SPEED) return null;

    this.phase = 'falling';
    this.elapsedS = 0;
    this.progress01 = 0;
    this.crushTriggered = false;
    return {
      type: 'drop',
      dollars: 10_000,
      label: 'BILLBOARD TOPPLED!',
      headline: 'HIGHWAY BILLBOARD CRASHES ACROSS SHOULDER!',
    };
  }

  update(dt: number): BillboardState {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    let crushNow = false;

    if (this.phase === 'falling') {
      this.elapsedS += safeDt;
      this.progress01 = clamp01(this.elapsedS / BILLBOARD_FALL_DURATION_S);

      if (this.progress01 < BILLBOARD_CRUSH_RATIO) {
        const t = this.progress01 / BILLBOARD_CRUSH_RATIO;
        this.tiltRad = BILLBOARD_FINAL_TILT_RAD * 1.06 * t * t;
      } else {
        if (!this.crushTriggered) {
          this.crushTriggered = true;
          crushNow = true;
        }
        if (this.progress01 < 1) {
          const s = (this.progress01 - BILLBOARD_CRUSH_RATIO) / (1 - BILLBOARD_CRUSH_RATIO);
          this.tiltRad =
            BILLBOARD_FINAL_TILT_RAD +
            BILLBOARD_FINAL_TILT_RAD * 0.06 * Math.cos(s * Math.PI * 1.5) * (1 - s);
        } else {
          this.phase = 'fallen';
          this.progress01 = 1;
          this.tiltRad = BILLBOARD_FINAL_TILT_RAD;
        }
      }
    }

    return {
      phase: this.phase,
      progress01: this.progress01,
      tiltRad: this.tiltRad === 0 ? 0 : this.tiltRad,
      crushNow,
    };
  }

  getState(): BillboardState {
    return {
      phase: this.phase,
      progress01: this.progress01,
      tiltRad: this.tiltRad === 0 ? 0 : this.tiltRad,
      crushNow: false,
    };
  }
}

// ---------------------------------------------------------------------------
// 5. Harbor Bay Shipping Container Stack Ramp
// ---------------------------------------------------------------------------
export type ContainerStackPhase = 'intact' | 'dropping' | 'ramp';

export interface ContainerStackEvent {
  type: 'drop';
  dollars: 12_000;
  label: 'WHARF RAMP DROPPED!';
  headline: 'HARBOR CONTAINER STACK COLLAPSES INTO RAMP!';
}

export interface ContainerStackState {
  phase: ContainerStackPhase;
  progress01: number;
  crushNow: boolean;
}

export const CONTAINER_STACK_MIN_SPEED = 6.0;
export const CONTAINER_STACK_DROP_DURATION_S = 0.55;
export const CONTAINER_STACK_CRUSH_RADIUS_M = 6.5;

const CONTAINER_CRUSH_RATIO = 0.6;

export class ContainerStackRamp {
  private phase: ContainerStackPhase = 'intact';
  private elapsedS = 0;
  private progress01 = 0;
  private crushTriggered = false;

  reset(): void {
    this.phase = 'intact';
    this.elapsedS = 0;
    this.progress01 = 0;
    this.crushTriggered = false;
  }

  registerHit(impactSpeed: number, forceOneShot = false): ContainerStackEvent | null {
    if (this.phase !== 'intact') return null;
    if (!forceOneShot && impactSpeed < CONTAINER_STACK_MIN_SPEED) return null;

    this.phase = 'dropping';
    this.elapsedS = 0;
    this.progress01 = 0;
    this.crushTriggered = false;
    return {
      type: 'drop',
      dollars: 12_000,
      label: 'WHARF RAMP DROPPED!',
      headline: 'HARBOR CONTAINER STACK COLLAPSES INTO RAMP!',
    };
  }

  update(dt: number): ContainerStackState {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    let crushNow = false;

    if (this.phase === 'dropping') {
      this.elapsedS += safeDt;
      this.progress01 = clamp01(this.elapsedS / CONTAINER_STACK_DROP_DURATION_S);
      if (!this.crushTriggered && this.progress01 >= CONTAINER_CRUSH_RATIO) {
        this.crushTriggered = true;
        crushNow = true;
      }
      if (this.progress01 >= 1) {
        this.phase = 'ramp';
        this.progress01 = 1;
      }
    }

    return {
      phase: this.phase,
      progress01: this.progress01,
      crushNow,
    };
  }

  getState(): ContainerStackState {
    return {
      phase: this.phase,
      progress01: this.progress01,
      crushNow: false,
    };
  }
}
