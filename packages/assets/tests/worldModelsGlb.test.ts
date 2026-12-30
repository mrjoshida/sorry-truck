import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const MODELS_DIR = fileURLToPath(new URL('../public/assets/models', import.meta.url));

interface GltfJson {
  scenes?: Array<{ nodes?: number[] }>;
  meshes?: Array<{ name?: string; primitives?: Array<{ material?: number; attributes?: Record<string, number> }> }>;
  nodes?: Array<{ name?: string; mesh?: number; children?: number[] }>;
  materials?: Array<{ name?: string }>;
}

function readGlbContract(fileName: string): { byteLength: number; json: GltfJson } {
  const fullPath = resolve(MODELS_DIR, fileName);
  const buf = readFileSync(fullPath);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  expect(view.getUint32(0, true)).toBe(0x46546c67);
  expect(view.getUint32(4, true)).toBe(2);
  expect(view.getUint32(8, true)).toBe(buf.byteLength);
  const chunkLen = view.getUint32(12, true);
  expect(chunkLen).toBeLessThanOrEqual(buf.byteLength - 20);
  expect(view.getUint32(16, true)).toBe(0x4e4f534a);
  const jsonText = new TextDecoder().decode(buf.subarray(20, 20 + chunkLen));
  return { byteLength: buf.byteLength, json: JSON.parse(jsonText) as GltfJson };
}

function assertUniqueSceneRoots(json: GltfJson, expectedRoots: readonly string[]): Map<string, number> {
  const nodes = json.nodes ?? [];
  const seenNames = new Set<string>();
  const byName = new Map<string, number>();
  nodes.forEach((n, idx) => {
    if (!n.name) return;
    expect(seenNames.has(n.name), `duplicate node name ${n.name}`).toBe(false);
    seenNames.add(n.name);
    byName.set(n.name, idx);
  });

  const sceneRootIds = json.scenes?.[0]?.nodes ?? [];
  const actualRootNames = sceneRootIds.map((id) => nodes[id]?.name ?? '');
  expect([...actualRootNames].sort()).toEqual([...expectedRoots].sort());
  return byName;
}

describe('World & civilian GLB asset contracts', () => {
  it('civilian_cars.glb stays < 500 KB with exact 3 scene roots and 3 single-primitive child meshes each', () => {
    const { byteLength, json } = readGlbContract('civilian_cars.glb');
    expect(byteLength).toBeGreaterThan(0);
    expect(byteLength).toBeLessThan(500 * 1024);

    const nodes = json.nodes ?? [];
    const meshes = json.meshes ?? [];
    const expectedRoots = ['CivHatchback', 'CivPickup', 'CivSedan'];
    const byName = assertUniqueSceneRoots(json, expectedRoots);

    for (const rootName of expectedRoots) {
      const idx = byName.get(rootName)!;
      const children = nodes[idx].children ?? [];
      expect(children.length).toBe(3);
      const childNames = children.map((ci) => {
        const child = nodes[ci];
        expect(child?.mesh, `${child?.name} must hold a mesh`).toBeDefined();
        expect(child?.children?.length ?? 0, `${child?.name} must not have nested children`).toBe(0);
        const prims = meshes[child!.mesh!]?.primitives ?? [];
        expect(prims.length, `${child?.name} must stay single-primitive`).toBe(1);
        return child?.name ?? '';
      });
      expect(childNames.sort()).toEqual([
        `${rootName}_BodyPaint`,
        `${rootName}_BreakawayHood`,
        `${rootName}_TrimAndWheels`,
      ]);
    }
  });

  it('world_props.glb stays < 1.2 MB with exact 10 scene roots and <= 3 single-primitive meshes per prop', () => {
    const { byteLength, json } = readGlbContract('world_props.glb');
    expect(byteLength).toBeGreaterThan(0);
    expect(byteLength).toBeLessThan(1_200_000);

    const nodes = json.nodes ?? [];
    const meshes = json.meshes ?? [];
    const expectedRoots = [
      'PropGasPump',
      'PropHydrant',
      'PropMailbox',
      'PropBarn',
      'PropSilo',
      'PropStreetlamp',
      'PropDumpster',
      'PropLighthouse',
      'PropBoulder',
      'PropGasCanopy',
    ];
    const byName = assertUniqueSceneRoots(json, expectedRoots);

    for (const rootName of expectedRoots) {
      const idx = byName.get(rootName)!;
      const children = nodes[idx].children ?? [];
      expect(children.length, `${rootName} child mesh count`).toBeGreaterThan(0);
      expect(children.length, `${rootName} exceeds <= 3 meshes`).toBeLessThanOrEqual(3);
      for (const ci of children) {
        const child = nodes[ci];
        expect(child?.mesh, `${child?.name} must hold a mesh`).toBeDefined();
        expect(child?.children?.length ?? 0, `${child?.name} must not have nested children`).toBe(0);
        const prims = meshes[child!.mesh!]?.primitives ?? [];
        expect(prims.length, `${child?.name} must stay single-primitive`).toBe(1);
      }
    }
  });
});
