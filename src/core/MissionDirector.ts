export type MissionEventType =
  | 'demolish_buildings'
  | 'fell_trees'
  | 'shred_guardrails'
  | 'apology_blast'
  | 'smash_cars'
  | 'air_stunt'
  | 'powerup_grab';

export interface MissionDef {
  id: MissionEventType;
  eventType: MissionEventType;
  title: string;
  target: number;
  baseRewardDollars: number;
  headline: string;
}

export interface MissionState {
  id: MissionEventType;
  eventType: MissionEventType;
  title: string;
  progress: number;
  target: number;
  rewardDollars: number;
  completedCount: number;
  flashTimer: number;
}

export interface MissionCompleteEvent {
  completedId: MissionEventType;
  completedTitle: string;
  rewardDollars: number;
  headline: string;
  nextMission: MissionState;
}

export const MIN_MISSION_REWARD_DOLLARS = 20_000;
export const MAX_MISSION_REWARD_DOLLARS = 40_000;
export const MISSION_TIER_STEP_COMPLETIONS = 2;
export const MISSION_TIER_BONUS_DOLLARS = 5_000;
export const MISSION_FLASH_DURATION_SEC = 2.2;
export const MISSION_MAX_HEADLINE_LENGTH = 44;

export const MISSION_DEFS: readonly MissionDef[] = [
  {
    id: 'demolish_buildings',
    eventType: 'demolish_buildings',
    title: 'FLATTEN 2 BUILDINGS',
    target: 2,
    baseRewardDollars: 30_000,
    headline: "DISPATCH: HE'S REMODELING THE BLOCK!",
  },
  {
    id: 'fell_trees',
    eventType: 'fell_trees',
    title: 'TIMBER! FELL 5 TREES',
    target: 5,
    baseRewardDollars: 20_000,
    headline: 'COUNTY LUMBER SHORTAGE RESOLVED!',
  },
  {
    id: 'shred_guardrails',
    eventType: 'shred_guardrails',
    title: 'SHRED 6 GUARDRAILS',
    target: 6,
    baseRewardDollars: 22_000,
    headline: 'DOT OUT OF WOODEN GUARDRAILS!',
  },
  {
    id: 'apology_blast',
    eventType: 'apology_blast',
    title: 'BLAST 4 COPS WITH SORRY!',
    target: 4,
    baseRewardDollars: 25_000,
    headline: 'FOUR CRUISERS DEAFENED BY APOLOGY!',
  },
  {
    id: 'smash_cars',
    eventType: 'smash_cars',
    title: 'BUMP 5 CIVILIAN CARS',
    target: 5,
    baseRewardDollars: 25_000,
    headline: 'FENDER-BENDER RECORD SHATTERED!',
  },
  {
    id: 'air_stunt',
    eventType: 'air_stunt',
    title: 'LAND A STUNT JUMP OR 360',
    target: 1,
    baseRewardDollars: 28_000,
    headline: 'SEMI ACHIEVES LOW EARTH ORBIT!',
  },
  {
    id: 'powerup_grab',
    eventType: 'powerup_grab',
    title: 'GRAB 2 ROAD POWERUPS',
    target: 2,
    baseRewardDollars: 22_000,
    headline: 'SUSPECT STACKING ILLEGAL BUFFS!',
  },
] as const;

function sanitizeUnitRandom(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  if (raw <= 0) return 0;
  if (raw >= 1) return 0.999999;
  return raw;
}

/**
 * Pure headless-safe County Dispatch micro-mission state machine.
 * Rotates through all 7 contracts with a shuffled bag so every contract appears
 * once per cycle and consecutive contracts never repeat.
 */
export class MissionDirector {
  private readonly rng: () => number;
  private bag: MissionDef[] = [];
  private currentDef: MissionDef;
  private progress = 0;
  private completedCount = 0;
  private flashTimer = 0;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
    this.currentDef = this.drawNextDef(null);
  }

  reset(): void {
    this.bag = [];
    this.progress = 0;
    this.completedCount = 0;
    this.flashTimer = 0;
    this.currentDef = this.drawNextDef(null);
  }

  getCurrentMission(): MissionState {
    return {
      id: this.currentDef.id,
      eventType: this.currentDef.eventType,
      title: this.currentDef.title,
      progress: this.progress,
      target: this.currentDef.target,
      rewardDollars: this.computeRewardDollars(this.currentDef),
      completedCount: this.completedCount,
      flashTimer: this.flashTimer,
    };
  }

  recordEvent(eventType: MissionEventType, amount = 1): MissionCompleteEvent | null {
    if (!Number.isFinite(amount) || amount <= 0) {
      return null;
    }
    if (eventType !== this.currentDef.eventType) {
      return null;
    }

    this.progress += amount;
    if (this.progress < this.currentDef.target) {
      return null;
    }

    const completedDef = this.currentDef;
    const earnedReward = this.computeRewardDollars(completedDef);

    this.completedCount += 1;
    this.progress = 0;
    this.flashTimer = MISSION_FLASH_DURATION_SEC;
    this.currentDef = this.drawNextDef(completedDef.id);

    return {
      completedId: completedDef.id,
      completedTitle: completedDef.title,
      rewardDollars: earnedReward,
      headline: completedDef.headline,
      nextMission: this.getCurrentMission(),
    };
  }

  update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) {
      return;
    }
    if (this.flashTimer > 0) {
      this.flashTimer = Math.max(0, this.flashTimer - dt);
    }
  }

  getCompletedCount(): number {
    return this.completedCount;
  }

  private computeRewardDollars(def: MissionDef): number {
    const tier = Math.floor(this.completedCount / MISSION_TIER_STEP_COMPLETIONS);
    const scaled = def.baseRewardDollars + tier * MISSION_TIER_BONUS_DOLLARS;
    return Math.max(MIN_MISSION_REWARD_DOLLARS, Math.min(MAX_MISSION_REWARD_DOLLARS, scaled));
  }

  private refillBag(excludeFirstId: MissionEventType | null): void {
    const items = [...MISSION_DEFS];
    for (let i = items.length - 1; i > 0; i--) {
      const pick = Math.floor(sanitizeUnitRandom(this.rng()) * (i + 1));
      const tmp = items[i];
      items[i] = items[pick];
      items[pick] = tmp;
    }

    // Items are popped from the end, so avoid placing excludeFirstId at the tail.
    const tailIndex = items.length - 1;
    if (excludeFirstId !== null && items.length > 1 && items[tailIndex].id === excludeFirstId) {
      const swapIndex = 0;
      const tmp = items[tailIndex];
      items[tailIndex] = items[swapIndex];
      items[swapIndex] = tmp;
    }

    this.bag = items;
  }

  private drawNextDef(excludeId: MissionEventType | null): MissionDef {
    if (this.bag.length === 0) {
      this.refillBag(excludeId);
    }

    let next = this.bag.pop()!;
    if (excludeId !== null && next.id === excludeId && this.bag.length > 0) {
      const replacement = this.bag.pop()!;
      this.bag.unshift(next);
      next = replacement;
    }

    return next;
  }
}
