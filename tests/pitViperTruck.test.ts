import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildPitViperTruckModel } from '../src/entities/PitViperTruckModel';
import { isValidTruckVariant } from '../src/entities/SorryTruck';

describe('PitViperTruckModel & TruckVariant contract', () => {
  it('validates truck variant identifiers', () => {
    expect(isValidTruckVariant('skull')).toBe(true);
    expect(isValidTruckVariant('pit-viper')).toBe(true);
    expect(isValidTruckVariant('other')).toBe(false);
    expect(isValidTruckVariant(null)).toBe(false);
  });

  it('exposes all required animated rig nodes and SunglassesLens material', () => {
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
      'StackTipL',
      'StackTipR',
    ]) {
      expect(names.has(required), `missing required node ${required}`).toBe(true);
    }

    expect(wheelNodes.length).toBeGreaterThanOrEqual(6);
    expect(materialNames.has('SunglassesLens')).toBe(true);
  });
});
