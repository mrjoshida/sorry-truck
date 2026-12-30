export type WheelId = 'FL' | 'FR' | 'RL1' | 'RR1' | 'RL2' | 'RR2';

export const ALL_WHEEL_IDS: readonly WheelId[] = [
  'FL',
  'FR',
  'RL1',
  'RR1',
  'RL2',
  'RR2',
] as const;

export const FRONT_WHEEL_IDS: readonly WheelId[] = ['FL', 'FR'] as const;
export const MID_REAR_WHEEL_IDS: readonly WheelId[] = ['RL1', 'RR1'] as const;
export const BACK_REAR_WHEEL_IDS: readonly WheelId[] = ['RL2', 'RR2'] as const;
export const ALL_REAR_WHEEL_IDS: readonly WheelId[] = [
  'RL1',
  'RR1',
  'RL2',
  'RR2',
] as const;

export type HeadlightState = 'intact' | 'flicker' | 'broken';

export interface TruckDamageSnapshot {
  wheels: Record<WheelId, boolean>;
  blownCount: number;
  anyFrontBlown: boolean;
  anyRearBlown: boolean;
  steeringPull: number;
  rearGripScale: number;
  headlightL: HeadlightState;
  headlightR: HeadlightState;
  bumperCrooked01: number;
  stackRightBent01: number;
  rightLensMissing: boolean;
  radiatorSteam: boolean;
  repairActive: boolean;
  repairProgress01: number;
  headlightFlash01: number;
}

export interface DirectionalImpactResult {
  newlyBlownWheels: WheelId[];
  newlyBrokeHeadlight: 'L' | 'R' | null;
  poppedRightLens: boolean;
  bentStack: boolean;
  crookedBumper: boolean;
  callout: string | null;
}

export interface SpikeStripDamageResult {
  newlyBlownWheels: WheelId[];
  callout: string | null;
}

export interface RepairUpdateEvents {
  poppedWheels: WheelId[];
  snappedBumper: boolean;
  snappedStack: boolean;
  snappedLens: boolean;
  flashedHeadlights: boolean;
  finished: boolean;
}

export const PIT_STOP_REPAIR_DURATION_S = 0.85;
const WHEEL_RESTORE_START_S = 0.1;
const WHEEL_RESTORE_END_S = 0.55;
const SNAP_PARTS_AT_S = 0.58;
const FLASH_AND_LENS_AT_S = 0.7;

const DRIFT_WEAR_BASE_PER_S = 0.085;
const DRIFT_MIN_SPEED = 14;
const MAX_BLOWN_STEERING_PULL = 0.085;
const REAR_GRIP_DROP_PER_WHEEL = 0.1;

