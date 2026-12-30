import { describe, expect, it } from 'vitest';
import {
  BIOME_LENGTH,
  CHUNK_LENGTH,
  generateChunkFeatures,
  roadToWorld,
  sampleRoad,
} from '../src/world/HighwaySpline';

describe('HighwaySpline', () => {
  it('samples finite continuous road curves with bounded banking across 10 km', () => {
    let prev = sampleRoad(0);
    for (let s = 10; s <= 10_000; s += 10) {
      const cur = sampleRoad(s);
      expect(Number.isFinite(cur.centerX)).toBe(true);
      expect(Number.isFinite(cur.elevationY)).toBe(true);
      expect(Number.isFinite(cur.bankRad)).toBe(true);
      expect(Number.isFinite(cur.verticalCurvature)).toBe(true);
      expect(Math.abs(cur.bankRad)).toBeLessThanOrEqual(0.141);
      expect(Math.abs(cur.centerX - prev.centerX)).toBeLessThan(12);
      expect(Math.abs(cur.elevationY - prev.elevationY)).toBeLessThan(6);
      const wp = roadToWorld(s, 2.0, 0.5);
      expect(wp.z).toBe(-s);
      expect(Number.isFinite(wp.x) && Number.isFinite(wp.y)).toBe(true);
      prev = cur;
    }
    expect(Math.abs(sampleRoad(700).headingRad)).toBeGreaterThan(0.08);
    expect(Math.abs(sampleRoad(700).verticalCurvature)).toBeGreaterThan(0);
  });

  it('rotates biomes gorge -> desert -> coast -> gorge with smooth blend ramp', () => {
    expect(sampleRoad(100).biome).toBe('gorge');
    expect(sampleRoad(BIOME_LENGTH + 100).biome).toBe('desert');
    expect(sampleRoad(BIOME_LENGTH * 2 + 100).biome).toBe('coast');
    expect(sampleRoad(BIOME_LENGTH * 3 + 100).biome).toBe('gorge');

    const transition = sampleRoad(BIOME_LENGTH - 20);
    expect(transition.biome).toBe('gorge');
    expect(transition.nextBiome).toBe('desert');
    expect(transition.biomeBlend).toBeGreaterThan(0);
    expect(transition.biomeBlend).toBeLessThanOrEqual(1);
  });

  it('enforces biome prop purity and keeps intro chunks clear of road hazards', () => {
    const intro0 = generateChunkFeatures(0);
    const intro1 = generateChunkFeatures(1);
    expect(intro0.hazards).toHaveLength(0);
    expect(intro1.hazards).toHaveLength(0);

    for (let idx = 0; idx < 60; idx++) {
      const f = generateChunkFeatures(idx);
      const roots = new Set(f.props.map((p) => p.root));
      if (f.biome === 'desert') {
        expect(roots.has('Prop_DouglasFir'), `chunk ${idx} desert had fir`).toBe(false);
        expect(roots.has('Prop_RedRockMesa'), `chunk ${idx} desert missing mesa`).toBe(true);
      } else {
        expect(roots.has('Prop_RedRockMesa'), `chunk ${idx} ${f.biome} had mesa`).toBe(false);
        expect(roots.has('Prop_DouglasFir'), `chunk ${idx} ${f.biome} missing fir`).toBe(true);
      }
      for (const p of f.props) {
        if (p.root === 'Prop_StuntRamp') {
          expect(p.yawOffset).toBeCloseTo(Math.PI, 4);
        }
        expect(p.s).toBeGreaterThanOrEqual(idx * CHUNK_LENGTH);
      }
    }
  });
});
