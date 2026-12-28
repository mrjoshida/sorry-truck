import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { isValidGraphicsQuality } from '../src/core/GraphicsQuality';
import { buildPitViperTruckModel } from '../src/entities/PitViperTruckModel';
import { isValidTruckVariant } from '../src/entities/SorryTruck';

function countVisibleDrawCalls(root: THREE.Object3D): number {
  let calls = 0;
  const walk = (obj: THREE.Object3D) => {
    if (!obj.visible) return;
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const groups = mesh.geometry?.groups?.length ?? 0;
      calls += Array.isArray(mesh.material) && groups > 0 ? groups : 1;
    }
    for (const child of obj.children) walk(child);
  };
  walk(root);
  return calls;
}

describe('PitViperTruckModel & TruckVariant contract', () => {
  it('validates truck variant and graphics quality identifiers', () => {
    expect(isValidTruckVariant('skull')).toBe(true);
    expect(isValidTruckVariant('pit-viper')).toBe(true);
    expect(isValidTruckVariant('other')).toBe(false);
    expect(isValidTruckVariant(null)).toBe(false);

    expect(isValidGraphicsQuality('classic')).toBe(true);
    expect(isValidGraphicsQuality('ultra')).toBe(true);
    expect(isValidGraphicsQuality('potato')).toBe(false);
    expect(isValidGraphicsQuality(undefined)).toBe(false);
  });

  it('exposes all required animated rig nodes, SunglassesLens material, and stays inside draw-call budget', () => {
    const model = buildPitViperTruckModel();
    const names = new Set<string>();
    const materialNames = new Set<string>();
    const wheelNodes: string[] = [];

    model.traverse((obj) => {
      if (obj.name) names.add(obj.name);
      if (obj.name.startsWith('Wheel') && !obj.name.startsWith('WheelPivot')) {
        wheelNodes.push(obj.name);
      }
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (m?.name) materialNames.add(m.name);
        }
      }
    });

    for (const required of [
      'JawPivot',
      'SunglassesRoot',
      'DamageStage1',
      'DamageStage2',
      'TireFL',
      'TireFR',
      'RimFL',
      'RimFR',
      'WheelPivotFL',
      'WheelPivotFR',
      'HeadlightsIntact',
      'HeadlightsBroken',
      'HeadlightIntactL',
      'HeadlightIntactR',
      'HeadlightBrokenL',
      'HeadlightBrokenR',
      'FrontBumperPivot',
      'StackRightPivot',
      'StackTipL',
      'StackTipR',
    ]) {
      expect(names.has(required), `missing required node ${required}`).toBe(true);
    }

    expect(wheelNodes.length).toBeGreaterThanOrEqual(6);
    expect(materialNames.has('SunglassesLens')).toBe(true);
    expect(countVisibleDrawCalls(model)).toBeLessThanOrEqual(38);
  });
});
