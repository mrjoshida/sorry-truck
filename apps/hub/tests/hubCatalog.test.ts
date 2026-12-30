import { describe, expect, it } from 'vitest';
import { HUB_GAMES } from '../src/games';

describe('Hub game catalog', () => {
  it('defines unique routes for sorry-world and hog-rash with clean copy', () => {
    expect(HUB_GAMES.map((g) => g.id)).toEqual(['sorry-world', 'hog-rash']);
    expect(HUB_GAMES.map((g) => g.href)).toEqual(['/sorry-world/', '/hog-rash/']);
    expect(HUB_GAMES.map((g) => g.title)).toEqual(['Sorry World', 'Hog Rash']);

    for (const g of HUB_GAMES) {
      for (const text of [g.title, g.previewAlt]) {
        expect(text).not.toMatch(/[\u2013\u2014]/);
        expect(text).not.toContain(' - ');
      }
    }
  });
});
