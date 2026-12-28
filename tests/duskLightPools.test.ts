import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DuskLightPools } from '../src/render/DuskLightPools';
import { PLANET_RADIUS, surfacePoint } from '../src/world/PlanetMath';

describe('DuskLightPools', () => {
  it('uses strictly 4 shadowless additive draw calls and zero WebGL lights', () => {
    const scene = new THREE.Scene();
    const pools = new DuskLightPools(scene);

    expect(pools.getDrawCallCount()).toBe(4);
    expect(pools.group.children).toHaveLength(4);

    let lightCount = 0;
    let meshCount = 0;
    scene.traverse((obj) => {
      if ((obj as THREE.Light).isLight) lightCount++;
      if ((obj as THREE.Mesh).isMesh) {
        meshCount++;
        const mesh = obj as THREE.Mesh;
        expect(mesh.castShadow).toBe(false);
        expect(mesh.receiveShadow).toBe(false);
        const mat = mesh.material as THREE.MeshBasicMaterial;
        expect(mat.blending).toBe(THREE.AdditiveBlending);
        expect(mat.depthWrite).toBe(false);
        expect(mat.polygonOffset).toBe(true);
      }
    });

    expect(lightCount).toBe(0);
    expect(meshCount).toBe(4);
    pools.dispose();
    expect(scene.children).toHaveLength(0);
  });

  it('positions and dims/flickers truck headlight cones when damaged', () => {
    const pools = new DuskLightPools();
    const truckPos = surfacePoint(0, 0, 0);
    const truckFwd = new THREE.Vector3(0, 0, -1);

    pools.update(0.016, truckPos, truckFwd, true, null, []);
    const cone = pools.group.getObjectByName('Dusk_HeadlightCones') as THREE.Mesh;
    const coneMat = cone.material as THREE.MeshBasicMaterial;
    expect(cone.visible).toBe(true);
    expect(coneMat.opacity).toBeCloseTo(0.46, 3);
    expect(cone.position.length()).toBeCloseTo(PLANET_RADIUS, 3);

    const sampledOpacities = new Set<number>();
    for (let i = 0; i < 20; i++) {
      pools.update(0.05, truckPos, truckFwd, false, null, []);
      expect(coneMat.opacity).toBeLessThan(0.25);
      sampledOpacities.add(Number(coneMat.opacity.toFixed(3)));
    }
    expect(sampledOpacities.size).toBeGreaterThan(1);

    pools.dispose();
  });

  it('alternates cherry-red and cobalt-blue police strobe pools and clamps at 12', () => {
    const pools = new DuskLightPools();
    const truckPos = surfacePoint(0, 0, 0);
    const truckFwd = new THREE.Vector3(0, 0, -1);
    const police = Array.from({ length: 15 }, (_, i) => surfacePoint(0.04, i * 0.08, 0));

    pools.update(0.0, truckPos, truckFwd, true, null, police);
    const im = pools.group.getObjectByName('Dusk_PoliceStrobePools') as THREE.InstancedMesh;
    expect(im.visible).toBe(true);
    expect(im.count).toBe(12);

    const c0 = new THREE.Color();
    const c1 = new THREE.Color();
    im.getColorAt(0, c0);
    im.getColorAt(1, c1);
    expect(c0.r).toBeGreaterThan(c0.b);
    expect(c1.b).toBeGreaterThan(c1.r);

    // Advance past half-strobe cycle so instance 0 swaps red <-> blue
    pools.update(0.09, truckPos, truckFwd, true, null, police);
    pools.update(0.09, truckPos, truckFwd, true, null, police);
    const c0After = new THREE.Color();
    im.getColorAt(0, c0After);
    expect(c0After.b).toBeGreaterThan(c0After.r);

    pools.reset();
    expect(im.visible).toBe(false);
    expect(im.count).toBe(0);
    pools.dispose();
  });

  it('handles streetlamp pools (including capacity growth) and powerup underglow visibility', () => {
    const pools = new DuskLightPools();
    const lamps = Array.from({ length: 70 }, (_, i) => surfacePoint(0.1, (i / 70) * Math.PI * 2 - Math.PI, 0));

    pools.setStreetlampPositions(lamps);
    expect(pools.group.children).toHaveLength(4);
    const lampMesh = pools.group.getObjectByName('Dusk_StreetlampPools') as THREE.InstancedMesh;
    expect(lampMesh.visible).toBe(true);
    expect(lampMesh.count).toBe(70);

    const truckPos = surfacePoint(0, 0.2, 0);
    const truckFwd = new THREE.Vector3(0, 0, -1);

    pools.update(0.016, truckPos, truckFwd, true, null, []);
    const powerup = pools.group.getObjectByName('Dusk_PowerupUnderglow') as THREE.Mesh;
    expect(powerup.visible).toBe(false);

    pools.update(0.05, truckPos, truckFwd, true, '#39ff14', []);
    expect(powerup.visible).toBe(true);
    const pMat = powerup.material as THREE.MeshBasicMaterial;
    expect(pMat.color.getHexString()).toBe('39ff14');

    pools.update(0.05, truckPos, truckFwd, true, '#22d3ee', []);
    expect(pMat.color.getHexString()).toBe('22d3ee');

    pools.reset();
    expect(powerup.visible).toBe(false);
    pools.dispose();
  });

  it('uses white lamp base material and triggers local arc-blue streetlamp blackouts with recovery and reset', () => {
    const pools = new DuskLightPools();
    const nearOrigin = surfacePoint(0.05, 0.05, 0);
    const nearLamp = surfacePoint(0.05, 0.10, 0); // ~5.5m away on R=110m
    const farLamp = surfacePoint(0.8, -1.8, 0); // > 100m away

    pools.setStreetlampPositions([nearOrigin, nearLamp, farLamp]);
    expect(pools.getDrawCallCount()).toBe(4);

    const lampMesh = pools.group.getObjectByName('Dusk_StreetlampPools') as THREE.InstancedMesh;
    const lampMat = lampMesh.material as THREE.MeshBasicMaterial;
    expect(lampMat.color.getHex()).toBe(0xffffff);

    const baseAmber = new THREE.Color('#ff9d3b');
    const c = new THREE.Color();
    for (let i = 0; i < 3; i++) {
      lampMesh.getColorAt(i, c);
      expect(c.r).toBeCloseTo(baseAmber.r, 3);
      expect(c.g).toBeCloseTo(baseAmber.g, 3);
      expect(c.b).toBeCloseTo(baseAmber.b, 3);
    }

    const affected = pools.triggerLocalBlackout(nearOrigin, 34, 3.8);
    expect(affected).toBe(2);

    // Affected lamps flash arc-blue immediately while far lamp stays amber
    lampMesh.getColorAt(0, c);
    expect(c.b).toBeGreaterThan(c.r);
    lampMesh.getColorAt(1, c);
    expect(c.b).toBeGreaterThan(c.r);
    lampMesh.getColorAt(2, c);
    expect(c.r).toBeCloseTo(baseAmber.r, 3);
    expect(c.g).toBeCloseTo(baseAmber.g, 3);

    // Stepping update flickers affected lamps across distinct states
    const truckPos = surfacePoint(0, 0, 0);
    const truckFwd = new THREE.Vector3(0, 0, -1);
    const statesSeen = new Set<string>();
    for (let step = 0; step < 30; step++) {
      pools.update(0.08, truckPos, truckFwd, true, null, []);
      lampMesh.getColorAt(0, c);
      if (c.r === 0 && c.g === 0 && c.b === 0) statesSeen.add('off');
      else if (c.b > c.r) statesSeen.add('arc');
      else statesSeen.add('amber-dim');
    }
    expect(statesSeen.size).toBeGreaterThanOrEqual(2);

    // Far lamp stayed untouched
    lampMesh.getColorAt(2, c);
    expect(c.r).toBeCloseTo(baseAmber.r, 3);
    expect(c.g).toBeCloseTo(baseAmber.g, 3);

    // Advance past full blackout duration and confirm full recovery to amber
    for (let step = 0; step < 30; step++) {
      pools.update(0.08, truckPos, truckFwd, true, null, []);
    }
    lampMesh.getColorAt(0, c);
    expect(c.r).toBeCloseTo(baseAmber.r, 3);
    expect(c.g).toBeCloseTo(baseAmber.g, 3);
    expect(c.b).toBeCloseTo(baseAmber.b, 3);

    // reset() immediately cancels an active blackout and restores amber
    expect(pools.triggerLocalBlackout(nearOrigin, 34, 3.8)).toBe(2);
    lampMesh.getColorAt(0, c);
    expect(c.b).toBeGreaterThan(c.r);
    pools.reset();
    lampMesh.getColorAt(0, c);
    expect(c.r).toBeCloseTo(baseAmber.r, 3);
    expect(c.g).toBeCloseTo(baseAmber.g, 3);
    expect(c.b).toBeCloseTo(baseAmber.b, 3);

    pools.dispose();
  });

  it('switches cleanly between classic and ultra intensities/tints in strictly 4 draw calls', () => {
    const pools = new DuskLightPools();
    const lamp = surfacePoint(0.05, 0.05, 0);
    pools.setStreetlampPositions([lamp]);

    const coneMat = (pools.group.getObjectByName('Dusk_HeadlightCones') as THREE.Mesh)
      .material as THREE.MeshBasicMaterial;
    const policeMat = (pools.group.getObjectByName('Dusk_PoliceStrobePools') as THREE.InstancedMesh)
      .material as THREE.MeshBasicMaterial;
    const lampMesh = pools.group.getObjectByName('Dusk_StreetlampPools') as THREE.InstancedMesh;
    const lampMat = lampMesh.material as THREE.MeshBasicMaterial;

    pools.setGraphicsQuality('ultra');
    expect(pools.getDrawCallCount()).toBe(4);
    expect(coneMat.opacity).toBeCloseTo(0.68, 3);
    expect(lampMat.opacity).toBeCloseTo(0.58, 3);
    expect(policeMat.opacity).toBeCloseTo(0.88, 3);
    expect(coneMat.color.getHexString()).toBe('ffebc2');
    const cUltra = new THREE.Color();
    lampMesh.getColorAt(0, cUltra);
    expect(cUltra.getHexString()).toBe('ffaa48');

    pools.setGraphicsQuality('classic');
    expect(coneMat.opacity).toBeCloseTo(0.46, 3);
    expect(lampMat.opacity).toBeCloseTo(0.36, 3);
    expect(policeMat.opacity).toBeCloseTo(0.62, 3);
    expect(coneMat.color.getHexString()).toBe('ffe6b0');
    const cClassic = new THREE.Color();
    lampMesh.getColorAt(0, cClassic);
    expect(cClassic.getHexString()).toBe('ff9d3b');

    // Blacked-out lamp stays arc-blue/dimmed across quality switch, then recovers to new tint
    const nearPos = surfacePoint(0.05, 0.05, 0);
    expect(pools.triggerLocalBlackout(nearPos, 20, 2.0)).toBe(1);
    pools.setGraphicsQuality('ultra');
    lampMesh.getColorAt(0, cUltra);
    expect(cUltra.b).toBeGreaterThan(cUltra.r);
    const truckPos = surfacePoint(0, 0, 0);
    const truckFwd = new THREE.Vector3(0, 0, -1);
    for (let step = 0; step < 30; step++) {
      pools.update(0.08, truckPos, truckFwd, true, null, []);
    }
    lampMesh.getColorAt(0, cUltra);
    expect(cUltra.getHexString()).toBe('ffaa48');

    pools.dispose();
  });
});
