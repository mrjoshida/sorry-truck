import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { populateSmallEarth } from '../src/world/DistrictSpawner';
import { PropPhysicsPool } from '../src/world/PropPhysicsPool';
import { NewsChopper } from '../src/entities/NewsChopper';
import { PLANET_RADIUS } from '../src/world/PlanetMath';
import {
  BILLBOARD_FINAL_TILT_RAD,
  BRIDGE_DROP_OFFSET_M,
  BRIDGE_FINAL_TILT_RAD,
  BillboardDrop,
  BridgeGantryCollapse,
  ContainerStackRamp,
  LIGHTHOUSE_FINAL_TILT_RAD,
  LighthouseCollapse,
  SILO_DUST_RADIUS_M,
  SILO_FINAL_TILT_RAD,
  SiloDustBurst,
} from '../src/world/WorldSetpieces';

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

describe('WorldSetpieces state machines', () => {
  it('BridgeGantryCollapse buckles on light first hit, collapses on second or heavy hit, fires impact once, and resets', () => {
    const br = new BridgeGantryCollapse();
    expect(br.getState().phase).toBe('intact');

    const buckle = br.registerPierHit(-1, 6.5);
    expect(buckle?.type).toBe('buckle');
    expect(br.getState().phase).toBe('buckling');
    expect(br.getState().pierSide).toBe(-1);

    const drop = br.registerPierHit(1, 7.0);
    expect(drop?.type).toBe('collapse');
    expect(br.getState().phase).toBe('falling');
    expect(br.getState().slowMoScale).toBeLessThan(1.0);
    expect(br.registerPierHit(1, 30, true)).toBeNull();

    let impacts = 0;
    for (let i = 0; i < 40; i++) {
      const s = br.update(0.05);
      if (s.impactNow) impacts++;
    }
    expect(impacts).toBe(1);
    const done = br.getState();
    expect(done.phase).toBe('fallen');
    expect(done.dropOffsetM).toBeCloseTo(BRIDGE_DROP_OFFSET_M, 5);
    expect(done.tiltRad).toBeCloseTo(BRIDGE_FINAL_TILT_RAD, 5);
    expect(done.slowMoScale).toBe(1.0);

    br.reset();
    expect(br.getState().phase).toBe('intact');
    expect(br.getState().hits).toBe(0);
    expect(br.getState().dropOffsetM).toBe(0);
  });

  it('LighthouseCollapse topples after 2 hits or 1 heavy hit, fires Fresnel flash once, and resets', () => {
    const lh = new LighthouseCollapse();
    expect(lh.registerHit(12)?.type).toBe('buckle');
    expect(lh.getState().phase).toBe('buckling');
    expect(lh.registerHit(12)?.type).toBe('topple');
    expect(lh.getState().phase).toBe('toppling');

    let bursts = 0;
    let sawActive = false;
    for (let i = 0; i < 80; i++) {
      const s = lh.update(0.05);
      if (s.flashBurstNow) bursts++;
      if (s.flashActive) sawActive = true;
    }
    expect(bursts).toBe(1);
    expect(sawActive).toBe(true);
    expect(lh.getState().phase).toBe('fallen');
    expect(lh.getState().tiltRad).toBeCloseTo(LIGHTHOUSE_FINAL_TILT_RAD, 5);
    expect(lh.getState().flashActive).toBe(false);
    expect(lh.getState().slowMoScale).toBe(1.0);

    lh.reset();
    expect(lh.getState().phase).toBe('intact');
    expect(lh.registerHit(26)?.type).toBe('topple');
  });

  it('SiloDustBurst ignores taps under 6 m/s, bursts chaff cloud once, and settles ruined', () => {
    const silo = new SiloDustBurst();
    expect(silo.registerHit(4.0)).toBeNull();
    expect(silo.getState().phase).toBe('intact');

    const ev = silo.registerHit(10.0);
    expect(ev?.type).toBe('burst');
    expect(silo.registerHit(20.0, true)).toBeNull();

    let bursts = 0;
    let maxRadius = 0;
    for (let i = 0; i < 80; i++) {
      const s = silo.update(0.05);
      if (s.dustBurstNow) bursts++;
      maxRadius = Math.max(maxRadius, s.cloudRadiusM);
    }
    expect(bursts).toBe(1);
    expect(maxRadius).toBeCloseTo(SILO_DUST_RADIUS_M, 1);
    expect(silo.getState().phase).toBe('ruined');
    expect(silo.getState().tiltRad).toBeCloseTo(SILO_FINAL_TILT_RAD, 5);
    expect(silo.getState().cloudActive).toBe(false);

    silo.reset();
    expect(silo.getState().phase).toBe('intact');
  });

  it('BillboardDrop fires crush once and rests at fallen ramp angle', () => {
    const bb = new BillboardDrop();
    expect(bb.registerHit(4.0)).toBeNull();
    expect(bb.registerHit(12.0)?.type).toBe('drop');

    let crushes = 0;
    for (let i = 0; i < 30; i++) {
      if (bb.update(0.05).crushNow) crushes++;
    }
    expect(crushes).toBe(1);
    expect(bb.getState().phase).toBe('fallen');
    expect(bb.getState().tiltRad).toBeCloseTo(BILLBOARD_FINAL_TILT_RAD, 5);

    bb.reset();
    expect(bb.getState().phase).toBe('intact');
  });

  it('ContainerStackRamp animates into ramp phase with single crush pulse', () => {
    const cr = new ContainerStackRamp();
    expect(cr.registerHit(3.0)).toBeNull();
    expect(cr.registerHit(9.0)?.type).toBe('drop');

    let crushes = 0;
    for (let i = 0; i < 20; i++) {
      if (cr.update(0.05).crushNow) crushes++;
    }
    expect(crushes).toBe(1);
    expect(cr.getState().phase).toBe('ramp');
    expect(cr.getState().progress01).toBe(1);

    cr.reset();
    expect(cr.getState().phase).toBe('intact');
    expect(cr.getState().progress01).toBe(0);
  });
});