function clamp01(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

/**
 * Pure headless-safe model tracking independent 6-wheel tire blowouts,
 * localized cab destruction (L/R headlights, crooked front bumper, bent right
 * stack, popped right sunglasses lens, radiator steam), and staged 0.85s
 * animated pit-stop restoration.
 */
export class TruckDamageModel {
  private wheels: Record<WheelId, boolean> = {
    FL: true,
    FR: true,
    RL1: true,
    RR1: true,
    RL2: true,
    RR2: true,
  };
  private headlightL: HeadlightState = 'intact';
  private headlightR: HeadlightState = 'intact';
  private bumperCrooked01 = 0;
  private stackRightBent01 = 0;
  private rightLensMissing = false;
  private radiatorSteam = false;
  private driftWearAccum = 0;

  // Staged pit-stop repair animation state
  private repairActive = false;
  private repairElapsedS = 0;
  private repairQueue: WheelId[] = [];
  private repairRestoredCount = 0;
  private repairFull = true;
  private snappedPartsDone = false;
  private flashLensDone = false;
  private headlightFlash01 = 0;

  reset(): void {
    for (const id of ALL_WHEEL_IDS) {
      this.wheels[id] = true;
    }
    this.headlightL = 'intact';
    this.headlightR = 'intact';
    this.bumperCrooked01 = 0;
    this.stackRightBent01 = 0;
    this.rightLensMissing = false;
    this.radiatorSteam = false;
    this.driftWearAccum = 0;
    this.repairActive = false;
    this.repairElapsedS = 0;
    this.repairQueue = [];
    this.repairRestoredCount = 0;
    this.repairFull = true;
    this.snappedPartsDone = false;
    this.flashLensDone = false;
    this.headlightFlash01 = 0;
  }

  private blowWheel(id: WheelId, newlyBlown: WheelId[]): boolean {
    if (!this.wheels[id]) return false;
    this.wheels[id] = false;
    newlyBlown.push(id);
    return true;
  }

  applyDirectionalImpact(
    localHitX: number,
    localHitZ: number,
    severity01: number,
    health01: number,
  ): DirectionalImpactResult {
    const sev = clamp01(severity01);
    const hp = clamp01(health01);
    const newlyBlownWheels: WheelId[] = [];
    let newlyBrokeHeadlight: 'L' | 'R' | null = null;
    let poppedRightLens = false;
    let bentStack = false;
    let crookedBumper = false;
    let callout: string | null = null;

    if (localHitZ > 0 && localHitX < -0.25) {
      if (sev >= 0.45 && this.headlightL === 'intact') {
        this.headlightL = sev >= 0.65 || hp < 0.55 ? 'broken' : 'flicker';
        if (this.headlightL === 'broken') newlyBrokeHeadlight = 'L';
      } else if (sev >= 0.55 && this.headlightL !== 'broken') {
        this.headlightL = 'broken';
        newlyBrokeHeadlight = 'L';
      }
      if (sev >= 0.65 && hp < 0.72) {
        if (this.blowWheel('FL', newlyBlownWheels)) {
          callout = 'FRONT LEFT BLOWOUT!';
        }
      }
    }

    if (localHitZ > 0 && localHitX > 0.25) {
      if (sev >= 0.45 && this.headlightR === 'intact') {
        this.headlightR = sev >= 0.65 || hp < 0.55 ? 'broken' : 'flicker';
        if (this.headlightR === 'broken') newlyBrokeHeadlight = 'R';
      } else if (sev >= 0.55 && this.headlightR !== 'broken') {
        this.headlightR = 'broken';
        newlyBrokeHeadlight = 'R';
      }
      if (hp < 0.65 && sev >= 0.55 && !this.rightLensMissing) {
        this.rightLensMissing = true;
        poppedRightLens = true;
        callout = 'LOST A LENS!';
      }
      if (this.bumperCrooked01 < 1) {
        const prev = this.bumperCrooked01;
        this.bumperCrooked01 = Math.min(1, this.bumperCrooked01 + 0.55);
        if (this.bumperCrooked01 > prev) crookedBumper = true;
      }
    }

    if (localHitZ > 0 && sev >= 0.6) {
      if (this.bumperCrooked01 < 1) {
        this.bumperCrooked01 = Math.min(1, Math.max(this.bumperCrooked01, sev));
        crookedBumper = true;
      }
      if (hp < 0.55) {
        this.radiatorSteam = true;
      }
    }

    if (localHitX > 0.3 && sev >= 0.55) {
      const prevStack = this.stackRightBent01;
      this.stackRightBent01 = Math.min(1, this.stackRightBent01 + 0.55);
      if (this.stackRightBent01 > prevStack) {
        bentStack = true;
        if (!callout) callout = 'STACK BENT!';
      }
    }

    // Rear/side heavy slams blow matching rear wheels when worn down
    if (localHitZ <= 0.1 && sev >= 0.55 && hp < 0.78) {
      const candidates: WheelId[] =
        localHitX < 0 ? ['RL1', 'RL2'] : ['RR1', 'RR2'];
      for (const w of candidates) {
        if (this.blowWheel(w, newlyBlownWheels)) {
          if (!callout) callout = 'REAR TIRE SHREDDED!';
          break;
        }
      }
    }

    if (!callout && newlyBrokeHeadlight !== null) {
      callout =
        newlyBrokeHeadlight === 'L'
          ? 'LEFT HEADLIGHT SMASHED!'
          : 'RIGHT HEADLIGHT SMASHED!';
    }
    if (!callout && crookedBumper && this.bumperCrooked01 >= 0.95) {
      callout = 'BUMPER BENT!';
    }

    return {
      newlyBlownWheels,
      newlyBrokeHeadlight,
      poppedRightLens,
      bentStack,
      crookedBumper,
      callout,
    };
  }

  applySpikeStripHit(health01: number): SpikeStripDamageResult {
    void health01;
    const newlyBlownWheels: WheelId[] = [];
    const pairs: ReadonlyArray<{ ids: readonly WheelId[]; msg: string }> = [
      { ids: FRONT_WHEEL_IDS, msg: 'FRONT TIRES SPIKED!' },
      { ids: MID_REAR_WHEEL_IDS, msg: 'MID AXLE SPIKED!' },
      { ids: BACK_REAR_WHEEL_IDS, msg: 'ALL 6 ON BARE RIMS!' },
    ];
    for (const pair of pairs) {
      const anyIntact = pair.ids.some((id) => this.wheels[id]);
      if (!anyIntact) continue;
      for (const id of pair.ids) {
        this.blowWheel(id, newlyBlownWheels);
      }
      return {
        newlyBlownWheels,
        callout: newlyBlownWheels.length > 0 ? pair.msg : null,
      };
    }
    return { newlyBlownWheels, callout: null };
  }

  updateDriftWear(
    dt: number,
    isDrifting: boolean,
    speed: number,
    health01: number,
  ): WheelId[] {
    const newlyBlown: WheelId[] = [];
    if (!isDrifting || !Number.isFinite(dt) || dt <= 0 || speed <= DRIFT_MIN_SPEED) {
      return newlyBlown;
    }
    const hp = clamp01(health01);
    // Low health and faster speed accelerate rear tire shred rate
    const wearMult = (1.0 + (1.0 - hp) * 1.65) * Math.min(2.2, speed / 20);
    this.driftWearAccum += dt * DRIFT_WEAR_BASE_PER_S * wearMult;
    while (this.driftWearAccum >= 1.0) {
      const nextRear = ALL_REAR_WHEEL_IDS.find((id) => this.wheels[id]);
      if (!nextRear) {
        this.driftWearAccum = 0;
        break;
      }
      this.driftWearAccum -= 1.0;
      this.blowWheel(nextRear, newlyBlown);
    }
    return newlyBlown;
  }

  syncFromHealth(health01: number, busted = false): void {
    const hp = clamp01(health01);
    if (hp < 0.55 || busted) {
      this.wheels.FL = false;
      this.bumperCrooked01 = Math.max(this.bumperCrooked01, 0.55);
    }
    if (hp < 0.45 || busted) {
      this.wheels.FR = false;
      if (this.headlightR === 'intact') {
        this.headlightR = hp < 0.4 || busted ? 'broken' : 'flicker';
      }
    }
    if (hp < 0.35 || busted) {
      this.wheels.RL1 = false;
      this.rightLensMissing = true;
      this.radiatorSteam = true;
      this.bumperCrooked01 = 1.0;
    }
    if (hp < 0.25 || busted) {
      this.wheels.RR1 = false;
      this.stackRightBent01 = 1.0;
      this.headlightL = 'broken';
      this.headlightR = 'broken';
    }
    if (hp < 0.15 || busted) {
      this.wheels.RL2 = false;
      this.wheels.RR2 = false;
    }
  }

  /** Direct QA helper to inspect any granular damage permutation cleanly. */
  forceState(opts: {
    blownWheels?: WheelId[];
    headlightL?: HeadlightState;
    headlightR?: HeadlightState;
    bumperCrooked01?: number;
    stackRightBent01?: number;
    rightLensMissing?: boolean;
    radiatorSteam?: boolean;
  }): void {
    if (opts.blownWheels) {
      for (const id of ALL_WHEEL_IDS) {
        this.wheels[id] = !opts.blownWheels.includes(id);
      }
    }
    if (opts.headlightL) this.headlightL = opts.headlightL;
    if (opts.headlightR) this.headlightR = opts.headlightR;
    if (opts.bumperCrooked01 !== undefined) this.bumperCrooked01 = clamp01(opts.bumperCrooked01);
    if (opts.stackRightBent01 !== undefined) this.stackRightBent01 = clamp01(opts.stackRightBent01);
    if (opts.rightLensMissing !== undefined) this.rightLensMissing = opts.rightLensMissing;
    if (opts.radiatorSteam !== undefined) this.radiatorSteam = opts.radiatorSteam;
  }

  startPitStopRepair(fullRepair = true): void {
    this.repairActive = true;
    this.repairElapsedS = 0;
    this.repairRestoredCount = 0;
    this.repairFull = fullRepair;
    this.snappedPartsDone = false;
    this.flashLensDone = false;
    const blown = ALL_WHEEL_IDS.filter((id) => !this.wheels[id]);
    this.repairQueue = fullRepair ? blown : blown.slice(0, 3);
    this.driftWearAccum = 0;
  }

  update(dt: number): RepairUpdateEvents {
    const events: RepairUpdateEvents = {
      poppedWheels: [],
      snappedBumper: false,
      snappedStack: false,
      snappedLens: false,
      flashedHeadlights: false,
      finished: false,
    };
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (this.headlightFlash01 > 0) {
      this.headlightFlash01 = Math.max(0, this.headlightFlash01 - safeDt * 2.8);
    }
    if (!this.repairActive) {
      return events;
    }

    this.repairElapsedS += safeDt;
    const queueLen = this.repairQueue.length;
    if (queueLen > 0 && this.repairElapsedS >= WHEEL_RESTORE_START_S) {
      const span = WHEEL_RESTORE_END_S - WHEEL_RESTORE_START_S;
      const frac = Math.min(1, (this.repairElapsedS - WHEEL_RESTORE_START_S) / span);
      const targetRestored = Math.min(queueLen, Math.ceil(frac * queueLen));
      while (this.repairRestoredCount < targetRestored) {
        const wid = this.repairQueue[this.repairRestoredCount++];
        if (!this.wheels[wid]) {
          this.wheels[wid] = true;
          events.poppedWheels.push(wid);
        }
      }
    }

    if (!this.snappedPartsDone && this.repairElapsedS >= SNAP_PARTS_AT_S) {
      this.snappedPartsDone = true;
      if (this.repairFull) {
        if (this.bumperCrooked01 > 0) {
          this.bumperCrooked01 = 0;
          events.snappedBumper = true;
        }
        if (this.stackRightBent01 > 0) {
          this.stackRightBent01 = 0;
          events.snappedStack = true;
        }
        this.radiatorSteam = false;
      } else {
        if (this.bumperCrooked01 > 0) {
          this.bumperCrooked01 = Math.max(0, this.bumperCrooked01 - 0.55);
          events.snappedBumper = true;
        }
      }
    }

    if (!this.flashLensDone && this.repairElapsedS >= FLASH_AND_LENS_AT_S) {
      this.flashLensDone = true;
      if (this.rightLensMissing) {
        this.rightLensMissing = false;
        events.snappedLens = true;
      }
      if (this.repairFull) {
        this.headlightL = 'intact';
        this.headlightR = 'intact';
      } else if (this.headlightR !== 'intact') {
        this.headlightR = 'intact';
      } else if (this.headlightL !== 'intact') {
        this.headlightL = 'intact';
      }
      this.headlightFlash01 = 1.0;
      events.flashedHeadlights = true;
    }

    if (this.repairElapsedS >= PIT_STOP_REPAIR_DURATION_S) {
      this.repairActive = false;
      this.repairElapsedS = PIT_STOP_REPAIR_DURATION_S;
      events.finished = true;
    }

    return events;
  }

  getSnapshot(): TruckDamageSnapshot {
    let blownCount = 0;
    let blownRearCount = 0;
    for (const id of ALL_WHEEL_IDS) {
      if (!this.wheels[id]) {
        blownCount += 1;
        if (id !== 'FL' && id !== 'FR') {
          blownRearCount += 1;
        }
      }
    }
    const flBlown = !this.wheels.FL;
    const frBlown = !this.wheels.FR;
    const steeringPull =
      flBlown && !frBlown
        ? -MAX_BLOWN_STEERING_PULL
        : frBlown && !flBlown
          ? MAX_BLOWN_STEERING_PULL
          : 0;
    const rearGripScale = Math.max(0.6, 1.0 - blownRearCount * REAR_GRIP_DROP_PER_WHEEL);

    return {
      wheels: { ...this.wheels },
      blownCount,
      anyFrontBlown: flBlown || frBlown,
      anyRearBlown: blownRearCount > 0,
      steeringPull,
      rearGripScale,
      headlightL: this.headlightL,
      headlightR: this.headlightR,
      bumperCrooked01: this.bumperCrooked01,
      stackRightBent01: this.stackRightBent01,
      rightLensMissing: this.rightLensMissing,
      radiatorSteam: this.radiatorSteam,
      repairActive: this.repairActive,
      repairProgress01: this.repairActive
        ? Math.min(1, this.repairElapsedS / PIT_STOP_REPAIR_DURATION_S)
        : 0,
      headlightFlash01: this.headlightFlash01,
    };
  }
}
