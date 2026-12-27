import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import {
  BUILDING_COLLAPSE_DURATION,
  BUILDING_COLLAPSE_TILT_RAD,
  BUILDING_DEBRIS_FLOOR_RADIUS,
  BUILDING_DEBRIS_POOL_SIZE,
  BUILDING_IMPACT_COOLDOWN,
  BUILDING_MAX_STAGE,
  BUILDING_MIN_IMPACT_SPEED,
  BUILDING_SHUDDER_DURATION,
  BUILDING_STAGE2_TILT_RAD,
  BUILDING_VISIBILITY_DIST,
  BuildingArchitect,
  evaluateBuildingStageImpact,
  selectFacadeFace,
  stepSphericalDebris,
} from '../src/world/BuildingArchitect';
import { PLANET_RADIUS, surfacePoint } from '../src/world/PlanetMath';

interface MockBody {
  id: number;
  pos: { x: number; y: number; z: number };
  setTranslation: ReturnType<typeof vi.fn>;
}

interface MockCollider {
  id: number;
  hx: number;
  hy: number;
  hz: number;
  enabled: boolean;
  setEnabled: ReturnType<typeof vi.fn>;
}

function createMockRapier() {
  const createdBodies: MockBody[] = [];
  const createdColliders: MockCollider[] = [];

  const rapierMock = {
    RigidBodyDesc: {
      fixed: () => {
        const desc = {
          pos: { x: 0, y: 0, z: 0 },
          rot: { x: 0, y: 0, z: 0, w: 1 },
          setTranslation(x: number, y: number, z: number) {
            desc.pos = { x, y, z };
            return desc;
          },
          setRotation(q: { x: number; y: number; z: number; w: number }) {
            desc.rot = q;
            return desc;
          },
        };
        return desc;
      },
    },
    ColliderDesc: {
      cuboid: (hx: number, hy: number, hz: number) => {
        const desc = {
          hx,
          hy,
          hz,
          restitution: 0,
          setRestitution(r: number) {
            desc.restitution = r;
            return desc;
          },
        };
        return desc;
      },
    },
  } as unknown as typeof RAPIER;

  const worldMock = {
    createRigidBody: vi.fn((desc: { pos: { x: number; y: number; z: number } }) => {
      const body: MockBody = {
        id: createdBodies.length,
        pos: { ...desc.pos },
        setTranslation: vi.fn((t: { x: number; y: number; z: number }) => {
          body.pos = { ...t };
        }),
      };
      createdBodies.push(body);
      return body;
    }),
    createCollider: vi.fn((desc: { hx: number; hy: number; hz: number }) => {
      const col: MockCollider = {
        id: createdColliders.length,
        hx: desc.hx,
        hy: desc.hy,
        hz: desc.hz,
        enabled: true,
        setEnabled: vi.fn((enabled: boolean) => {
          col.enabled = enabled;
        }),
      };
      createdColliders.push(col);
      return col;
    }),
  } as unknown as RAPIER.World;

  return { rapierMock, worldMock, createdBodies, createdColliders };
}

function countVisibleMeshes(group: THREE.Object3D): number {
  let count = 0;
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.visible) count++;
  });
  return count;
}

