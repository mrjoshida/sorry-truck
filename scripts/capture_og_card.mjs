#!/usr/bin/env node
/**
 * Captures a clean, UI-free 1280x720 screenshot of Sorry World's title backdrop
 * and processes it through scripts/generate_og_card.py into
 * packages/assets/public/og-card.png (< 400 KB).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const QA_URL = process.env.QA_URL || 'http://127.0.0.1:8094/sorry-world/';

function findChromium() {
  if (process.env.CHROMIUM_PATH && existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH;
  }
  const pwCache = join(homedir(), 'Library/Caches/ms-playwright');
  const candidates = [
    join(pwCache, 'chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
    join(pwCache, 'chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return undefined;
}

async function main() {
  const workDir = mkdtempSync(join(tmpdir(), 'sorry-og-'));
  const rawPng = join(workDir, 'og_raw.png');
  const browser = await chromium.launch({
    executablePath: findChromium(),
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    await page.goto(QA_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__sorryTruck), { timeout: 25000 });
    await page.evaluate(async () => {
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => requestAnimationFrame(r));
      }
      for (const id of ['title-overlay', 'cinema-top', 'cinema-bottom']) {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
      }
      for (let i = 0; i < 4; i++) {
        await new Promise((r) => requestAnimationFrame(r));
      }
    });
    await page.screenshot({ path: rawPng });
    await ctx.close();

    const gen = spawnSync(
      'uv',
      ['run', '--with', 'pillow', 'python', join(ROOT, 'scripts/generate_og_card.py')],
      {
        cwd: ROOT,
        stdio: 'inherit',
        env: { ...process.env, OG_SRC_PATH: rawPng },
      },
    );
    if (gen.error) throw gen.error;
    if (gen.status !== 0) {
      throw new Error(`generate_og_card.py exited with status ${gen.status}`);
    }
  } finally {
    await browser.close();
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('capture_og_card failed:', err);
  process.exit(1);
});
