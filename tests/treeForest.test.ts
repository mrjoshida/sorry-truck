import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  TARGET_TREE_COUNT,
  TREE_CULL_DIST_SQ,
  TREE_FELL_SPEED,
  TREE_REGROW_DELAY,
  TREE_REGROW_MIN_GC_DIST,
  TREE_SPECIES_SPECS,
  TreeForest,
  canTreeRegrow,
  classifyTreeImpact,
  generateTreePlacements,
  getTreeHitSpec,
  isExcludedTreeSpot,
  type TreeHitEvent,
} from '../src/world/TreeForest';
import { greatCircleDistance, surfaceBasis, surfacePoint } from '../src/world/PlanetMath';

describe('TreeForest pure helpers & placement', () => {
  it('classifies tree impacts across none, slow bump, and high-speed timber felling', () => {
    const r = 2.75;
    // Outside radius -> no impact regardless of speed
    expect(classifyTreeImpact(0, r, r * r)).toBe('none');
    expect(classifyTreeImpact(25, r, (r + 0.2) * (r + 0.2))).toBe('none');
    expect(classifyTreeImpact(Number.NaN, r, 1)).toBe('none');

    // Inside radius below 11 m/s -> soft trunk resistance / shudder
    expect(classifyTreeImpact(0, r, 1.0)).toBe('slow');
    expect(classifyTreeImpact(TREE_FELL_SPEED - 0.01, r, 2.0 * 2.0)).toBe('slow');

    // Inside radius at or above 11 m/s -> TIMBER felling
    expect(classifyTreeImpact(TREE_FELL_SPEED, r, 2.0 * 2.0)).toBe('fell');
    expect(classifyTreeImpact(28, r, 0)).toBe('fell');
  });

  it('enforces 18s regrowth timer AND > 75m great-circle distance', () => {
    expect(canTreeRegrow(TREE_REGROW_DELAY - 0.1, 120)).toBe(false);
    expect(canTreeRegrow(TREE_REGROW_DELAY, TREE_REGROW_MIN_GC_DIST)).toBe(false);
    expect(canTreeRegrow(TREE_REGROW_DELAY, TREE_REGROW_MIN_GC_DIST + 0.1)).toBe(true);
    expect(canTreeRegrow(25, 140)).toBe(true);
  });

  it('returns exact dollars and celebratory labels per species', () => {
    expect(getTreeHitSpec('oak', true)).toEqual({ dollars: 2500, label: 'TIMBER!!' });
    expect(getTreeHitSpec('pine', true)).toEqual({ dollars: 3200, label: 'PINE CRUSHED!' });
    expect(getTreeHitSpec('birch', true)).toEqual({ dollars: 2800, label: 'BIRCH SNAPPED!' });

    for (const sp of ['oak', 'pine', 'birch'] as const) {
      expect(getTreeHitSpec(sp, false).dollars).toBe(0);
      expect(TREE_SPECIES_SPECS[sp].trunkRadius).toBeGreaterThan(0.4);
    }
  });

  it('excludes roads, gas station, repair bays, ramps, and billboards', () => {
    expect(isExcludedTreeSpot(0.0, 0.5)).toBe(true); // equatorial road
    expect(isExcludedTreeSpot(0.5, 0.05)).toBe(true); // polar road
    expect(isExcludedTreeSpot(0.16, 0.62)).toBe(true); // primary gas station
    expect(isExcludedTreeSpot(0.082, 2.95)).toBe(true); // repair bay 1
    expect(isExcludedTreeSpot(-0.082, -0.35)).toBe(true); // repair bay 2
    expect(isExcludedTreeSpot(-0.032, -0.58)).toBe(true); // ramp 1
    expect(isExcludedTreeSpot(0.032, 1.92)).toBe(true); // ramp 2
    expect(isExcludedTreeSpot(0.14, -2.25)).toBe(true); // billboard
    expect(isExcludedTreeSpot(0.95, 1.45)).toBe(false); // open countryside
  });

  it('generates 240 balanced PNW 3-species trees with restored 104m horizon culling and Harbor Bay clear', () => {
    expect(TARGET_TREE_COUNT).toBe(240);
    expect(TREE_CULL_DIST_SQ).toBe(104 * 104);
    expect(isExcludedTreeSpot(-0.62, -1.04)).toBe(true); // Harbor Bay center water

    const placements = generateTreePlacements(0.62);
    expect(placements.length).toBe(TARGET_TREE_COUNT);

    const counts = { oak: 0, pine: 0, birch: 0 };
    let plazaOaks = 0;
    for (const p of placements) {
      expect(isExcludedTreeSpot(p.lat, p.lon, 0.62)).toBe(false);
      counts[p.species]++;
      if (p.inPlaza && p.species === 'oak' && p.lon < -1.85 && p.lon > -2.65) {
        plazaOaks++;
      }
    }

    expect(counts.oak).toBeGreaterThanOrEqual(50);
    expect(counts.pine).toBeGreaterThanOrEqual(60);
    expect(counts.birch).toBeGreaterThanOrEqual(50);
    expect(plazaOaks).toBe(12);

    // Ensure scattered trees never stack trunks on top of one another
    const scattered = placements.filter((p) => !p.inPlaza);
    for (let i = 0; i < scattered.length; i++) {
      const pi = surfacePoint(scattered[i].lat, scattered[i].lon, 0);
      for (let j = i + 1; j < scattered.length; j++) {
        const pj = surfacePoint(scattered[j].lat, scattered[j].lon, 0);
        expect(greatCircleDistance(pi, pj)).toBeGreaterThan(9.5);
      }
    }
  });
});