describe('evaluateBuildingStageImpact', () => {
  it('uses Wave 4 constants for 3-stage demolition, debris pool 320, and 108m visibility', () => {
    expect(BUILDING_MAX_STAGE).toBe(3);
    expect(BUILDING_DEBRIS_POOL_SIZE).toBe(320);
    expect(BUILDING_VISIBILITY_DIST).toBe(108);
  });

  it('rejects impacts below minimum speed threshold or NaN', () => {
    expect(evaluateBuildingStageImpact(0, 0, BUILDING_MIN_IMPACT_SPEED - 0.1).triggered).toBe(false);
    expect(evaluateBuildingStageImpact(0, 0, Number.NaN).triggered).toBe(false);
  });

  it('rejects impacts while per-building cooldown is active', () => {
    expect(evaluateBuildingStageImpact(0, 0.01, 20).triggered).toBe(false);
    expect(evaluateBuildingStageImpact(1, 2.5, 30).triggered).toBe(false);
    expect(evaluateBuildingStageImpact(2, 0.5, 35).triggered).toBe(false);
  });

  it('transitions stage 0 -> 1 with storefront smash payout, 24+ debris, and ticker headline', () => {
    const res = evaluateBuildingStageImpact(0, 0, BUILDING_MIN_IMPACT_SPEED);
    expect(res.triggered).toBe(true);
    expect(res.nextStage).toBe(1);
    expect(res.dollars).toBe(6500);
    expect(res.label).toBe('STOREFRONT SMASHED!');
    expect(res.demolished).toBe(false);
    expect(res.debrisCount).toBeGreaterThanOrEqual(24);
    expect(res.headline.length).toBeGreaterThan(0);
    expect(res.headline.length).toBeLessThanOrEqual(44);
  });

  it('transitions stage 1 -> 2 with facade crumble payout, 30+ debris, and ticker headline', () => {
    const res = evaluateBuildingStageImpact(1, 0, 14);
    expect(res.triggered).toBe(true);
    expect(res.nextStage).toBe(2);
    expect(res.dollars).toBe(10000);
    expect(res.label).toBe('FACADE CRUMBLED!');
    expect(res.demolished).toBe(false);
    expect(res.debrisCount).toBeGreaterThanOrEqual(30);
    expect(res.headline.length).toBeGreaterThan(0);
    expect(res.headline.length).toBeLessThanOrEqual(44);
  });

  it('transitions stage 2 -> 3 for demolishable buildings and tall towers with 48+ slabs', () => {
    const flat = evaluateBuildingStageImpact(2, 0, 18, true);
    expect(flat.triggered).toBe(true);
    expect(flat.nextStage).toBe(3);
    expect(flat.dollars).toBe(25000);
    expect(flat.label).toBe('BUILDING DEMOLISHED!!');
    expect(flat.demolished).toBe(true);
    expect(flat.debrisCount).toBeGreaterThanOrEqual(48);
    expect(flat.headline.length).toBeLessThanOrEqual(44);

    const tower = evaluateBuildingStageImpact(2, 0, 18, false);
    expect(tower.triggered).toBe(true);
    expect(tower.nextStage).toBe(3);
    expect(tower.dollars).toBe(22000);
    expect(tower.label).toBe('TOWER PANCAKED!!');
    expect(tower.demolished).toBe(false);
    expect(tower.debrisCount).toBeGreaterThanOrEqual(48);
    expect(tower.headline.length).toBeLessThanOrEqual(44);
  });

  it('stops triggering once building reaches max stage 3', () => {
    const res = evaluateBuildingStageImpact(3, 0, 40, true);
    expect(res.triggered).toBe(false);
    expect(res.nextStage).toBe(3);
    expect(res.debrisCount).toBe(0);
    expect(res.demolished).toBe(false);
  });
});

describe('selectFacadeFace', () => {
  const right = new THREE.Vector3(1, 0, 0);
  const forward = new THREE.Vector3(0, 0, -1);

  it('maps +forward hit normal to local -Z face', () => {
    const face = selectFacadeFace(new THREE.Vector3(0, 0, -1), right, forward, 5, 4);
    expect(face.axis).toBe('z');
    expect(face.sign).toBe(-1);
    expect(face.offsetZ).toBeCloseTo(-4.06, 5);
    expect(face.rotY).toBeCloseTo(Math.PI, 5);
  });

  it('maps -forward hit normal to local +Z face', () => {
    const face = selectFacadeFace(new THREE.Vector3(0, 0, 1), right, forward, 5, 4);
    expect(face.axis).toBe('z');
    expect(face.sign).toBe(1);
    expect(face.offsetZ).toBeCloseTo(4.06, 5);
    expect(face.rotY).toBeCloseTo(0, 5);
  });

  it('maps +right and -right normals to +/-X faces', () => {
    const posX = selectFacadeFace(new THREE.Vector3(1, 0, 0), right, forward, 5, 4);
    expect(posX.axis).toBe('x');
    expect(posX.sign).toBe(1);
    expect(posX.offsetX).toBeCloseTo(5.06, 5);
    expect(posX.rotY).toBeCloseTo(Math.PI / 2, 5);

    const negX = selectFacadeFace(new THREE.Vector3(-1, 0, 0), right, forward, 5, 4);
    expect(negX.axis).toBe('x');
    expect(negX.sign).toBe(-1);
    expect(negX.offsetX).toBeCloseTo(-5.06, 5);
    expect(negX.rotY).toBeCloseTo(-Math.PI / 2, 5);
  });
});

