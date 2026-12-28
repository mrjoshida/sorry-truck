import { describe, expect, it } from 'vitest';
import {
  PHOTO_FILTERS,
  getBroadcastLookLabel,
  getBroadcastLookShortLabel,
  isValidPhotoFilter,
  nextBroadcastLook,
} from '../src/ui/PhotoMode';
import { ColorGradePass } from '../src/render/ColorGradePass';

describe('Broadcast live look shaders', () => {
  it('cycles through all 7 broadcast looks in order and wraps back to dusk', () => {
    let cur = PHOTO_FILTERS[0].id;
    const seen = [cur];
    for (let i = 0; i < PHOTO_FILTERS.length - 1; i++) {
      cur = nextBroadcastLook(cur);
      seen.push(cur);
    }
    expect(seen).toEqual(['dusk', 'vhs', 'noir', 'clean', 'comic', 'flir', 'crt']);
    expect(nextBroadcastLook(cur)).toBe('dusk');
    expect(getBroadcastLookShortLabel('comic')).toBe('COMIC');
    expect(getBroadcastLookLabel('flir')).toBe('FLIR CH.04');
    expect(isValidPhotoFilter('crt')).toBe(true);
    expect(isValidPhotoFilter('bogus')).toBe(false);
  });

  it('keeps ColorGradePass GLSL shader Metal-safe with clamped pow() and safeRgb()', () => {
    const pass = new ColorGradePass();
    const frag = pass.material.fragmentShader;
    expect(frag).toContain('COMIC INK');
    expect(frag).toContain('FLIR CH.04');
    expect(frag).toContain('ARCADE CRT');
    expect(frag).toContain('ign(');
    expect(frag).toContain('hiOver');
    // Every pow() call must guard its base with max(1e-4, ...)
    const powMatches = frag.match(/pow\([^)]+\)/g) ?? [];
    expect(powMatches.length).toBeGreaterThan(0);
    for (const m of powMatches) {
      expect(m).toContain('max(1e-4');
    }

    // Every smoothstep(a, b, ...) with numeric literal edges must satisfy a < b (no GLSL ES UB)
    const ssMatches = frag.matchAll(/smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g);
    let ssCount = 0;
    for (const match of ssMatches) {
      ssCount++;
      expect(Number(match[1])).toBeLessThan(Number(match[2]));
    }
    expect(ssCount).toBeGreaterThan(0);
  });
});
