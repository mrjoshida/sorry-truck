#!/usr/bin/env node
import { copyFile, mkdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ASSETS_PKG_DIR = resolve(SCRIPT_DIR, '..');
const OUT_ROOT = join(ASSETS_PKG_DIR, 'public/assets/decoders');

const require = createRequire(import.meta.url);
const gltfLoaderPath = require.resolve('three/examples/jsm/loaders/GLTFLoader.js', {
  paths: [ASSETS_PKG_DIR, resolve(ASSETS_PKG_DIR, '../..')],
});
const threeRoot = resolve(dirname(gltfLoaderPath), '../../..');

const COPIES = [
  {
    srcDir: join(threeRoot, 'examples/jsm/libs/draco/gltf'),
    destDir: join(OUT_ROOT, 'draco'),
    files: ['draco_decoder.wasm', 'draco_wasm_wrapper.js', 'draco_decoder.js'],
  },
  {
    srcDir: join(threeRoot, 'examples/jsm/libs/basis'),
    destDir: join(OUT_ROOT, 'basis'),
    files: ['basis_transcoder.js', 'basis_transcoder.wasm'],
  },
];

async function copyIfNeeded(src, dest) {
  if (existsSync(dest)) {
    const [srcStat, destStat] = await Promise.all([stat(src), stat(dest)]);
    if (srcStat.size === destStat.size && destStat.mtimeMs >= srcStat.mtimeMs) {
      return false;
    }
  }
  await copyFile(src, dest);
  return true;
}

async function main() {
  let copied = 0;
  let total = 0;
  for (const group of COPIES) {
    await mkdir(group.destDir, { recursive: true });
    for (const file of group.files) {
      const src = join(group.srcDir, file);
      const dest = join(group.destDir, file);
      if (!existsSync(src)) {
        throw new Error(`Missing Three.js decoder file: ${src}`);
      }
      total++;
      if (await copyIfNeeded(src, dest)) {
        copied++;
      }
    }
  }
  console.log(`Synced ${total} Three.js decoder files (${copied} updated) into ${OUT_ROOT}`);
}

main().catch((err) => {
  console.error('Failed to sync Three.js decoders:', err);
  process.exit(1);
});
