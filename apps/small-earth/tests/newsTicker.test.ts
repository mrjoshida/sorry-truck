import { describe, expect, it } from 'vitest';
import { pickHeadline, type NewsEventKind } from '../src/ui/NewsTicker';

const ALL_KINDS: NewsEventKind[] = [
  'tree',
  'building',
  'cruiser',
  'gaspump',
  'canopy',
  'powerup',
  'repair',
  'bigair',
  'stunt',
  'horn',
  'star',
  'busted',
];

describe('NewsTicker pickHeadline', () => {
  it('returns crisp uppercase headlines with zero em/en/spaced-hyphen dashes for every kind and seed', () => {
    for (const kind of ALL_KINDS) {
      for (let seed = 0; seed < 8; seed++) {
        for (const count of [undefined, 0, 1, 4, 8, Number.NaN]) {
          const line = pickHeadline(kind, count, seed);
          expect(line.length).toBeGreaterThan(15);
          expect(line.length).toBeLessThanOrEqual(48);
          expect(line).toBe(line.toUpperCase());
          expect(line).not.toContain('\u2014'); // no em dash
          expect(line).not.toContain('\u2013'); // no en dash
          expect(line).not.toContain(' - '); // no spaced ASCII hyphen parenthetical
          expect(line).not.toMatch(/CH\.?0?4/i);
        }
      }
    }
  });

  it('cycles deterministically across multiple unique variants per event kind', () => {
    const shortKinds = new Set<NewsEventKind>(['canopy', 'powerup', 'stunt']);
    for (const kind of ALL_KINDS) {
      const seen = new Set<string>();
      for (let seed = 0; seed < 4; seed++) {
        seen.add(pickHeadline(kind, 5, seed));
      }
      expect(seen.size).toBeGreaterThanOrEqual(shortKinds.has(kind) ? 2 : 4);
    }
  });

  it('interpolates counts cleanly with proper singular and plural grammar', () => {
    expect(pickHeadline('tree', 1, 0)).toContain('1 TREE');
    expect(pickHeadline('tree', 1, 0)).not.toContain('1 TREES');
    expect(pickHeadline('tree', 8, 0)).toContain('8 TREES');

    expect(pickHeadline('cruiser', 1, 0)).toContain('1 CRUISER');
    expect(pickHeadline('cruiser', 4, 0)).toContain('4 CRUISERS');

    expect(pickHeadline('star', 4, 0)).toContain('NEWS CHOPPER');
    expect(pickHeadline('star', 2, 0)).toContain('WANTED LEVEL HITS 2');
    expect(pickHeadline('star', 5, 1)).toContain('FIVE-STAR ALERT');
  });

  it('falls back gracefully for missing or invalid counts and negative seeds', () => {
    const a = pickHeadline('tree', -5, -1);
    expect(a.length).toBeGreaterThan(10);
    expect(pickHeadline('horn', undefined, 0)).toContain('140 DECIBELS');
  });
});