describe('stepSphericalDebris', () => {
  it('applies radial gravity inward and bounces cleanly at PLANET_RADIUS + 0.15', () => {
    const pos = new THREE.Vector3(0, BUILDING_DEBRIS_FLOOR_RADIUS + 0.2, 0);
    const vel = new THREE.Vector3(8, -10, 0);

    const bounced = stepSphericalDebris(pos, vel, 0.05);
    expect(bounced).toBe(true);
    expect(pos.length()).toBeCloseTo(BUILDING_DEBRIS_FLOOR_RADIUS, 4);
    expect(vel.y).toBeGreaterThan(0);
    expect(vel.x).toBeLessThan(8);
  });

  it('pulls high debris inward under spherical gravity without bouncing', () => {
    const pos = new THREE.Vector3(PLANET_RADIUS + 6, 0, 0);
    const vel = new THREE.Vector3(0, 0, 0);

    const bounced = stepSphericalDebris(pos, vel, 0.1);
    expect(bounced).toBe(false);
    expect(vel.x).toBeLessThan(0);
    expect(pos.x).toBeLessThan(PLANET_RADIUS + 6);
  });
});

describe('BuildingArchitect', () => {
  it('compresses all 4 architectural styles to <= 4 visible meshes per building and flags demolishable by height', () => {
    const scene = new THREE.Scene();
    const { rapierMock, worldMock, createdColliders } = createMockRapier();
    const arch = new BuildingArchitect(scene, worldMock, rapierMock);

    expect(arch.drawCallsPerBuilding).toBeLessThanOrEqual(4);
    expect(arch.sharedGeometryCount).toBe(7);

    const ids = [
      arch.spawnDetailedBuilding(0.16, 1.5, 0, 9, 12, 7, 'brick'),
      arch.spawnDetailedBuilding(-0.16, 1.6, 0, 10, 14, 8, 'commercial'),
      arch.spawnDetailedBuilding(0.18, 1.8, 0, 8, 6.5, 7.5, 'slate'),
      arch.spawnDetailedBuilding(0.45, 0.22, 0.2, 6.8, 4.6, 6.4, 'house'),
    ];

    expect(ids).toEqual([0, 1, 2, 3]);
    expect(arch.colliders).toHaveLength(4);
    expect(createdColliders).toHaveLength(4);

    expect(arch.colliders[0].demolishable).toBe(false);
    expect(arch.colliders[1].demolishable).toBe(false);
    expect(arch.colliders[2].demolishable).toBe(true);
    expect(arch.colliders[3].demolishable).toBe(true);
    for (const col of arch.colliders) {
      expect(col.demolished).toBe(false);
    }

    const buildingGroups = scene.children.filter((c): c is THREE.Group => c instanceof THREE.Group);
    expect(buildingGroups).toHaveLength(4);
    for (const group of buildingGroups) {
      expect(countVisibleMeshes(group)).toBeLessThanOrEqual(4);
    }

    // Shared global instanced pools start hidden until shattered/collapsed
    const instanced = scene.children.filter(
      (c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh,
    );
    expect(instanced).toHaveLength(2);
    expect(instanced.every((m) => !m.visible)).toBe(true);
  });

  it('runs 3-stage destruction with shudder, tilt, collapse sink, rubble mound, drive-through collider, and resetAll', () => {
    const scene = new THREE.Scene();
    const { rapierMock, worldMock, createdBodies, createdColliders } = createMockRapier();
    const arch = new BuildingArchitect(scene, worldMock, rapierMock);

    const houseId = arch.spawnDetailedBuilding(0.16, 1.5, 0, 7.2, 5.0, 6.5, 'house');
    const towerId = arch.spawnDetailedBuilding(-0.22, 1.6, 0, 10, 14, 8, 'brick');
    const houseCol = arch.colliders[houseId];
    const towerCol = arch.colliders[towerId];
    const houseBodyOrigPos = { ...createdBodies[houseId].pos };

    const buildingGroups = scene.children.filter((c): c is THREE.Group => c instanceof THREE.Group);
    const houseGroup = buildingGroups[houseId];
    const towerGroup = buildingGroups[towerId];
    const houseBasePos = houseGroup.position.clone();
    const houseBaseQuat = houseGroup.quaternion.clone();
    const towerBasePos = towerGroup.position.clone();

    const hitPos = houseCol.pos.clone();
    const hitNormal = houseCol.forward.clone();

    // Out-of-bounds and slow bumps ignored
    expect(arch.registerImpact(99, hitPos, hitNormal, 20)).toBeNull();
    expect(arch.registerImpact(-1, hitPos, hitNormal, 20)).toBeNull();
    expect(arch.registerImpact(houseId, hitPos, hitNormal, 4.0)).toBeNull();

    // Stage 1: storefront smash + shudder
    const ev1 = arch.registerImpact(houseId, hitPos, hitNormal, 11.0);
    expect(ev1).not.toBeNull();
    expect(ev1!.stage).toBe(1);
    expect(ev1!.dollars).toBe(6500);
    expect(ev1!.demolished).toBe(false);
    expect(ev1!.headline.length).toBeLessThanOrEqual(44);
    expect(arch.activeDebris).toBeGreaterThanOrEqual(24);
    expect(countVisibleMeshes(houseGroup)).toBeLessThanOrEqual(4);

    // Mid-shudder alters transform
    arch.update(BUILDING_SHUDDER_DURATION * 0.25, hitPos);
    expect(houseGroup.quaternion.angleTo(houseBaseQuat)).toBeGreaterThan(0.005);

    // Cooldown blocks immediate second hit
    expect(arch.registerImpact(houseId, hitPos, hitNormal, 25.0)).toBeNull();

    // Advance past cooldown
    const cdSteps = Math.ceil((BUILDING_IMPACT_COOLDOWN + 0.2) / 0.08);
    for (let i = 0; i < cdSteps; i++) arch.update(0.08, hitPos);

    // Stage 2: facade crumbled + ~4 deg tilt
    const ev2 = arch.registerImpact(houseId, hitPos, hitNormal, 16.0);
    expect(ev2).not.toBeNull();
    expect(ev2!.stage).toBe(2);
    expect(ev2!.dollars).toBe(10000);
    expect(ev2!.demolished).toBe(false);
    expect(ev2!.headline.length).toBeLessThanOrEqual(44);
    expect(countVisibleMeshes(houseGroup)).toBeLessThanOrEqual(4);

    for (let i = 0; i < cdSteps; i++) arch.update(0.08, hitPos);
    expect(houseGroup.quaternion.angleTo(houseBaseQuat)).toBeGreaterThan(BUILDING_STAGE2_TILT_RAD * 0.8);

    // Stage 3: demolishable building collapses, sets demolished=true, hides Rapier collider underground
    const ev3 = arch.registerImpact(houseId, hitPos, hitNormal, 20.0);
    expect(ev3).not.toBeNull();
    expect(ev3!.stage).toBe(3);
    expect(ev3!.dollars).toBe(25000);
    expect(ev3!.label).toBe('BUILDING DEMOLISHED!!');
    expect(ev3!.demolished).toBe(true);
    expect(houseCol.demolished).toBe(true);
    expect(createdColliders[houseId].enabled).toBe(false);
    expect(createdBodies[houseId].setTranslation).toHaveBeenCalled();
    expect(arch.activeRubbleMounds).toBe(1);
    expect(arch.activeDebris).toBeLessThanOrEqual(BUILDING_DEBRIS_POOL_SIZE);
    expect(countVisibleMeshes(houseGroup)).toBeLessThanOrEqual(4);

    // Advance full 1.1s collapse animation
    const colSteps = Math.ceil((BUILDING_COLLAPSE_DURATION + 0.15) / 0.08);
    for (let i = 0; i < colSteps; i++) arch.update(0.08, hitPos);

    // Demolishable building tilted ~16 deg and fully sunk beneath ground surface
    expect(houseGroup.quaternion.angleTo(houseBaseQuat)).toBeGreaterThan(BUILDING_COLLAPSE_TILT_RAD * 0.9);
    const houseSinkDist = houseBasePos.length() - houseGroup.position.length();
    expect(houseSinkDist).toBeGreaterThan(5.0);

    // Tall tower pancakes via forceDemolishBuilding (half-height drop, collider stays solid!)
    expect(arch.getNearestBuildingId(towerCol.pos, { intactOnly: true })).toBe(towerId);
    const towerEv = arch.forceDemolishBuilding(towerId);
    expect(towerEv).not.toBeNull();
    expect(towerEv!.stage).toBe(3);
    expect(towerEv!.dollars).toBe(22000);
    expect(towerEv!.label).toBe('TOWER PANCAKED!!');
    expect(towerEv!.demolished).toBe(false);
    expect(towerCol.demolished).toBe(false);
    expect(createdColliders[towerId].enabled).toBe(true);
    expect(arch.activeRubbleMounds).toBe(2);

    for (let i = 0; i < colSteps; i++) arch.update(0.08, towerCol.pos);
    const towerSinkDist = towerBasePos.length() - towerGroup.position.length();
    expect(towerSinkDist).toBeGreaterThan(6.0);
    expect(towerSinkDist).toBeLessThan(9.0);

    // Visibility culling past 108m
    const farPoint = surfacePoint(-0.16, 1.5 - Math.PI, 0);
    expect(farPoint.distanceTo(houseCol.pos)).toBeGreaterThan(BUILDING_VISIBILITY_DIST);
    arch.update(0.016, farPoint);
    expect(houseGroup.visible).toBe(false);

    arch.update(0.016, hitPos);
    expect(houseGroup.visible).toBe(true);

    // resetAll restores upright transforms, rubble visibility, demolished flag, and Rapier collider
    arch.resetAll();
    expect(arch.activeDebris).toBe(0);
    expect(arch.activeRubbleMounds).toBe(0);
    expect(houseCol.demolished).toBe(false);
    expect(towerCol.demolished).toBe(false);
    expect(createdColliders[houseId].enabled).toBe(true);
    expect(createdBodies[houseId].pos.x).toBeCloseTo(houseBodyOrigPos.x, 4);
    expect(createdBodies[houseId].pos.y).toBeCloseTo(houseBodyOrigPos.y, 4);
    expect(createdBodies[houseId].pos.z).toBeCloseTo(houseBodyOrigPos.z, 4);
    expect(houseGroup.position.distanceTo(houseBasePos)).toBeLessThan(1e-4);
    expect(houseGroup.quaternion.angleTo(houseBaseQuat)).toBeLessThan(1e-4);
    expect(countVisibleMeshes(houseGroup)).toBeLessThanOrEqual(4);

    // Building is ready for a fresh Stage 1 hit after reset
    const evAfterReset = arch.registerImpact(houseId, hitPos, hitNormal, 12.0);
    expect(evAfterReset?.stage).toBe(1);
    expect(evAfterReset?.dollars).toBe(6500);
  });
});
