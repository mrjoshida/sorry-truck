import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { populateSmallEarth } from '../src/world/DistrictSpawner';
import { PropPhysicsPool } from '../src/world/PropPhysicsPool';
import {
  PLANET_RADIUS,
  surfacePoint,
  surfaceTransformMatrix,
} from '../src/world/PlanetMath';
import {
  ROUNDABOUT_INNER_RADIUS,
  getRoundaboutCenters,
  getScenicBeltwayPoint,
  isNearRoad,
  isOrientedFootprintClearOfRoads,
  sampleRoadAtUnit,
} from '../src/world/RoadNetwork';

const FOOTPRINT_OFFSETS_13: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
  [-0.5, -0.5],
  [0.5, -0.5],
  [-0.5, 0.5],
  [0.5, 0.5],
];

function makeMockRapier(): { world: RAPIER.World; rapier: typeof RAPIER } {
  const world = {
    createRigidBody: () => ({
      setTranslation() {},
      setRotation() {},
    }),
    createCollider: () => ({
      setEnabled() {},
    }),
    removeRigidBody: () => {},
  } as unknown as RAPIER.World;

  const rapier = {
    RigidBodyDesc: {
      fixed: () => ({
        setTranslation() {
          return this;
        },
        setRotation() {
          return this;
        },
      }),
      dynamic: () => ({
        setTranslation() {
          return this;
        },
        setRotation() {
          return this;
        },
        setLinearDamping() {
          return this;
        },
        setAngularDamping() {
          return this;
        },
      }),
    },
    ColliderDesc: {
      cuboid: () => ({
        setRestitution() {
          return this;
        },
      }),
      ball: () => ({
        setDensity() {
          return this;
        },
        setRestitution() {
          return this;
        },
      }),
    },
  } as unknown as typeof RAPIER;

  return { world, rapier };
}

function makeFakeCanvas() {
  const grad = { addColorStop() {} };
  const ctx = new Proxy(
    {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 0,
      textAlign: '',
      textBaseline: '',
      lineJoin: '',
      font: '',
      createLinearGradient: () => grad,
      createRadialGradient: () => grad,
    } as Record<string, unknown>,
    {
      get(target, prop: string) {
        if (prop in target) return target[prop];
        return () => {};
      },
    },
  );
  return {
    width: 0,
    height: 0,
    getContext: () => ctx,
  };
}

