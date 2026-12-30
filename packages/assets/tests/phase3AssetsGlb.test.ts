import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const MODELS_DIR = fileURLToPath(new URL('../public/assets/models', import.meta.url));

interface GltfMaterial {
  name?: string;
  normalTexture?: { index: number };
  occlusionTexture?: { index: number };
  pbrMetallicRoughness?: {
    baseColorTexture?: { index: number };
    metallicRoughnessTexture?: { index: number };
  };
  alphaMode?: string;
}

interface GltfJson {
  extensionsUsed?: string[];
  scenes?: Array<{ nodes?: number[] }>;
  meshes?: Array<{ name?: string; primitives?: Array<{ material?: number; attributes?: Record<string, number> }> }>;
  nodes?: Array<{ name?: string; mesh?: number; children?: number[] }>;
  materials?: GltfMaterial[];
  animations?: Array<{ name?: string }>;
  skins?: Array<unknown>;
}

function readGlb(fileName: string): { byteLength: number; json: GltfJson } {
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

function countVisibleIntactMeshes(json: GltfJson, hiddenGroups: ReadonlySet<string>): number {
  const nodes = json.nodes ?? [];
  const hidden = new Set<number>();
  const markHidden = (idx: number) => {
    hidden.add(idx);
    for (const c of nodes[idx]?.children ?? []) {
      markHidden(c);
    }
  };
  nodes.forEach((n, idx) => {
    if (n.name && hiddenGroups.has(n.name)) {
      markHidden(idx);
    }
  });
  let count = 0;
  nodes.forEach((n, idx) => {
    if (n.mesh !== undefined && !hidden.has(idx)) {
      count += 1;
    }
  });
  return count;
}

function hasPbrTriplet(json: GltfJson): boolean {
  return (json.materials ?? []).some(
    (m) =>
      m.normalTexture !== undefined &&
      m.occlusionTexture !== undefined &&
      m.pbrMetallicRoughness?.metallicRoughnessTexture !== undefined &&
      m.pbrMetallicRoughness?.baseColorTexture !== undefined,
  );
}

function assertAllMeshAttributes(file: string, json: GltfJson, requireTangentForNormalMap = true): void {
  const mats = json.materials ?? [];
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      expect(prim.attributes?.TEXCOORD_0, `${file}:${mesh.name} missing TEXCOORD_0`).toBeDefined();
      expect(prim.attributes?.NORMAL, `${file}:${mesh.name} missing NORMAL`).toBeDefined();
      const mat = prim.material !== undefined ? mats[prim.material] : undefined;
      if (requireTangentForNormalMap && mat?.normalTexture !== undefined) {
        expect(prim.attributes?.TANGENT, `${file}:${mesh.name} normal-mapped mesh missing TANGENT`).toBeDefined();
      }
    }
  }
}

function isChildOf(json: GltfJson, parentName: string, childName: string): boolean {
  const nodes = json.nodes ?? [];
  const pIdx = nodes.findIndex((n) => n.name === parentName);
  const cIdx = nodes.findIndex((n) => n.name === childName);
  if (pIdx < 0 || cIdx < 0) return false;
  return (nodes[pIdx].children ?? []).includes(cIdx);
}

const HOG_RASH_BIKE_ANCHORS = [
  'RiderSeatAnchor',
  'GripLeftAnchor',
  'GripRightAnchor',
  'FootpegLeftAnchor',
  'FootpegRightAnchor',
  'WeaponHolsterL',
  'WeaponHolsterR',
  'ExhaustTipL',
  'ExhaustTipR',
  'WheelPivotFL',
  'WheelPivotFR',
];

