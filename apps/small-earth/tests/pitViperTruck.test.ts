import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MODELS_DIR = fileURLToPath(
  new URL('../../../packages/assets/public/assets/models', import.meta.url),
);
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { isValidGraphicsQuality } from '@sorry-truck/shared/core/GraphicsQuality';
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

  it('pit_viper_truck.glb exposes granular damage pivots, split L/R headlights, and stays <= 38 intact draw calls', () => {
    interface GltfJson {
      meshes?: Array<{ name?: string; primitives?: Array<{ material?: number }> }>;
      nodes?: Array<{ name?: string; mesh?: number; children?: number[] }>;
      materials?: Array<{ name?: string }>;
    }

    const fullPath = resolve(MODELS_DIR, 'pit_viper_truck.glb');
    const buf = readFileSync(fullPath);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    expect(view.getUint32(0, true)).toBe(0x46546c67);
    const chunkLen = view.getUint32(12, true);
    expect(view.getUint32(16, true)).toBe(0x4e4f534a);
    const gltf = JSON.parse(
      new TextDecoder().decode(buf.subarray(20, 20 + chunkLen)),
    ) as GltfJson;

    const nodes = gltf.nodes ?? [];
    const meshes = gltf.meshes ?? [];
    const byName = new Map<string, number>();
    nodes.forEach((n, idx) => {
      if (n.name) byName.set(n.name, idx);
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
      'HeadlightIntactL',
      'HeadlightIntactR',
      'HeadlightBrokenL',
      'HeadlightBrokenR',
      'FrontBumperPivot',
      'StackRightPivot',
      'StackTipL',
      'StackTipR',
    ]) {
      expect(byName.has(required), `missing GLB node ${required}`).toBe(true);
    }

    const isDescendant = (ancestorName: string, childName: string): boolean => {
      const ancIdx = byName.get(ancestorName);
      const targetIdx = byName.get(childName);
      if (ancIdx === undefined || targetIdx === undefined) return false;
      const stack = [...(nodes[ancIdx].children ?? [])];
      while (stack.length > 0) {
        const cur = stack.pop()!;
        if (cur === targetIdx) return true;
        const kids = nodes[cur]?.children;
        if (kids) stack.push(...kids);
      }
      return false;
    };

    expect(isDescendant('FrontBumperPivot', 'HeadlightIntactL')).toBe(true);
    expect(isDescendant('FrontBumperPivot', 'HeadlightIntactR')).toBe(true);
    expect(isDescendant('FrontBumperPivot', 'HeadlightBrokenL')).toBe(true);
    expect(isDescendant('FrontBumperPivot', 'HeadlightBrokenR')).toBe(true);
    expect(isDescendant('FrontBumperPivot', 'FrontBumper_AeroChrome')).toBe(true);
    expect(isDescendant('FrontBumperPivot', 'FrontBumper_NeonBumperSign')).toBe(true);
    expect(isDescendant('StackRightPivot', 'StackR_AeroChrome')).toBe(true);
    expect(isDescendant('StackRightPivot', 'StackTipR')).toBe(true);

    const matNames = new Set((gltf.materials ?? []).map((m) => m.name).filter(Boolean));
    expect(matNames.has('SunglassesLens')).toBe(true);
    expect(matNames.has('Headlight')).toBe(true);

    // Count visible intact draw calls (skip hidden damage stages & broken headlights)
    const hiddenNames = new Set([
      'DamageStage1',
      'DamageStage2',
      'HeadlightBrokenL',
      'HeadlightBrokenR',
    ]);
    const hiddenIdx = new Set<number>();
    const markHidden = (idx: number) => {
      hiddenIdx.add(idx);
      for (const child of nodes[idx]?.children ?? []) markHidden(child);
    };
    for (const h of hiddenNames) {
      const idx = byName.get(h);
      if (idx !== undefined) markHidden(idx);
    }
    let intactDrawCalls = 0;
    nodes.forEach((n, idx) => {
      if (hiddenIdx.has(idx) || n.mesh === undefined) return;
      const prims = meshes[n.mesh]?.primitives?.length ?? 0;
      intactDrawCalls += Math.max(1, prims);
    });
    expect(intactDrawCalls).toBeLessThanOrEqual(38);
  });
});
