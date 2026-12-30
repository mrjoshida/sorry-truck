import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = fileURLToPath(new URL('..', import.meta.url));
import {
  PHOTO_FILTERS,
  PHOTO_FILTER_INDEX,
  getBroadcastLookLabel,
  getBroadcastLookShortLabel,
  isValidPhotoFilter,
  nextBroadcastLook,
} from '../src/ui/PhotoMode';
import { ColorGradePass } from '@sorry-truck/shared/render/ColorGradePass';

function assertAscendingSmoothstepLiterals(source: string, label: string): number {
  const ssMatches = source.matchAll(/smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g);
  let count = 0;
  for (const match of ssMatches) {
    count++;
    expect(Number(match[1]), `${label}: smoothstep(${match[1]}, ${match[2]})`).toBeLessThan(
      Number(match[2]),
    );
  }
  return count;
}

describe('Broadcast live look shaders', () => {
  it('cycles through all 8 broadcast looks in order and wraps back to dusk', () => {
    let cur = PHOTO_FILTERS[0].id;
    const seen = [cur];
    for (let i = 0; i < PHOTO_FILTERS.length - 1; i++) {
      cur = nextBroadcastLook(cur);
      seen.push(cur);
    }
    expect(seen).toEqual(['dusk', 'vhs', 'noir', 'clean', 'comic', 'flir', 'crt', 'dashcam']);
    expect(nextBroadcastLook(cur)).toBe('dusk');
    expect(getBroadcastLookShortLabel('comic')).toBe('COMIC');
    expect(getBroadcastLookLabel('flir')).toBe('FLIR THERMAL');
    expect(getBroadcastLookLabel('dashcam')).toBe('DASHCAM 98');
    expect(isValidPhotoFilter('crt')).toBe(true);
    expect(isValidPhotoFilter('dashcam')).toBe(true);
    expect(isValidPhotoFilter('bogus')).toBe(false);
  });

  it('keeps ColorGradePass, SceneRenderer, and PlanetBuilder GLSL shaders Metal-safe', () => {
    const pass = new ColorGradePass();
    const frag = pass.material.fragmentShader;
    expect(frag).toContain('COMIC INK');
    expect(frag).toContain('FLIR THERMAL');
    expect(frag).toContain('ARCADE CRT');
    expect(frag).toContain('DASHCAM 98');
    expect(frag).toContain('uRain');
    expect(frag).toContain('uFog');
    expect(frag).toContain('uNight');
    expect(frag).toContain('ign(');
    expect(frag).toContain('hiOver');
    // Every pow() call must guard its base with max(1e-4, ...)
    const powMatches = frag.match(/pow\([^)]+\)/g) ?? [];
    expect(powMatches.length).toBeGreaterThan(0);
    for (const m of powMatches) {
      expect(m).toContain('max(1e-4');
    }

    // Every smoothstep(a, b, ...) with numeric literal edges must satisfy a < b (no GLSL ES UB)
    expect(assertAscendingSmoothstepLiterals(frag, 'ColorGradePass')).toBeGreaterThan(0);

    const sceneSrc = readFileSync(join(APP_ROOT, 'src/render/SceneRenderer.ts'), 'utf8');
    const planetSrc = readFileSync(join(APP_ROOT, 'src/world/PlanetBuilder.ts'), 'utf8');
    expect(assertAscendingSmoothstepLiterals(sceneSrc, 'SceneRenderer')).toBeGreaterThan(0);
    expect(assertAscendingSmoothstepLiterals(planetSrc, 'PlanetBuilder')).toBeGreaterThan(0);
    expect(planetSrc).toContain('triSlabJoint');
    expect(planetSrc).toContain('pIsConcrete');
  });

  it('exposes all 8 unique render styles on the title screen from PHOTO_FILTERS', () => {
    const ids = new Set<string>();
    const indices = new Set<number>();
    for (const f of PHOTO_FILTERS) {
      expect(ids.has(f.id)).toBe(false);
      expect(indices.has(f.index)).toBe(false);
      expect(PHOTO_FILTER_INDEX[f.id]).toBe(f.index);
      ids.add(f.id);
      indices.add(f.index);
    }
    expect(PHOTO_FILTERS).toHaveLength(8);

    const hudSrc = readFileSync(join(APP_ROOT, 'src/ui/HudOverlay.ts'), 'utf8');
    expect(hudSrc).toContain('PHOTO_FILTERS.map(');
    expect(hudSrc).toContain('id="btn-look-${f.id}"');
    expect(hudSrc).toContain('onSelectLook');
  });
});