describe('DistrictSpawner setpiece rigs & NewsChopper dazzle', () => {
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

  it('spawns all 5 interactive setpiece rigs with valid colliders', () => {
    const scene = new THREE.Scene();
    const { world, rapier } = makeMockRapier();
    const props = new PropPhysicsPool(world, rapier);
    const handle = populateSmallEarth(scene, world, rapier, props);

    expect(handle.getBridgeGantryRig()).not.toBeNull();
    expect(handle.getLighthouseRig()).not.toBeNull();
    expect(handle.getSiloRigs().length).toBeGreaterThanOrEqual(3);
    expect(handle.getBillboardRigs().length).toBeGreaterThanOrEqual(5);
    expect(handle.getContainerStackRigs().length).toBeGreaterThanOrEqual(3);

    const bridgePiers = handle.buildings.filter((b) => b.landmarkKind === 'bridge_pier');
    expect(bridgePiers.length).toBe(2);
    expect(handle.buildings.filter((b) => b.landmarkKind === 'lighthouse').length).toBe(1);
    expect(handle.buildings.filter((b) => b.landmarkKind === 'silo').length).toBe(handle.getSiloRigs().length);
    expect(handle.buildings.filter((b) => b.landmarkKind === 'billboard').length).toBe(
      handle.getBillboardRigs().length,
    );
    expect(handle.buildings.filter((b) => b.landmarkKind === 'container_stack').length).toBe(
      handle.getContainerStackRigs().length,
    );

    // Regression: Billboard hinge tilts strictly along forward*fallSign with zero sideways drift
    const topLocal = new THREE.Vector3(0, 8.4, 0);
    const worldRest = new THREE.Vector3();
    const worldTilted = new THREE.Vector3();
    for (const bb of handle.getBillboardRigs()) {
      bb.pivot.rotation.set(0, 0, 0);
      bb.root.updateMatrixWorld(true);
      worldRest.copy(topLocal).applyMatrix4(bb.pivot.matrixWorld);
      for (const sign of [1, -1] as const) {
        bb.pivot.rotation.x = -sign * BILLBOARD_FINAL_TILT_RAD;
        bb.root.updateMatrixWorld(true);
        worldTilted.copy(topLocal).applyMatrix4(bb.pivot.matrixWorld);
        const delta = worldTilted.clone().sub(worldRest);
        const expectedDir = bb.forward.clone().multiplyScalar(sign);
        expect(delta.dot(expectedDir)).toBeGreaterThan(7.5);
        expect(Math.abs(delta.dot(bb.right))).toBeLessThan(1e-4);
      }
      bb.pivot.rotation.set(0, 0, 0);
    }

    // Regression: Bridge suspension cables stay anchored to standing towers (outside gantryPivot)
    const br = handle.getBridgeGantryRig()!;
    const rootCables = br.root.children.filter(
      (c) => (c as THREE.Mesh).isMesh && (c as THREE.Mesh).geometry.type === 'CylinderGeometry',
    );
    const gantryCables = br.gantryPivot.children.filter(
      (c) => (c as THREE.Mesh).isMesh && (c as THREE.Mesh).geometry.type === 'CylinderGeometry',
    );
    expect(rootCables.length).toBe(2);
    expect(gantryCables.length).toBe(0);
  });

  it('NewsChopper.dazzle activates blinded state, counts down during update, and clears on reset', () => {
    const scene = new THREE.Scene();
    const chopper = new NewsChopper(scene);
    expect(chopper.isDazzled()).toBe(false);

    chopper.dazzle(2.0);
    expect(chopper.isDazzled()).toBe(true);

    const truckPos = new THREE.Vector3(0, PLANET_RADIUS, 0);
    const truckFwd = new THREE.Vector3(0, 0, -1);
    for (let i = 0; i < 45; i++) {
      chopper.update(0.05, truckPos, truckFwd, 4, false, i * 0.05);
    }
    expect(chopper.isDazzled()).toBe(false);

    chopper.dazzle(5.0);
    expect(chopper.isDazzled()).toBe(true);
    chopper.reset();
    expect(chopper.isDazzled()).toBe(false);
  });
});
