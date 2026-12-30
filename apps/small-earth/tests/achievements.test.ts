import { describe, expect, it } from 'vitest';
import { evaluateRunBadges, type RunBadgeInput } from '../src/core/Achievements';

const ZERO_STATS: RunBadgeInput = {
  treesFelled: 0,
  apologiesYelled: 0,
  bigAirCount: 0,
  buildingsSmashed: 0,
  apologiesOwed: 0,
  maxStars: 0,
};

describe('evaluateRunBadges', () => {
  it('returns the 4 expected stamps all unearned for a zero-stat run', () => {
    const badges = evaluateRunBadges(ZERO_STATS);
    expect(badges).toHaveLength(4);
    expect(badges.map((b) => ({ id: b.id, label: b.label, hint: b.hint, earned: b.earned }))).toEqual([
      { id: 'lumberjack', label: 'LUMBERJACK', hint: '5+ TREES FELLED', earned: false },
      { id: 'polite-menace', label: 'POLITE MENACE', hint: '10+ SORRYS YELLED', earned: false },
      { id: 'airborne-rig', label: 'AIRBORNE RIG', hint: 'STUNT RAMP BIG AIR', earned: false },
      { id: 'window-shopper', label: 'WINDOW SHOPPER', hint: '2+ STOREFRONTS SMASHED', earned: false },
    ]);
  });

  it('enforces exact inclusive thresholds for every badge independently', () => {
    const belowThresholds = evaluateRunBadges({
      treesFelled: 4,
      apologiesYelled: 9,
      bigAirCount: 0,
      buildingsSmashed: 1,
      apologiesOwed: 250000,
      maxStars: 5,
    });
    expect(belowThresholds.every((b) => !b.earned)).toBe(true);

    const lumberjackOnly = evaluateRunBadges({ ...ZERO_STATS, treesFelled: 5 });
    expect(lumberjackOnly.filter((b) => b.earned).map((b) => b.label)).toEqual(['LUMBERJACK']);

    const politeOnly = evaluateRunBadges({ ...ZERO_STATS, apologiesYelled: 10 });
    expect(politeOnly.filter((b) => b.earned).map((b) => b.label)).toEqual(['POLITE MENACE']);

    const airborneOnly = evaluateRunBadges({ ...ZERO_STATS, bigAirCount: 1 });
    expect(airborneOnly.filter((b) => b.earned).map((b) => b.label)).toEqual(['AIRBORNE RIG']);

    const shopperOnly = evaluateRunBadges({ ...ZERO_STATS, buildingsSmashed: 2 });
    expect(shopperOnly.filter((b) => b.earned).map((b) => b.label)).toEqual(['WINDOW SHOPPER']);
  });

  it('handles high stats and does not mutate the input object', () => {
    const stats: RunBadgeInput = {
      treesFelled: 14,
      apologiesYelled: 22,
      bigAirCount: 3,
      buildingsSmashed: 5,
      apologiesOwed: 412500,
      maxStars: 5,
    };
    const snapshot = { ...stats };
    const badges = evaluateRunBadges(stats);
    expect(badges.every((b) => b.earned)).toBe(true);
    expect(stats).toEqual(snapshot);
  });

  it('handles fractional or negative edge inputs deterministically', () => {
    const badges = evaluateRunBadges({
      treesFelled: 4.9,
      apologiesYelled: -2,
      bigAirCount: 0.5,
      buildingsSmashed: 1.99,
      apologiesOwed: 0,
      maxStars: 1,
    });
    expect(badges.every((b) => !b.earned)).toBe(true);
  });
});