describe('TreeForest runtime lifecycle (headless Three.js)', () => {
  it('shares geometries/materials, resists slow bumps, fells at high speed, and resets cleanly', () => {
    const scene = new THREE.Scene();
    const forest = new TreeForest(scene, 0.62);
    expect(forest.treeCount).toBe(TARGET_TREE_COUNT);
    expect(forest.group.children.length).toBe(8); // 1 stump + 3x2 species layers + 1 Points burst

    const uniqueGeos = new Set<THREE.BufferGeometry>();
    const uniqueMats = new Set<THREE.Material>();
    for (const child of forest.group.children) {
      if (child instanceof THREE.Mesh || child instanceof THREE.Points) {
        uniqueGeos.add(child.geometry);
        uniqueMats.add(child.material as THREE.Material);
      }
    }
    expect(uniqueGeos.size).toBe(8);
    expect(uniqueMats.size).toBe(6);

    // Ensure PNW Douglas Fir foliage stays rich evergreen rather than bleached white
    const pineFoliage = forest.group.children[4] as THREE.InstancedMesh;
    const pineColors = pineFoliage.geometry.getAttribute('color') as THREE.BufferAttribute;
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let paleCount = 0;
    for (let i = 0; i < pineColors.count; i++) {
      const r = pineColors.getX(i);
      const g = pineColors.getY(i);
      const b = pineColors.getZ(i);
      rSum += r;
      gSum += g;
      bSum += b;
      if (r > 0.25 && g > 0.25 && b > 0.25) paleCount++;
    }
    expect(gSum).toBeGreaterThan(rSum * 2.0);
    expect(gSum).toBeGreaterThan(bSum * 1.6);
    expect(paleCount / pineColors.count).toBeLessThan(0.15);

    // Verify Copper Maple (oak) & Golden Aspen (birch) twilight palette hues
    expect(TREE_SPECIES_SPECS.oak.leafColors).toContain(0xb84a24);
    expect(TREE_SPECIES_SPECS.oak.leafColors).toContain(0xd4692a);
    expect(TREE_SPECIES_SPECS.pine.leafColors).toContain(0x1a3d2b);
    expect(TREE_SPECIES_SPECS.pine.leafColors).toContain(0x245238);
    expect(TREE_SPECIES_SPECS.birch.leafColors).toContain(0xd99b2c);

    const placements = generateTreePlacements(0.62);
    const oak = placements.find((p) => p.species === 'oak')!;
    const oakPos = surfacePoint(oak.lat, oak.lon, 0);
    const basis = surfaceBasis(oakPos, new THREE.Vector3(0, 1, 0));

    // Low-speed bump (< 11 m/s): returns soft pushOut + fires felled=false with $0
    const slowVel = basis.forward.clone().multiplyScalar(5.0);
    const slowHits: TreeHitEvent[] = [];
    const slowRes = forest.update(0.016, oakPos, slowVel, 0.2, (ev) => {
      slowHits.push({ ...ev, pos: ev.pos.clone(), up: ev.up.clone() });
    });
    expect(slowRes.pushOut).not.toBeNull();
    expect(slowRes.slowImpactSpeed).toBeCloseTo(5.0, 4);
    expect(slowHits.length).toBe(1);
    expect(slowHits[0].felled).toBe(false);
    expect(slowHits[0].dollars).toBe(0);

    // High-speed hit (>= 11 m/s): TIMBER! Fells cleanly & awards $2,500
    const fastVel = basis.forward.clone().multiplyScalar(18.0);
    const fastHits: TreeHitEvent[] = [];
    const fastRes = forest.update(0.016, oakPos, fastVel, 0.2, (ev) => {
      fastHits.push({ ...ev, pos: ev.pos.clone(), up: ev.up.clone() });
    });
    expect(fastRes.pushOut).toBeNull();
    expect(fastHits.length).toBe(1);
    expect(fastHits[0].felled).toBe(true);
    expect(fastHits[0].dollars).toBe(2500);
    expect(fastHits[0].label).toBe('TIMBER!!');

    // Step falling frames cleanly with no NaN
    for (let f = 0; f < 10; f++) {
      forest.update(0.016, oakPos, new THREE.Vector3(), 0.2, () => {});
    }

    // Visibility toggle + full reset restores the felled tree for a second impact
    forest.setVisible(false);
    expect(forest.group.visible).toBe(false);
    forest.setVisible(true);
    expect(forest.group.visible).toBe(true);

    forest.resetAll();
    const afterResetHits: TreeHitEvent[] = [];
    forest.update(0.016, oakPos, fastVel, 0.2, (ev) => {
      afterResetHits.push({ ...ev, pos: ev.pos.clone(), up: ev.up.clone() });
    });
    expect(afterResetHits.length).toBe(1);
    expect(afterResetHits[0].felled).toBe(true);

    // Fell > 14 trees in sequence to confirm cap enforcement does not throw
    let totalFelled = 1;
    for (const p of placements.slice(0, 20)) {
      const pos = surfacePoint(p.lat, p.lon, 0);
      forest.update(0.016, pos, fastVel, 0.2, (ev) => {
        if (ev.felled) totalFelled++;
      });
    }
    expect(totalFelled).toBeGreaterThanOrEqual(15);
  });
});
