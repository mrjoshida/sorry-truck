import { describe, expect, it } from 'vitest';
import {
  MAX_MISSION_REWARD_DOLLARS,
  MIN_MISSION_REWARD_DOLLARS,
  MISSION_DEFS,
  MISSION_FLASH_DURATION_SEC,
  MISSION_MAX_HEADLINE_LENGTH,
  MISSION_TIER_BONUS_DOLLARS,
  MISSION_TIER_STEP_COMPLETIONS,
  MissionDirector,
  type MissionEventType,
} from '../src/core/MissionDirector';

function makeSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('MissionDirector', () => {
  it('defines all 7 County Dispatch contracts with valid targets, rewards, and headlines <= 44 chars', () => {
    expect(MISSION_DEFS).toHaveLength(7);

    const byId = new Map(MISSION_DEFS.map((def) => [def.id, def]));
    const expected: Array<[MissionEventType, string, number, number, string]> = [
      ['demolish_buildings', 'FLATTEN 2 BUILDINGS', 2, 30_000, "DISPATCH: HE'S REMODELING THE BLOCK!"],
      ['fell_trees', 'TIMBER! FELL 5 TREES', 5, 20_000, 'COUNTY LUMBER SHORTAGE RESOLVED!'],
      ['shred_guardrails', 'SHRED 6 GUARDRAILS', 6, 22_000, 'DOT OUT OF WOODEN GUARDRAILS!'],
      ['apology_blast', 'BLAST 4 COPS WITH SORRY!', 4, 25_000, 'FOUR CRUISERS DEAFENED BY APOLOGY!'],
      ['smash_cars', 'BUMP 5 CIVILIAN CARS', 5, 25_000, 'FENDER-BENDER RECORD SHATTERED!'],
      ['air_stunt', 'LAND A STUNT JUMP OR 360', 1, 28_000, 'SEMI ACHIEVES LOW EARTH ORBIT!'],
      ['powerup_grab', 'GRAB 2 ROAD POWERUPS', 2, 22_000, 'SUSPECT STACKING ILLEGAL BUFFS!'],
    ];

    for (const [id, title, target, baseReward, headline] of expected) {
      const def = byId.get(id);
      expect(def).toBeDefined();
      expect(def!.eventType).toBe(id);
      expect(def!.title).toBe(title);
      expect(def!.target).toBe(target);
      expect(def!.baseRewardDollars).toBe(baseReward);
      expect(def!.baseRewardDollars).toBeGreaterThanOrEqual(MIN_MISSION_REWARD_DOLLARS);
      expect(def!.baseRewardDollars).toBeLessThanOrEqual(MAX_MISSION_REWARD_DOLLARS);
      expect(def!.headline).toBe(headline);
      expect(def!.headline.length).toBeLessThanOrEqual(MISSION_MAX_HEADLINE_LENGTH);
    }
  });

  it('cycles through all 7 contracts per bag with zero immediate repeats across cycles', () => {
    for (const seed of [1, 42, 1337, 9999]) {
      const director = new MissionDirector(makeSeededRng(seed));
      const seenIds: MissionEventType[] = [];

      let prevId: MissionEventType | null = null;
      for (let i = 0; i < 28; i++) {
        const current = director.getCurrentMission();
        if (prevId !== null) {
          expect(current.id).not.toBe(prevId);
        }
        seenIds.push(current.id);
        prevId = current.id;

        const completion = director.recordEvent(current.eventType, current.target);
        expect(completion).not.toBeNull();
        expect(completion!.completedId).toBe(current.id);
        expect(completion!.nextMission.id).not.toBe(current.id);
      }

      // Each 7-mission cycle contains every contract exactly once.
      for (let cycle = 0; cycle < 4; cycle++) {
        const slice = seenIds.slice(cycle * 7, (cycle + 1) * 7);
        expect(new Set(slice).size).toBe(7);
      }
      expect(director.getCompletedCount()).toBe(28);
    }
  });

  it('ignores non-matching events and non-positive/invalid amounts, and tracks partial progress', () => {
    const director = new MissionDirector(makeSeededRng(7));

    // Advance until we land on a contract with target >= 2.
    while (director.getCurrentMission().target < 2) {
      const m = director.getCurrentMission();
      director.recordEvent(m.eventType, m.target);
    }

    const active = director.getCurrentMission();
    const otherEvent = MISSION_DEFS.find((d) => d.eventType !== active.eventType)!.eventType;
    const completedBefore = director.getCompletedCount();

    expect(director.recordEvent(otherEvent, 10)).toBeNull();
    expect(director.recordEvent(active.eventType, 0)).toBeNull();
    expect(director.recordEvent(active.eventType, -3)).toBeNull();
    expect(director.recordEvent(active.eventType, Number.NaN)).toBeNull();
    expect(director.recordEvent(active.eventType, Number.POSITIVE_INFINITY)).toBeNull();
    expect(director.getCurrentMission().progress).toBe(0);

    // Partial progress returns null until target is reached.
    for (let step = 1; step < active.target; step++) {
      expect(director.recordEvent(active.eventType)).toBeNull();
      expect(director.getCurrentMission().progress).toBe(step);
      expect(director.getCompletedCount()).toBe(completedBefore);
    }

    const completed = director.recordEvent(active.eventType, 1);
    expect(completed).not.toBeNull();
    expect(completed!.completedId).toBe(active.id);
    expect(completed!.completedTitle).toBe(active.title);
    expect(completed!.rewardDollars).toBe(active.rewardDollars);
    expect(completed!.nextMission.progress).toBe(0);
    expect(director.getCompletedCount()).toBe(completedBefore + 1);
  });

  it('returns defensive copies from getCurrentMission()', () => {
    const director = new MissionDirector(makeSeededRng(11));
    const snapshot = director.getCurrentMission();
    const originalId = snapshot.id;
    const originalTarget = snapshot.target;

    snapshot.progress = 999;
    snapshot.rewardDollars = 1;
    snapshot.completedCount = 500;
    snapshot.flashTimer = 99;

    const fresh = director.getCurrentMission();
    expect(fresh.id).toBe(originalId);
    expect(fresh.target).toBe(originalTarget);
    expect(fresh.progress).toBe(0);
    expect(fresh.completedCount).toBe(0);
    expect(fresh.flashTimer).toBe(0);
  });

  it('escalates rewards by completedCount tier and caps at $40,000', () => {
    const director = new MissionDirector(makeSeededRng(101));
    const baseMap = new Map(MISSION_DEFS.map((d) => [d.id, d.baseRewardDollars]));

    for (let completed = 0; completed < 16; completed++) {
      const current = director.getCurrentMission();
      const base = baseMap.get(current.id)!;
      const tier = Math.floor(completed / MISSION_TIER_STEP_COMPLETIONS);
      const expectedReward = Math.min(
        MAX_MISSION_REWARD_DOLLARS,
        base + tier * MISSION_TIER_BONUS_DOLLARS,
      );

      expect(current.completedCount).toBe(completed);
      expect(current.rewardDollars).toBe(expectedReward);
      expect(current.rewardDollars).toBeGreaterThanOrEqual(MIN_MISSION_REWARD_DOLLARS);
      expect(current.rewardDollars).toBeLessThanOrEqual(MAX_MISSION_REWARD_DOLLARS);

      const res = director.recordEvent(current.eventType, current.target);
      expect(res).not.toBeNull();
      expect(res!.rewardDollars).toBe(expectedReward);
      if (completed >= 8) {
        // After 8 completions (+$20,000 tier bonus), even the lowest $20,000 contract caps at $40,000.
        expect(res!.rewardDollars).toBe(MAX_MISSION_REWARD_DOLLARS);
      }
    }
  });

  it('sets flashTimer on completion, decays cleanly in update(dt), and clamps at 0', () => {
    const director = new MissionDirector(makeSeededRng(202));
    expect(director.getCurrentMission().flashTimer).toBe(0);

    const active = director.getCurrentMission();
    const completion = director.recordEvent(active.eventType, active.target);
    expect(completion).not.toBeNull();
    expect(completion!.nextMission.flashTimer).toBe(MISSION_FLASH_DURATION_SEC);

    director.update(0.5);
    expect(director.getCurrentMission().flashTimer).toBeCloseTo(
      MISSION_FLASH_DURATION_SEC - 0.5,
      6,
    );

    // Invalid dt values do not corrupt the timer.
    const beforeBadDt = director.getCurrentMission().flashTimer;
    director.update(0);
    director.update(-1);
    director.update(Number.NaN);
    expect(director.getCurrentMission().flashTimer).toBe(beforeBadDt);

    director.update(MISSION_FLASH_DURATION_SEC + 5);
    expect(director.getCurrentMission().flashTimer).toBe(0);
  });

  it('resets progress, completedCount, and flashTimer cleanly on reset()', () => {
    const director = new MissionDirector(makeSeededRng(303));
    for (let i = 0; i < 4; i++) {
      const m = director.getCurrentMission();
      director.recordEvent(m.eventType, m.target);
    }

    // Add partial progress on the next multi-step contract if applicable.
    const mid = director.getCurrentMission();
    if (mid.target > 1) {
      director.recordEvent(mid.eventType, 1);
      expect(director.getCurrentMission().progress).toBe(1);
    }
    expect(director.getCompletedCount()).toBe(4);
    expect(director.getCurrentMission().flashTimer).toBe(MISSION_FLASH_DURATION_SEC);

    director.reset();
    const afterReset = director.getCurrentMission();
    const baseReward = MISSION_DEFS.find((d) => d.id === afterReset.id)!.baseRewardDollars;
    expect(director.getCompletedCount()).toBe(0);
    expect(afterReset.completedCount).toBe(0);
    expect(afterReset.progress).toBe(0);
    expect(afterReset.flashTimer).toBe(0);
    expect(afterReset.rewardDollars).toBe(baseReward);
  });
});
