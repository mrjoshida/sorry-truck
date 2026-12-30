import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const MODELS_DIR = fileURLToPath(new URL('../public/assets/models', import.meta.url));

interface GltfJson {
  meshes?: Array<{ name?: string }>;
  nodes?: Array<{ name?: string }>;
  materials?: Array<{ name?: string }>;
}

function readGlbContract(fileName: string): { byteLength: number; json: GltfJson } {
  const fullPath = resolve(MODELS_DIR, fileName);
  const buf = readFileSync(fullPath);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== 0x46546c67) {
    throw new Error(`${fileName}: invalid glTF binary magic 0x${magic.toString(16)}`);
  }
  const chunkLen = view.getUint32(12, true);
  const chunkType = view.getUint32(16, true);
  if (chunkType !== 0x4e4f534a) {
    throw new Error(`${fileName}: first GLB chunk is not JSON`);
  }
  const jsonText = new TextDecoder().decode(buf.subarray(20, 20 + chunkLen));
  return { byteLength: buf.byteLength, json: JSON.parse(jsonText) as GltfJson };
}

describe('Police vehicle GLB contracts', () => {
  for (const fileName of ['swat_van.glb', 'state_interceptor.glb', 'heavy_enforcer.glb']) {
    it(`${fileName} stays within size/mesh budgets and exposes shadow and strobe contracts`, () => {
      const { byteLength, json } = readGlbContract(fileName);
      expect(byteLength).toBeGreaterThan(0);
      expect(byteLength).toBeLessThan(600 * 1024);

      const meshes = json.meshes ?? [];
      expect(meshes.length).toBeGreaterThan(0);
      expect(meshes.length).toBeLessThanOrEqual(10);

      const nodeNames = new Set((json.nodes ?? []).map((n) => n.name).filter(Boolean));
      expect(nodeNames.has('BodyFront')).toBe(true);
      expect(nodeNames.has('BodyMid')).toBe(true);

      const matNames = new Set((json.materials ?? []).map((m) => m.name).filter(Boolean));
      expect(matNames.has('LightRed')).toBe(true);
      expect(matNames.has('LightBlue')).toBe(true);
    });
  }
});
