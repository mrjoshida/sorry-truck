import { describe, expect, it } from 'vitest';
import { HOG_RASH_BIKES, HOG_RASH_WEAPONS } from '../src/meta';

describe('Hog Rash staging catalog', () => {
  it('defines 3 distinct bikes and 6 melee weapons with clean copy', () => {
    expect(HOG_RASH_BIKES.map((b) => b.id)).toEqual(['the-pack', 'pit-viper', 'sorrry-hog']);
    expect(HOG_RASH_WEAPONS.length).toBeGreaterThanOrEqual(6);

    for (const b of HOG_RASH_BIKES) {
      for (const s of [b.name, b.style, b.note]) {
        expect(s).not.toMatch(/[\u2013\u2014]/);
        expect(s).not.toContain(' - ');
      }
    }
    for (const w of HOG_RASH_WEAPONS) {
      for (const s of [w.name, w.role]) {
        expect(s).not.toMatch(/[\u2013\u2014]/);
        expect(s).not.toContain(' - ');
      }
    }
  });
});
