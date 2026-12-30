#!/usr/bin/env node
/**
 * Zero-dependency GLB contract & compression inspector.
 * Usage: node packages/assets/scripts/inspect_glb.mjs [file1.glb ...]
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MODELS_DIR = fileURLToPath(new URL('../public/assets/models', import.meta.url));
const ANCHOR_NAMES = [
  'RiderSeatAnchor',
  'GripLeftAnchor',
  'GripRightAnchor',
  'FootpegLeftAnchor',
  'FootpegRightAnchor',
  'WeaponHolsterL',
  'WeaponHolsterR',
  'ExhaustTipL',
  'ExhaustTipR',
  'WeaponSocket_L',
  'WeaponSocket_R',
  'WheelPivotFL',
  'WheelPivotFR',
];

function inspectFile(fileName) {
  const fullPath = fileName.includes('/') ? resolve(fileName) : join(MODELS_DIR, fileName);
  const buf = readFileSync(fullPath);
  if (buf.byteLength < 20) {
    throw new Error(`${fileName}: truncated GLB (< 20 bytes)`);
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) {
    throw new Error(`${fileName}: invalid glTF magic`);
  }
  if (view.getUint32(4, true) !== 2) {
    throw new Error(`${fileName}: unsupported glTF version`);
  }
  const chunkLen = view.getUint32(12, true);
  if (chunkLen > buf.byteLength - 20 || view.getUint32(16, true) !== 0x4e4f534a) {
    throw new Error(`${fileName}: invalid JSON chunk header`);
  }
  const gltf = JSON.parse(new TextDecoder().decode(buf.subarray(20, 20 + chunkLen)));

  const nodes = gltf.nodes ?? [];
  const meshes = gltf.meshes ?? [];
  const mats = gltf.materials ?? [];
  const prims = meshes.reduce((sum, m) => sum + (m.primitives?.length ?? 0), 0);
  const withUv = meshes.filter((m) => (m.primitives ?? []).every((p) => p.attributes?.TEXCOORD_0 !== undefined)).length;
  const withNorm = meshes.filter((m) => (m.primitives ?? []).every((p) => p.attributes?.NORMAL !== undefined)).length;
  const withTan = meshes.filter((m) => (m.primitives ?? []).every((p) => p.attributes?.TANGENT !== undefined)).length;
  const normTex = mats.filter((m) => m.normalTexture !== undefined).length;
  const ormTex = mats.filter((m) => m.pbrMetallicRoughness?.metallicRoughnessTexture !== undefined).length;
  const occTex = mats.filter((m) => m.occlusionTexture !== undefined).length;
  const nodeNames = new Set(nodes.map((n) => n.name).filter(Boolean));
  const foundAnchors = ANCHOR_NAMES.filter((a) => nodeNames.has(a));
  const exts = gltf.extensionsUsed ?? [];
  const anims = (gltf.animations ?? []).map((a) => a.name);

  console.log(
    JSON.stringify({
      file: fileName,
      kb: Number((buf.byteLength / 1024).toFixed(1)),
      meshes: meshes.length,
      primitives: prims,
      uv: `${withUv}/${meshes.length}`,
      normal: `${withNorm}/${meshes.length}`,
      tangent: `${withTan}/${meshes.length}`,
      mats: mats.length,
      normalTex: normTex,
      ormTex,
      occTex,
      exts,
      anims: anims.length ? anims : undefined,
      anchors: foundAnchors.length ? foundAnchors : undefined,
    }),
  );
}

const args = process.argv.slice(2);
const targets = args.length
  ? args
  : readdirSync(MODELS_DIR)
      .filter((f) => f.endsWith('.glb'))
      .sort();
for (const t of targets) {
  inspectFile(t);
}
