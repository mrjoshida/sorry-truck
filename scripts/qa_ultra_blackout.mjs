#!/usr/bin/env node
/**
 * Portable Ultra Graphics Blackout Regression Check.
 * Boots each playable rig ('skull', 'pit-viper', 'the-pack') in Ultra mode against QA_URL
 * (default http://127.0.0.1:8080), drives high-speed impacts and apology blasts, samples
 * center 3D playfield pixels (excluding HUD chrome and after impact-flash decay), and
 * asserts zero black frames, draw calls < 520, facecam <= 42, healthy frame pacing, and
 * zero JS/WebGL/HTTP errors.
 */
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

const URL = process.env.QA_URL || 'http://127.0.0.1:8080/sorry-world/';
const RIGS = ['skull', 'pit-viper', 'the-pack'];
const MIN_CENTER_LUMA = 12;
const MIN_NON_BLACK_PCT = 50;
const MAX_FRAME_MS_AVG = 2000;

function findChromium() {
  if (process.env.CHROMIUM_PATH) {
    if (!existsSync(process.env.CHROMIUM_PATH)) {
      throw new Error(`CHROMIUM_PATH does not exist: ${process.env.CHROMIUM_PATH}`);
    }
    return process.env.CHROMIUM_PATH;
  }
  const systemCandidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const candidate of systemCandidates) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

async function waitFrames(page, count = 6, timeoutMs = 15000) {
  await page.evaluate(
    ({ n, timeout }) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`waitFrames timed out after ${timeout}ms`)), timeout);
        let left = n;
        const tick = () => {
          left--;
          if (left <= 0) {
            clearTimeout(timer);
            resolve();
          } else {
            requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
      }),
    { n: count, timeout: timeoutMs },
  );
}

/**
 * Sample strictly the center 3D playfield (22%-78% X, 18%-78% Y) so bright HUD chrome
 * never masks a black WebGL canvas.
 */
async function measurePlayfieldLuma(page) {
  const pngBuf = await page.screenshot({ type: 'png' });
  const base64 = pngBuf.toString('base64');
  return page.evaluate(async (b64) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    try {
      const sx = Math.round(bmp.width * 0.22);
      const sy = Math.round(bmp.height * 0.18);
      const sw = Math.round(bmp.width * 0.56);
      const sh = Math.round(bmp.height * 0.60);
      const w = 160;
      const h = 90;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2D canvas context unavailable');
      ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;
      let sum = 0;
      let nonBlack = 0;
      const pixels = w * h;
      for (let i = 0; i < data.length; i += 4) {
        const luma = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        sum += luma;
        if (luma > 8) nonBlack++;
      }
      return {
        meanLuma: Number((sum / pixels).toFixed(2)),
        nonBlackPct: Number(((nonBlack / pixels) * 100).toFixed(1)),
      };
    } finally {
      bmp.close();
    }
  }, base64);
}

