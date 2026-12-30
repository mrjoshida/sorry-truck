#!/usr/bin/env node
/**
 * 5-Star Performance Soak Audit against local (:8080) or live Cloudflare URL.
 * Measures REAL total draw calls (main + bloom + reflector + shadows + facecam),
 * GPU geometry/texture stability after initial warmup, frame-time trend, and zero errors.
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const URL = process.env.QA_URL || 'http://127.0.0.1:8080/sorry-world/';

function findChromium() {
  const pwCache = join(homedir(), 'Library/Caches/ms-playwright');
  const candidates = [
    process.env.CHROMIUM_PATH,
    join(pwCache, 'chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
    join(pwCache, 'chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return undefined;
}

async function main() {
  console.log('Running 5-star perf soak audit against:', URL);
  const browser = await chromium.launch({
    executablePath: findChromium(),
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.error('[browser console error]', msg.text());
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      console.error('[browser page error]', err.message);
      pageErrors.push(err.message);
    });
    page.on('response', (resp) => {
      if (resp.status() >= 400 && !resp.url().includes('favicon.ico')) {
        console.error('[browser http error]', resp.status(), resp.url());
        httpErrors.push(`${resp.status()} ${resp.url()}`);
      }
    });

    await page.goto(URL, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__sorryTruck), undefined, { timeout: 25000 });
    await page.click('#btn-start-game');
    await page.waitForFunction(() => window.__sorryTruck.getState().phase === 'playing', undefined, { timeout: 15000 });
    await page.evaluate(() => {
      window.__sorryTruck.boostToFiveStars?.();
    });
    await page.keyboard.down('KeyW');

    const sample = async (label) => {
      const s = await page.evaluate(() => window.__sorryTruck.getPerfStats());
      console.log(`[${label}]`, JSON.stringify(s));
      return s;
    };
    const st0 = await page.evaluate(() => window.__sorryTruck.getState());
    console.log('[after_boost]', JSON.stringify({ phase: st0.phase, maxStars: st0.maxStars, apologiesOwed: st0.apologiesOwed }));

    // Wait until full 10-SUV convoy has spawned before checking steady-state memory & frame stability
    await page.waitForFunction(() => window.__sorryTruck.getPerfStats().policeCount >= 10, undefined, { timeout: 45000 });
    await page.keyboard.press('Space');
    const s1 = await sample('convoy10_t0');

    await page.waitForTimeout(3000);
    await page.keyboard.press('Space');
    const s2 = await sample('convoy10_t3s');

    await page.waitForTimeout(4000);
    await page.keyboard.press('Space');
    const s3 = await sample('convoy10_t7s');
    // Sample 6 quick ticks (220ms apart) to capture shadow-pass vs non-shadow-pass draw call oscillation
    const samples = [s1, s2, s3];
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(220);
      samples.push(await sample(`probe_${i}`));
    }
    await page.keyboard.up('KeyW');

    await context.close();

    if (consoleErrors.length || pageErrors.length || httpErrors.length) {
      console.error('Console errors:', consoleErrors);
      console.error('Page errors:', pageErrors);
      console.error('HTTP errors:', httpErrors);
      process.exit(1);
    }

    const peakDrawCalls = Math.max(...samples.map((x) => x.drawCalls));
    const maxFacecamDrawCalls = Math.max(...samples.map((x) => x.facecamDrawCalls));
    const maxProbeGeoDelta = Math.max(...samples.slice(2).map((x) => x.geometries)) - s2.geometries;
    const maxProbeTexDelta = Math.max(...samples.slice(2).map((x) => x.textures)) - s2.textures;
    const geoDelta = s3.geometries - s2.geometries;
    const texDelta = s3.textures - s2.textures;
    console.log(
      `SUMMARY: totalDrawCalls=${s3.drawCalls} peakDrawCalls=${peakDrawCalls} (main=${s3.mainDrawCalls}, facecam=${s3.facecamDrawCalls}, maxFacecam=${maxFacecamDrawCalls}, duskPools=${s3.duskPoolDrawCalls ?? 'n/a'}) triangles=${s3.triangles} geo=${s1.geometries}->${s2.geometries}->${s3.geometries} (probeMaxDelta=${maxProbeGeoDelta}) tex=${s1.textures}->${s2.textures}->${s3.textures} (probeMaxDelta=${maxProbeTexDelta}) frameMs=${s1.frameMsAvg}->${s2.frameMsAvg}->${s3.frameMsAvg} police=${s3.policeCount}`,
    );

    const failures = [];
    if (peakDrawCalls >= 520) failures.push(`peak drawCalls budget exceeded: ${peakDrawCalls} >= 520`);
    if (maxFacecamDrawCalls > 42) failures.push(`facecam drawCalls budget exceeded: ${maxFacecamDrawCalls} > 42`);
    if (geoDelta > 15) failures.push(`geometry leak detected in steady state: +${geoDelta} (${s2.geometries} -> ${s3.geometries})`);
    if (texDelta > 5) failures.push(`texture leak detected in steady state: +${texDelta} (${s2.textures} -> ${s3.textures})`);
    const maxAllowedMs = s2.frameMsAvg * 1.45 + 15.0;
    if (s3.frameMsAvg > maxAllowedMs) {
      failures.push(`frame-time degradation: t3s ${s2.frameMsAvg}ms -> t7s ${s3.frameMsAvg}ms (limit ${maxAllowedMs.toFixed(1)}ms)`);
    }

    if (failures.length > 0) {
      console.error('PERF AUDIT FAILED:', failures);
      process.exit(1);
    }
    console.log('PERF AUDIT PASSED (UNDER 520 STRICT PEAK)!');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('PERF AUDIT ERROR:', err);
  process.exit(1);
});