describe('Phase 3 high-poly UV/PBR GLB contracts', () => {
  it('the_pack_chopper.glb preserves Sorry World contract, Hog Rash anchors, Draco+WebP, and draw-call budget', () => {
    const { byteLength, json } = readGlb('the_pack_chopper.glb');
    expect(byteLength).toBeLessThan(2_500_000);
    expect(json.extensionsUsed).toContain('EXT_texture_webp');
    expect(json.extensionsUsed).toContain('KHR_draco_mesh_compression');
    expect(hasPbrTriplet(json)).toBe(true);
    assertAllMeshAttributes('the_pack_chopper.glb', json);

    const names = new Set((json.nodes ?? []).map((n) => n.name ?? ''));
    for (const req of [
      'JawPivot',
      'SunglassesRoot',
      'DamageStage1',
      'DamageStage2',
      'TireFL',
      'TireFR',
      'RimFL',
      'RimFR',
      'HeadlightsIntact',
      'HeadlightsBroken',
      'WheelFL',
      'WheelFR',
      'StackTipL',
      'StackTipR',
      'ArmPivotL',
      'ArmPivotR',
      'LegPivotL',
      'LegPivotR',
      'PackWeaponSocket_L',
      'PackWeaponSocket_R',
      ...HOG_RASH_BIKE_ANCHORS,
    ]) {
      expect(names.has(req), `the_pack_chopper missing node ${req}`).toBe(true);
    }

    const matNames = new Set((json.materials ?? []).map((m) => m.name ?? ''));
    expect(matNames.has('GlowingEyePupil')).toBe(true);
    expect(matNames.has('Headlight')).toBe(true);
    const visor = (json.materials ?? []).find((m) => m.name === 'SunglassesLens');
    expect(visor?.alphaMode).toBe('BLEND');
    const intact = countVisibleIntactMeshes(json, new Set(['DamageStage1', 'DamageStage2', 'HeadlightsBroken']));
    expect(intact).toBeLessThanOrEqual(34);
    expect((json.meshes ?? []).length).toBeLessThanOrEqual(38);
  });

  it('sorry_truck.glb preserves Sorry World contract, Draco+WebP, PBR triplet, and draw-call budget', () => {
    const { byteLength, json } = readGlb('sorry_truck.glb');
    expect(byteLength).toBeLessThan(2_500_000);
    expect(json.extensionsUsed).toContain('EXT_texture_webp');
    expect(json.extensionsUsed).toContain('KHR_draco_mesh_compression');
    expect(hasPbrTriplet(json)).toBe(true);
    assertAllMeshAttributes('sorry_truck.glb', json);

    const matNames = new Set((json.materials ?? []).map((m) => m.name ?? ''));
    expect(matNames.has('GlowingEyePupil')).toBe(true);
    expect(matNames.has('Headlight')).toBe(true);

    const names = new Set((json.nodes ?? []).map((n) => n.name ?? ''));
    for (const req of [
      'WheelPivotFL',
      'WheelPivotFR',
      'WheelFL',
      'WheelFR',
      'WheelRL1',
      'WheelRR1',
      'WheelRL2',
      'WheelRR2',
      'TireFL',
      'TireFR',
      'RimFL',
      'RimFR',
      'JawPivot',
      'SunglassesRoot',
      'FrontBumperPivot',
      'StackRightPivot',
      'HeadlightIntactL',
      'HeadlightIntactR',
      'HeadlightBrokenL',
      'HeadlightBrokenR',
      'DamageStage1',
      'DamageStage2',
      'StackTipL',
      'StackTipR',
    ]) {
      expect(names.has(req), `sorry_truck missing node ${req}`).toBe(true);
    }

    const intact = countVisibleIntactMeshes(
      json,
      new Set(['DamageStage1', 'DamageStage2', 'HeadlightBrokenL', 'HeadlightBrokenR']),
    );
    expect(intact).toBeLessThanOrEqual(38);
  });

  it.each([
    { file: 'pit_viper_bike.glb', maxBytes: 1_800_000, maxMeshes: 28 },
    { file: 'sorrry_hog.glb', maxBytes: 1_800_000, maxMeshes: 28 },
  ])('$file exports Draco+WebP, PBR maps, Hog Rash anchors, and stays within budget', ({ file, maxBytes, maxMeshes }) => {
    const { byteLength, json } = readGlb(file);
    expect(byteLength).toBeLessThan(maxBytes);
    expect(json.extensionsUsed).toContain('EXT_texture_webp');
    expect(json.extensionsUsed).toContain('KHR_draco_mesh_compression');
    expect(hasPbrTriplet(json)).toBe(true);
    expect((json.meshes ?? []).length).toBeLessThanOrEqual(maxMeshes);
    assertAllMeshAttributes(file, json);

    const names = new Set((json.nodes ?? []).map((n) => n.name ?? ''));
    for (const anchor of [...HOG_RASH_BIKE_ANCHORS, 'TireFL', 'TireFR', 'RimFL', 'RimFR', 'WheelFL', 'WheelFR']) {
      expect(names.has(anchor), `${file} missing node ${anchor}`).toBe(true);
    }
  });

  it('combat_riders.glb exports 3 skinned rider variants, weapon sockets, and all 10 NLA animations', () => {
    const { byteLength, json } = readGlb('combat_riders.glb');
    expect(byteLength).toBeLessThan(1_800_000);
    expect(json.extensionsUsed).toContain('EXT_texture_webp');
    expect(json.extensionsUsed ?? []).not.toContain('KHR_draco_mesh_compression');
    expect(hasPbrTriplet(json)).toBe(true);
    expect((json.skins ?? []).length).toBeGreaterThanOrEqual(1);
    assertAllMeshAttributes('combat_riders.glb', json);
    for (const mesh of json.meshes ?? []) {
      for (const prim of mesh.primitives ?? []) {
        expect(prim.attributes?.JOINTS_0, `combat_riders:${mesh.name} missing JOINTS_0`).toBeDefined();
        expect(prim.attributes?.WEIGHTS_0, `combat_riders:${mesh.name} missing WEIGHTS_0`).toBeDefined();
      }
    }

    expect(isChildOf(json, 'Hand_R', 'WeaponSocket_R')).toBe(true);
    expect(isChildOf(json, 'Hand_L', 'WeaponSocket_L')).toBe(true);
    for (const prefix of ['Rider_Player', 'Rider_Rival', 'Rider_Patrol']) {
      const count = (json.nodes ?? []).filter((n) => n.mesh !== undefined && n.name?.startsWith(prefix)).length;
      expect(count, `${prefix} mesh count`).toBeGreaterThan(0);
      expect(count, `${prefix} mesh count`).toBeLessThanOrEqual(6);
    }

    const anims = new Set((json.animations ?? []).map((a) => a.name ?? ''));
    for (const clip of [
      'RideIdle',
      'LeanLeft',
      'LeanRight',
      'SwingRight_Light',
      'SwingLeft_Light',
      'SwingRight_Heavy',
      'SwingLeft_Heavy',
      'KickRight',
      'KickLeft',
      'HitReact',
    ]) {
      expect(anims.has(clip), `combat_riders missing animation ${clip}`).toBe(true);
    }
  });

  it('weapons.glb exports 6 melee weapons (<= 2 meshes each, Draco+WebP, < 600 KB)', () => {
    const { byteLength, json } = readGlb('weapons.glb');
    expect(byteLength).toBeLessThan(600_000);
    expect(json.extensionsUsed).toContain('EXT_texture_webp');
    expect(json.extensionsUsed).toContain('KHR_draco_mesh_compression');
    expect(hasPbrTriplet(json)).toBe(true);
    assertAllMeshAttributes('weapons.glb', json);

    const nodes = json.nodes ?? [];
    const meshes = json.meshes ?? [];
    const expected = [
      'Weapon_Chain',
      'Weapon_Bat',
      'Weapon_Crowbar',
      'Weapon_Wrench',
      'Weapon_Rebar',
      'Weapon_Cone',
    ];
    for (const name of expected) {
      const rootNode = nodes.find((n) => n.name === name);
      expect(rootNode, `missing ${name}`).toBeDefined();
      const children = rootNode?.children ?? [];
      expect(children.length, `${name} mesh count`).toBeGreaterThan(0);
      expect(children.length, `${name} mesh count`).toBeLessThanOrEqual(2);
      for (const ci of children) {
        expect(nodes[ci]?.mesh, `${nodes[ci]?.name} must hold a mesh`).toBeDefined();
        const prims = meshes[nodes[ci]!.mesh!]?.primitives ?? [];
        expect(prims.length, `${nodes[ci]?.name} must be single-primitive`).toBe(1);
      }
    }
  });

  it('highway_props.glb exports 10 grounded props (<= 3 single-primitive meshes each, Draco+WebP, < 1.2 MB)', () => {
    const { byteLength, json } = readGlb('highway_props.glb');
    expect(byteLength).toBeLessThan(1_200_000);
    expect(json.extensionsUsed).toContain('EXT_texture_webp');
    expect(json.extensionsUsed).toContain('KHR_draco_mesh_compression');
    expect(hasPbrTriplet(json)).toBe(true);
    assertAllMeshAttributes('highway_props.glb', json);

    const nodes = json.nodes ?? [];
    const meshes = json.meshes ?? [];
    const expected = [
      'Prop_GuardrailPost',
      'Prop_HighwaySignGantry',
      'Prop_MileMarker',
      'Prop_StuntRamp',
      'Prop_RoadBarrier',
      'Prop_DouglasFir',
      'Prop_RedRockMesa',
      'Prop_HighwayLamp',
      'Prop_OilSlickBarrel',
      'Prop_SpeedBoostArch',
    ];
    for (const name of expected) {
      const rootNode = nodes.find((n) => n.name === name);
      expect(rootNode, `missing ${name}`).toBeDefined();
      const children = rootNode?.children ?? [];
      expect(children.length, `${name} mesh count`).toBeGreaterThan(0);
      expect(children.length, `${name} mesh count`).toBeLessThanOrEqual(3);
      for (const ci of children) {
        const prims = meshes[nodes[ci]?.mesh ?? -1]?.primitives ?? [];
        expect(prims.length, `${nodes[ci]?.name} must be single-primitive`).toBe(1);
      }
    }
  });
});