async function checkRig(browser, rig) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];

  page.on('console', (msg) => {
    const txt = msg.text();
    if (msg.type() === 'error' || /webgl.*(error|lost|invalid)/i.test(txt)) {
      consoleErrors.push(txt);
    }
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (resp) => {
    if (resp.status() >= 400 && !resp.url().includes('favicon.ico')) {
      httpErrors.push(`${resp.status()} ${resp.url()}`);
    }
  });

  try {
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__sorryTruck), undefined, { timeout: 25000 });

    const rigGlbWait =
      rig === 'pit-viper'
        ? page
            .waitForResponse(
              (r) => r.url().includes('pit_viper_truck.glb') && r.status() === 200,
              { timeout: 15000 },
            )
            .catch(() => null)
        : rig === 'the-pack'
          ? page
              .waitForResponse(
                (r) => r.url().includes('the_pack_chopper.glb') && r.status() === 200,
                { timeout: 15000 },
              )
              .catch(() => null)
          : null;

    await page.click(`#btn-rig-${rig}`);
    if (rigGlbWait) {
      const resp = await rigGlbWait;
      if (!resp) {
        throw new Error(
          `${rig === 'pit-viper' ? 'pit_viper_truck.glb' : 'the_pack_chopper.glb'} did not finish loading with HTTP 200`,
        );
      }
      await resp.finished();
    }
    await page.waitForFunction(
      (r) => window.__sorryTruck.isRigGlbLoaded(r),
      rig,
      { timeout: 15000 },
    );
    await page.click('#btn-gfx-ultra');
    await waitFrames(page, 6);

    const titleSample = await measurePlayfieldLuma(page);
    await page.click('#btn-start-game');
    await page.waitForFunction(() => window.__sorryTruck.getState().phase === 'playing', undefined, {
      timeout: 15000,
    });
    await waitFrames(page, 6);
    const startSample = await measurePlayfieldLuma(page);

    await page.keyboard.down('KeyW');
    await page.waitForTimeout(700);
    await page.evaluate(() => {
      window.__sorryTruck.boostToFiveStars();
      window.__sorryTruck.triggerTestChopperSwat();
    });
    await page.keyboard.press('Space');
    // Allow uImpact display-space flash to decay so pure 3D WebGL pixels are tested
    await page.waitForTimeout(1000);
    await waitFrames(page, 4);
    const chaosSample = await measurePlayfieldLuma(page);

    await page.evaluate(() => {
      window.__sorryTruck.applyDamage(22);
    });
    await page.waitForTimeout(1000);
    await waitFrames(page, 4);
    await page.keyboard.up('KeyW');
    const impactSample = await measurePlayfieldLuma(page);

    const perf = await page.evaluate(() => window.__sorryTruck.getPerfStats());
    const gfx = await page.evaluate(() => window.__sorryTruck.getGraphicsQuality());

    const samples = [
      { stage: 'title', ...titleSample },
      { stage: 'start', ...startSample },
      { stage: 'chaos', ...chaosSample },
      { stage: 'impact', ...impactSample },
    ];
    const blackFrames = samples.filter(
      (s) =>
        !Number.isFinite(s.meanLuma) ||
        s.meanLuma < MIN_CENTER_LUMA ||
        !Number.isFinite(s.nonBlackPct) ||
        s.nonBlackPct < MIN_NON_BLACK_PCT,
    ).length;

    console.log(
      `[ultra_${rig}]`,
      JSON.stringify({
        gfx,
        blackFrames,
        fps: perf.fps,
        frameMsAvg: perf.frameMsAvg,
        drawCalls: perf.drawCalls,
        facecamDrawCalls: perf.facecamDrawCalls,
        samples,
        consoleErrors: consoleErrors.length,
        pageErrors: pageErrors.length,
        httpErrors: httpErrors.length,
      }),
    );

    const failures = [];
    if (gfx !== 'ultra') failures.push(`${rig}: expected ultra mode, got ${gfx}`);
    if (blackFrames > 0) failures.push(`${rig}: detected ${blackFrames} black/dark playfield frame(s)`);
    if (perf.drawCalls >= 520) failures.push(`${rig}: drawCalls=${perf.drawCalls} >= 520`);
    if (perf.facecamDrawCalls > 42) failures.push(`${rig}: facecamDrawCalls=${perf.facecamDrawCalls} > 42`);
    if (!Number.isFinite(perf.fps) || perf.fps <= 0) failures.push(`${rig}: invalid fps=${perf.fps}`);
    if (!Number.isFinite(perf.frameMsAvg) || perf.frameMsAvg > MAX_FRAME_MS_AVG) {
      failures.push(`${rig}: frameMsAvg=${perf.frameMsAvg} > ${MAX_FRAME_MS_AVG}`);
    }
    if (consoleErrors.length > 0) failures.push(`${rig}: console/WebGL errors: ${consoleErrors.join(' | ')}`);
    if (pageErrors.length > 0) failures.push(`${rig}: page errors: ${pageErrors.join(' | ')}`);
    if (httpErrors.length > 0) failures.push(`${rig}: HTTP errors: ${httpErrors.join(' | ')}`);
    return failures;
  } finally {
    await context.close();
  }
}

async function main() {
  console.log('Running Ultra blackout check against:', URL);
  const browser = await chromium.launch({
    executablePath: findChromium(),
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
    ],
  });
  try {
    const allFailures = [];
    for (const rig of RIGS) {
      const failures = await checkRig(browser, rig);
      allFailures.push(...failures);
    }
    if (allFailures.length > 0) {
      console.error('ULTRA BLACKOUT CHECK FAILED:', allFailures);
      process.exit(1);
    }
    console.log('ULTRA BLACKOUT CHECK PASSED (0 black playfield frames across all 3 rigs)!');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('ULTRA BLACKOUT CHECK ERROR:', err);
  process.exit(1);
});
