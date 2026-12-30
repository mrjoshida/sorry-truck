#!/usr/bin/env node
/**
 * Repeatable 3-Run Restart Soak Test + Mid-Encode Cancellation Check.
 * Portable across machines (uses Playwright resolution or CHROMIUM_PATH, zero hardcoded user paths).
 *
 * Verifies against QA_URL (default http://127.0.0.1:8080):
 *  - 3 consecutive full runs (start -> drive/chaos -> BUSTED -> async GIF ready -> PLAY AGAIN)
 *  - Flat matched-checkpoint draw calls (spread <= 2, peak < 520, facecam <= 42)
 *  - Flat GPU geometry/texture counts (delta <= 2 across runs)
 *  - Bounded JS heap growth (via CDP HeapProfiler.collectGarbage + Performance.getMetrics)
 *  - perfTier remains 'high' across all 3 runs
 *  - Early PLAY AGAIN during async GIF encoding cancels cleanly with zero console errors
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const URL = process.env.QA_URL || 'http://127.0.0.1:8080/sorry-world/';

function findChromium() {
  if (process.env.CHROMIUM_PATH && existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH;
  }
  const pwCache = join(homedir(), 'Library/Caches/ms-playwright');
  const candidates = [
    join(pwCache, 'chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
    join(pwCache, 'chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return undefined;
}

async function waitFrames(page, count = 12) {
  await page.evaluate((n) => new Promise((resolve) => {
    let left = n;
    const tick = () => {
      left--;
      if (left <= 0) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }), count);
}

async function getJsHeapMB(cdp) {
  await cdp.send('HeapProfiler.collectGarbage');
  const { metrics } = await cdp.send('Performance.getMetrics');
  const used = metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0;
  return Number((used / (1024 * 1024)).toFixed(2));
}

async function sampleCadenceWindow(page, frames = 6) {
  const arr = [];
  for (let i = 0; i < frames; i++) {
    await waitFrames(page, 1);
    arr.push(await page.evaluate(() => window.__sorryTruck.getPerfStats()));
  }
  const minDc = Math.min(...arr.map((s) => s.drawCalls));
  const maxDc = Math.max(...arr.map((s) => s.drawCalls));
  const maxFacecam = Math.max(...arr.map((s) => s.facecamDrawCalls));
  const last = arr[arr.length - 1];
  return {
    minDrawCalls: minDc,
    maxDrawCalls: maxDc,
    maxFacecam,
    geometries: last.geometries,
    textures: last.textures,
    perfTier: last.perfTier,
    frameMsAvg: last.frameMsAvg,
  };
}

async function playAndBustRun(page, cdp, runIdx) {
  if (runIdx === 1) {
    await page.click('#btn-start-game');
  } else {
    await page.click('#btn-play-again');
  }

  await page.waitForFunction(() => window.__sorryTruck.getState().phase === 'playing', undefined, { timeout: 15000 });
  await page.evaluate(() => {
    window.__sorryTruck.teleportTo(0, 0, 0);
  });
  await waitFrames(page, 10);

  // Sample a full 6-frame cycle (lcm(shadow=2, reflector=3)) so cadence phase never skews comparisons
  const baseline = await sampleCadenceWindow(page, 6);

  // Drive, escalate chaos, trigger chopper swat & impact flash so HighlightRecorder records rich frames
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(950);
  await page.evaluate(() => {
    window.__sorryTruck.boostToFiveStars?.();
    window.__sorryTruck.triggerTestChopperSwat?.();
    window.__sorryTruck.applyDamage?.(18);
  });
  await page.waitForTimeout(1050);
  await page.keyboard.up('KeyW');

  const midPerf = await page.evaluate(() => window.__sorryTruck.getPerfStats());
  await page.evaluate(() => {
    window.__sorryTruck.forceBusted();
  });

  // Wait for BUSTED receipt dialog AND async GIF encode completion
  await page.waitForFunction(() => {
    const dlg = document.getElementById('busted-dialog');
    const hs = window.__sorryTruck.getHighlightSummary();
    return Boolean(dlg && dlg.open && hs.replayState === 'ready' && hs.hasReplayGif && hs.replayGifBytes > 1000);
  }, undefined, { timeout: 45000 });

  const summary = await page.evaluate(() => window.__sorryTruck.getHighlightSummary());
  const heapMB = await getJsHeapMB(cdp);

  const row = {
    run: runIdx,
    baselineMinDc: baseline.minDrawCalls,
    baselineMaxDc: baseline.maxDrawCalls,
    baselineMaxFacecam: baseline.maxFacecam,
    midDrawCalls: midPerf.drawCalls,
    midFacecam: midPerf.facecamDrawCalls,
    geometries: baseline.geometries,
    textures: baseline.textures,
    perfTier: baseline.perfTier,
    midPerfTier: midPerf.perfTier,
    frameMsAvg: baseline.frameMsAvg,
    replayFrames: summary.frameCount,
    replayGifBytes: summary.replayGifBytes,
    replayLabel: summary.bestLabel,
    heapMB,
  };
  console.log(`[soak_run_${runIdx}]`, JSON.stringify(row));
  return row;
}

async function main() {
  console.log('Running 3-run restart soak test against:', URL);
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
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    await cdp.send('HeapProfiler.enable');

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.error('[console error]', msg.text());
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      console.error('[page error]', err.message);
      pageErrors.push(err.message);
    });
    page.on('response', (resp) => {
      if (resp.status() >= 400 && !resp.url().includes('favicon.ico')) {
        console.error('[http error]', resp.status(), resp.url());
        httpErrors.push(`${resp.status()} ${resp.url()}`);
      }
    });

    await page.goto(URL, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__sorryTruck), undefined, { timeout: 25000 });

    const r1 = await playAndBustRun(page, cdp, 1);
    const r2 = await playAndBustRun(page, cdp, 2);
    const r3 = await playAndBustRun(page, cdp, 3);

    // Phase 2: Early restart mid-encode cancellation test (Run 4)
    await page.click('#btn-play-again');
    await page.waitForFunction(() => window.__sorryTruck.getState().phase === 'playing', undefined, { timeout: 15000 });
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(1100);
    await page.evaluate(() => {
      window.__sorryTruck.boostToFiveStars?.();
      window.__sorryTruck.triggerTestChopperSwat?.();
    });
    await page.waitForTimeout(1100);
    await page.keyboard.up('KeyW');
    await page.evaluate(() => {
      window.__sorryTruck.forceBusted();
    });

    // Click PLAY AGAIN from inside the page the instant async encoding starts (before chunked encode finishes)
    const preCancel = await page.evaluate(() => new Promise((resolve, reject) => {
      const deadline = performance.now() + 15000;
      const poll = () => {
        const dlg = document.getElementById('busted-dialog');
        const hs = window.__sorryTruck.getHighlightSummary();
        if (dlg && dlg.open && (hs.replayState === 'loading' || hs.isReplayEncoding)) {
          const snap = { replayState: hs.replayState, isReplayEncoding: hs.isReplayEncoding, frameCount: hs.frameCount };
          document.getElementById('btn-play-again')?.click();
          resolve(snap);
          return;
        }
        if (performance.now() > deadline) {
          reject(new Error(`Timed out waiting for async replay encoding state; last=${JSON.stringify(hs)}`));
          return;
        }
        requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    }));
    await page.waitForFunction(() => window.__sorryTruck.getState().phase === 'playing', undefined, { timeout: 15000 });
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(1100);
    await page.keyboard.up('KeyW');

    const postCancel = await page.evaluate(() => {
      const gifEl = document.getElementById('rcpt-replay-gif');
      const btn = document.getElementById('btn-save-gif');
      return {
        phase: window.__sorryTruck.getState().phase,
        hs: window.__sorryTruck.getHighlightSummary(),
        gifHasSrc: Boolean(gifEl?.getAttribute('src')),
        gifHidden: Boolean(gifEl?.classList.contains('hidden')),
        btnDisabled: Boolean(btn?.disabled),
      };
    });
    console.log('[early_restart_cancel]', JSON.stringify({ preCancel, postCancel }));

    await context.close();

    const runs = [r1, r2, r3];
    const minDcValues = runs.map((r) => r.baselineMinDc);
    const maxDcValues = runs.map((r) => r.baselineMaxDc);
    const minDcSpread = Math.max(...minDcValues) - Math.min(...minDcValues);
    const maxDcSpread = Math.max(...maxDcValues) - Math.min(...maxDcValues);
    const dcSpread = Math.max(minDcSpread, maxDcSpread);
    const peakDrawCalls = Math.max(...runs.flatMap((r) => [r.baselineMaxDc, r.midDrawCalls]));
    const maxFacecam = Math.max(...runs.flatMap((r) => [r.baselineMaxFacecam, r.midFacecam]));
    const geoWarmupDelta = r2.geometries - r1.geometries;
    const texWarmupDelta = r2.textures - r1.textures;
    const geoSteadyDelta = r3.geometries - r2.geometries;
    const texSteadyDelta = r3.textures - r2.textures;
    const heapDelta13 = Number((r3.heapMB - r1.heapMB).toFixed(2));
    const heapDelta23 = Number((r3.heapMB - r2.heapMB).toFixed(2));

    console.log(
      `SOAK SUMMARY: drawSpread=${dcSpread} (min=${minDcValues.join(',')}, max=${maxDcValues.join(',')}) peakDrawCalls=${peakDrawCalls} maxFacecam=${maxFacecam} geo=${r1.geometries}->${r2.geometries}->${r3.geometries} (warmup=+${geoWarmupDelta}, steady=${geoSteadyDelta}) tex=${r1.textures}->${r2.textures}->${r3.textures} (warmup=+${texWarmupDelta}, steady=${texSteadyDelta}) heapMB=${r1.heapMB}->${r2.heapMB}->${r3.heapMB} (d13=${heapDelta13}MB, d23=${heapDelta23}MB)`,
    );

    const failures = [];
    if (consoleErrors.length) failures.push(`console errors: ${consoleErrors.join(' | ')}`);
    if (pageErrors.length) failures.push(`page errors: ${pageErrors.join(' | ')}`);
    if (httpErrors.length) failures.push(`http errors: ${httpErrors.join(' | ')}`);
    if (dcSpread > 2) failures.push(`matched baseline drawCalls spread > 2: ${dcSpread} (min=${minDcValues.join(',')}, max=${maxDcValues.join(',')})`);
    if (peakDrawCalls >= 520) failures.push(`peakDrawCalls exceeded 520: ${peakDrawCalls}`);
    if (maxFacecam > 42) failures.push(`maxFacecam exceeded 42: ${maxFacecam}`);
    if (geoSteadyDelta > 2) failures.push(`steady-state geometry leak R2->R3: +${geoSteadyDelta}`);
    if (texSteadyDelta > 2) failures.push(`steady-state texture leak R2->R3: +${texSteadyDelta}`);
    if (heapDelta13 > 12) failures.push(`JS heap growth R1->R3 too high: +${heapDelta13}MB > 12MB`);
    if (heapDelta23 > 6) failures.push(`JS heap growth R2->R3 too high: +${heapDelta23}MB > 6MB`);
    if (runs.some((r) => r.perfTier !== 'high')) failures.push(`perfTier dropped below high: ${runs.map((r) => r.perfTier).join(',')}`);
    if (postCancel.phase !== 'playing') failures.push(`early restart phase expected playing, got ${postCancel.phase}`);
    if (postCancel.hs.replayState !== 'idle') failures.push(`early restart replayState expected idle, got ${postCancel.hs.replayState}`);
    if (postCancel.hs.isReplayEncoding) failures.push('early restart left isReplayEncoding === true');
    if (postCancel.gifHasSrc || !postCancel.gifHidden || !postCancel.btnDisabled) {
      failures.push(`early restart modal replay not cleared cleanly: ${JSON.stringify(postCancel)}`);
    }

    if (failures.length > 0) {
      console.error('RESTART SOAK FAILED:', failures);
      process.exit(1);
    }
    console.log('RESTART SOAK PASSED!');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('RESTART SOAK ERROR:', err);
  process.exit(1);
});