describe('roadClearance P0 regression', () => {
  const prevDocument = globalThis.document;

  beforeEach(() => {
    (globalThis as unknown as { document: unknown }).document = {
      createElement: () => makeFakeCanvas(),
    };
  });

  afterEach(() => {
    if (prevDocument === undefined) {
      delete (globalThis as unknown as { document?: unknown }).document;
    } else {
      (globalThis as unknown as { document: Document }).document = prevDocument;
    }
  });

  it('catches large marginMeters checks near meandering scenic beltways (SCENIC_MAX_DOT fix)', () => {
    for (let b = 0; b < 2; b++) {
      const center = getScenicBeltwayPoint(b, 0.92);
      const next = getScenicBeltwayPoint(b, 0.94);
      const tangent = next.clone().sub(center).normalize();
      const perp = center.clone().cross(tangent).normalize();

      // Step 15.5m perpendicularly off asphalt centerline (outside 5.8 + 1.5 shoulder and old SCENIC_MAX_DOT ~13.8m)
      const angleRad = 15.5 / PLANET_RADIUS;
      const offsetPt = center
        .clone()
        .multiplyScalar(Math.cos(angleRad))
        .addScaledVector(perp, Math.sin(angleRad))
        .normalize();
      const lat = Math.asin(THREE.MathUtils.clamp(offsetPt.y, -1, 1));
      const lon = Math.atan2(offsetPt.z, offsetPt.x);

      // Should NOT be on asphalt itself, MUST be caught by isNearRoad(..., 12)
      expect(sampleRoadAtUnit(offsetPt.x, offsetPt.y, offsetPt.z).onRoad).toBe(false);
      expect(isNearRoad(lat, lon, 12)).toBe(true);
    }

    // Center of Downtown on Equatorial Highway is blocked; far north meadow is clear
    expect(isOrientedFootprintClearOfRoads(0, 1.5, 0, 4, 4, 2.2)).toBe(false);
    expect(isOrientedFootprintClearOfRoads(1.15, 0.2, 0, 4, 4, 2.2)).toBe(true);
  });

  it('keeps ALL 13 OBB footprint points of every building, barn, water tower, and lighthouse off roads and shoulders', () => {
    const scene = new THREE.Scene();
    const { world, rapier } = makeMockRapier();
    const props = new PropPhysicsPool(world, rapier);
    const handle = populateSmallEarth(scene, world, rapier, props);

    const roundaboutCenters = getRoundaboutCenters();
    const bridgeOrigin = surfacePoint(0, -0.78, 0);
    const bridgeMat = surfaceTransformMatrix(0, -0.78, Math.PI / 2, 0);
    const bridgeRight = new THREE.Vector3().setFromMatrixColumn(bridgeMat, 0).normalize();
    const bridgePierA = bridgeOrigin.clone().addScaledVector(bridgeRight, -12.5).normalize().multiplyScalar(PLANET_RADIUS);
    const bridgePierB = bridgeOrigin.clone().addScaledVector(bridgeRight, 12.5).normalize().multiplyScalar(PLANET_RADIUS);

    const violations: string[] = [];
    let checkedStructures = 0;
    let archCount = 0;
    let staticCount = 0;
    let monumentCount = 0;
    let pierCount = 0;

    for (let i = 0; i < handle.buildings.length; i++) {
      const b = handle.buildings[i];
      const baseUnit = b.pos.clone().normalize();
      const baseSurface = baseUnit.clone().multiplyScalar(PLANET_RADIUS);

      // Exclude the 4 roundabout inner center monuments
      const isRoundaboutMonument = roundaboutCenters.some(
        (c) => baseUnit.distanceTo(c) * PLANET_RADIUS < ROUNDABOUT_INNER_RADIUS,
      );
      if (isRoundaboutMonument) {
        monumentCount++;
        continue;
      }

      // Exclude the 2 overhead suspension bridge side piers outside Equatorial Highway
      const isBridgePier =
        baseSurface.distanceTo(bridgePierA) < 3.0 || baseSurface.distanceTo(bridgePierB) < 3.0;
      if (isBridgePier) {
        pierCount++;
        continue;
      }

      checkedStructures++;
      if (b.buildingId !== undefined) archCount++;
      else staticCount++;

      for (const [fx, fz] of FOOTPRINT_OFFSETS_13) {
        const ptUnit = baseSurface
          .clone()
          .addScaledVector(b.right, fx * b.hx)
          .addScaledVector(b.forward, -fz * b.hz)
          .normalize();
        const s = sampleRoadAtUnit(ptUnit.x, ptUnit.y, ptUnit.z);
        if (s.onRoad || s.isShoulder || s.isRoundabout) {
          const lat = Math.asin(THREE.MathUtils.clamp(ptUnit.y, -1, 1));
          const lon = Math.atan2(ptUnit.z, ptUnit.x);
          violations.push(
            `building[${i}] (id=${b.buildingId ?? 'static'}, hx=${b.hx}, hz=${b.hz}) pt(${fx},${fz}) lat=${lat.toFixed(3)} lon=${lon.toFixed(3)} roadId=${s.roadId} onRoad=${s.onRoad} shoulder=${s.isShoulder} rb=${s.isRoundabout}`,
          );
          break;
        }
      }

      // Also verify attached barn silo at local (+6.2, -2.2) radius 2.1m stays clear of roads
      if (b.buildingId === undefined && Math.abs(b.hx - 4.5) < 0.05 && Math.abs(b.hz - 5.5) < 0.05) {
        for (const [dx, dz] of [[6.2, -2.2], [8.3, -2.2], [4.1, -2.2], [6.2, -4.3], [6.2, -0.1]]) {
          const ptUnit = baseSurface
            .clone()
            .addScaledVector(b.right, dx)
            .addScaledVector(b.forward, -dz)
            .normalize();
          const s = sampleRoadAtUnit(ptUnit.x, ptUnit.y, ptUnit.z);
          if (s.onRoad || s.isShoulder || s.isRoundabout) {
            violations.push(`barnSilo[${i}] offset(${dx},${dz}) roadId=${s.roadId} onRoad=${s.onRoad} shoulder=${s.isShoulder}`);
            break;
          }
        }
      }
    }

    console.info(
      `[roadClearance] total=${handle.buildings.length} checked=${checkedStructures} (architect=${archCount}, static=${staticCount}) monuments=${monumentCount} piers=${pierCount} lamps=${handle.streetlampPositions.length}`,
    );
    expect(violations).toEqual([]);
    expect(checkedStructures).toBeGreaterThanOrEqual(45);
    expect(handle.buildings.length).toBeGreaterThanOrEqual(45);
  });
});
