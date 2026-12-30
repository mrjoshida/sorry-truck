#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = join(ROOT, 'dist');
const SHARED_PUBLIC_DIR = join(ROOT, 'packages/assets/public');

const APPS = [
  { pkg: '@sorry-truck/hub', srcDist: 'apps/hub/dist', dest: '' },
  { pkg: '@sorry-truck/small-earth', srcDist: 'apps/small-earth/dist', dest: 'sorry-world' },
  { pkg: '@sorry-truck/hog-rash', srcDist: 'apps/hog-rash/dist', dest: 'hog-rash' },
];

const REQUIRED_OUTPUTS = [
  'index.html',
  'sorry-world/index.html',
  'hog-rash/index.html',
  'version.json',
  '404.html',
  'assets/models/sorry_truck.glb',
  'assets/decoders/draco/draco_decoder.wasm',
  'assets/decoders/basis/basis_transcoder.wasm',
];

async function main() {
  const buildId =
    process.env.SORRY_BUILD_ID ||
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  await rm(DIST_DIR, { recursive: true, force: true });
  await mkdir(DIST_DIR, { recursive: true });

  for (const app of APPS) {
    console.log(`Building ${app.pkg} (buildId=${buildId})...`);
    const res = spawnSync('pnpm', ['--filter', app.pkg, 'build'], {
      cwd: ROOT,
      stdio: 'inherit',
      env: {
        ...process.env,
        SORRY_BUILD_ID: buildId,
        SKIP_PUBLIC_COPY: '1',
      },
    });
    if (res.error) throw res.error;
    if (res.status !== 0) {
      throw new Error(`Build failed for ${app.pkg} with exit code ${res.status}`);
    }
  }

  // Copy shared assets once into root dist/
  await cp(SHARED_PUBLIC_DIR, DIST_DIR, { recursive: true });

  // Copy each built app into its destination slot inside root dist/
  for (const app of APPS) {
    const from = join(ROOT, app.srcDist);
    const to = app.dest ? join(DIST_DIR, app.dest) : DIST_DIR;
    await mkdir(to, { recursive: true });
    await cp(from, to, { recursive: true });
  }

  // Write canonical root version.json matching the injected __BUILD_ID__
  await writeFile(join(DIST_DIR, 'version.json'), `${JSON.stringify({ buildId })}\n`, 'utf-8');

  for (const rel of REQUIRED_OUTPUTS) {
    const full = join(DIST_DIR, rel);
    if (!existsSync(full)) {
      throw new Error(`Missing required assembled dist output: ${rel}`);
    }
  }

  console.log(`Assembled dist/ cleanly (buildId=${buildId}, ${APPS.length} app(s)).`);
}

main().catch((err) => {
  console.error('assemble_dist failed:', err);
  process.exit(1);
});
