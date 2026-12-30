import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MODELS_DIR = fileURLToPath(
  new URL('../../../packages/assets/public/assets/models', import.meta.url),
);
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildThePackChopperModel } from '../src/entities/ThePackChopperModel';
import { isValidTruckVariant } from '../src/entities/SorryTruck';
import { getRigFlavor, getStuntTrickLabel } from '@sorry-truck/shared/flavor/VariantFlavor';

function countVisibleMeshes(root: THREE.Object3D): number {
  let count = 0;
  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (!cur.visible) return;
      cur = cur.parent;
    }
    count++;
  });
  return count;
}

describe('THE_PACK Skeleton Chopper model & GLB contract', () => {
  it('registers the-pack as a valid TruckVariant', () => {
    expect(isValidTruckVariant('the-pack')).toBe(true);
    expect(isValidTruckVariant('pit-viper')).toBe(true);
    expect(isValidTruckVariant('skull')).toBe(true);
    expect(isValidTruckVariant('unknown-rig')).toBe(false);
  });

  it('exposes every required SorryTruck & HOG CAM named node in procedural fallback', () => {
    const model = buildThePackChopperModel();
    const requiredNodes = [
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
      'WheelFL',
      'WheelFR',
      'HeadlightsIntact',
      'HeadlightsBroken',
      'StackTipL',
      'StackTipR',
    ];
    for (const name of requiredNodes) {
      expect(model.getObjectByName(name), `missing ${name}`).toBeTruthy();
    }

    const fork = model.getObjectByName('WheelPivotFL');
    expect(fork?.getObjectByName('HeadlightsIntact')).toBeTruthy();
    expect(fork?.getObjectByName('HeadlightsBroken')).toBeTruthy();

    let visorTransparent = false;
    model.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mat = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
      if (mat?.name === 'SunglassesLens' && mat.transparent && mat.opacity < 1) {
        visorTransparent = true;
      }
    });
    expect(visorTransparent).toBe(true);
  });

  it('fits strictly within draw-call budget (<= 34 intact, <= 38 max damaged)', () => {
    const model = buildThePackChopperModel();
    const intactDrawCalls = countVisibleMeshes(model);
    expect(intactDrawCalls).toBeGreaterThan(8);
    expect(intactDrawCalls).toBeLessThanOrEqual(34);

    // Enable both damage stages and verify worst-case draw calls stay well under <= 38 Facecam cap
    const dmg1 = model.getObjectByName('DamageStage1');
    const dmg2 = model.getObjectByName('DamageStage2');
    if (dmg1) dmg1.visible = true;
    if (dmg2) dmg2.visible = true;
    const damagedDrawCalls = countVisibleMeshes(model);
    expect(damagedDrawCalls).toBeLessThanOrEqual(38);
  });

  it('the_pack_chopper.glb satisfies node hierarchy, transparent visor, size, and draw-call contracts', () => {
    interface GltfMaterial {
      name?: string;
      alphaMode?: string;
      pbrMetallicRoughness?: { baseColorFactor?: [number, number, number, number] };
    }
    interface GltfJson {
      meshes?: Array<{ name?: string; primitives?: Array<{ material?: number }> }>;
      nodes?: Array<{ name?: string; mesh?: number; children?: number[] }>;
      materials?: GltfMaterial[];
    }

    const fullPath = resolve(MODELS_DIR, 'the_pack_chopper.glb');
    const buf = readFileSync(fullPath);
    expect(buf.byteLength).toBeGreaterThan(0);
    expect(buf.byteLength).toBeLessThan(2.5 * 1024 * 1024);

    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    expect(view.getUint32(0, true)).toBe(0x46546c67);
    const chunkLen = view.getUint32(12, true);
    expect(view.getUint32(16, true)).toBe(0x4e4f534a);
    const gltf = JSON.parse(new TextDecoder().decode(buf.subarray(20, 20 + chunkLen))) as GltfJson;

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
      'WheelFL',
      'WheelFR',
      'HeadlightsIntact',
      'HeadlightsBroken',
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

    expect(isDescendant('WheelPivotFL', 'HeadlightsIntact')).toBe(true);
    expect(isDescendant('WheelPivotFL', 'HeadlightsBroken')).toBe(true);
    expect(isDescendant('WheelPivotFL', 'WheelFL')).toBe(true);
    expect(isDescendant('WheelPivotFR', 'WheelFR')).toBe(true);

    const mats = gltf.materials ?? [];
    const visorMat = mats.find((m) => m.name === 'SunglassesLens');
    const eyeMat = mats.find((m) => m.name === 'GlowingEyePupil');
    expect(visorMat, 'missing SunglassesLens material').toBeTruthy();
    expect(eyeMat, 'missing GlowingEyePupil material').toBeTruthy();
    expect(visorMat?.alphaMode).toBe('BLEND');

    const countVisible = (hiddenNames: Set<string>): number => {
      const hiddenIdx = new Set<number>();
      const mark = (idx: number) => {
        hiddenIdx.add(idx);
        for (const c of nodes[idx]?.children ?? []) mark(c);
      };
      for (const h of hiddenNames) {
        const idx = byName.get(h);
        if (idx !== undefined) mark(idx);
      }
      let calls = 0;
      nodes.forEach((n, idx) => {
        if (hiddenIdx.has(idx) || n.mesh === undefined) return;
        calls += Math.max(1, meshes[n.mesh]?.primitives?.length ?? 0);
      });
      return calls;
    };

    const intactCalls = countVisible(new Set(['DamageStage1', 'DamageStage2', 'HeadlightsBroken']));
    const damagedCalls = countVisible(new Set(['HeadlightsIntact']));
    expect(intactCalls).toBeLessThanOrEqual(34);
    expect(damagedCalls).toBeLessThanOrEqual(38);
  });

  it('keeps THE_PACK flavor copy free of em dashes and en dashes', () => {
    const flavor = getRigFlavor('the-pack');
    const strings = [
      flavor.facecamLabel,
      flavor.sorryBtnMain,
      flavor.wheeliePopup,
      flavor.bustedSubtitle,
      flavor.facecamIdle,
      flavor.facecamYell,
      flavor.facecamWince,
      flavor.facecamBusted,
      flavor.stunt180Label,
      flavor.stunt360Label,
      flavor.stunt540Label,
      flavor.stunt720Label,
      flavor.stunt1080Label,
      flavor.stuntMegaLabel,
      flavor.headlineHorn,
      flavor.headlineBusted,
      ...flavor.sorryPopupPool,
      ...flavor.clibbinsPopupPool,
      ...flavor.facecamTiers,
    ];
    for (const s of strings) {
      expect(s).not.toMatch(/[\u2013\u2014]/);
    }

    const skullFlavor = getRigFlavor('skull');
    expect(getStuntTrickLabel(skullFlavor, { id: 'spin180', nominalDegrees: 180 })).toBe(
      skullFlavor.stunt180Label,
    );
    expect(getStuntTrickLabel(skullFlavor, { id: 'spin360', nominalDegrees: 360 })).toBe(
      skullFlavor.stunt360Label,
    );
    expect(getStuntTrickLabel(skullFlavor, { id: 'spin540', nominalDegrees: 540 })).toBe(
      skullFlavor.stunt540Label,
    );
    expect(getStuntTrickLabel(skullFlavor, { id: 'spin720', nominalDegrees: 720 })).toBe(
      skullFlavor.stunt720Label,
    );
    expect(getStuntTrickLabel(skullFlavor, { id: 'spin1080', nominalDegrees: 1080 })).toBe(
      skullFlavor.stunt1080Label,
    );
    expect(getStuntTrickLabel(skullFlavor, { id: 'spin1080', nominalDegrees: 1440 })).toBe(
      `1440 ${skullFlavor.stuntMegaLabel}`,
    );

    expect(getStuntTrickLabel(flavor, { id: 'spin180', nominalDegrees: 180 })).toBe(
      flavor.stunt180Label,
    );
    expect(getStuntTrickLabel(flavor, { id: 'spin360', nominalDegrees: 360 })).toBe(
      flavor.stunt360Label,
    );
    expect(getStuntTrickLabel(flavor, { id: 'spin540', nominalDegrees: 540 })).toBe(
      flavor.stunt540Label,
    );
    expect(getStuntTrickLabel(flavor, { id: 'spin720', nominalDegrees: 720 })).toBe(
      flavor.stunt720Label,
    );
    expect(getStuntTrickLabel(flavor, { id: 'spin1080', nominalDegrees: 1080 })).toBe(
      flavor.stunt1080Label,
    );
    expect(getStuntTrickLabel(flavor, { id: 'spin1080', nominalDegrees: 1440 })).toBe(
      `1440 ${flavor.stuntMegaLabel}`,
    );
  });
});
