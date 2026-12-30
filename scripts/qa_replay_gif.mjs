#!/usr/bin/env node
/**
 * Portable Highlight Replay GIF Regression Check.
 * Triggers highlight excitement and BUSTED on each rig ('skull', 'pit-viper', 'the-pack')
 * against QA_URL (default http://127.0.0.1:8080), verifies a valid GIF89a blob (>10 KB),
 * zero console/WebGL/page/HTTP errors, and when ffmpeg is available on PATH extracts actual
 * frames into os.tmpdir() and checks center playfield pixels (excluding top badges & chyron).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const URL = process.env.QA_URL || 'http://127.0.0.1:8080/sorry-world/';
const RIGS = ['skull', 'pit-viper', 'the-pack'];
const MIN_GIF_BYTES = 10_000;
const MIN_FRAME_LUMA = 10;
const MIN_NON_BLACK_PCT = 50;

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

function hasFfmpeg() {
  const res = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 5000 });
  return res.status === 0;
}

/**
 * Sample strictly the 3D playfield strip of a 384x216 replay frame, cropping out
 * the top badge strip (y < 34) and bottom chyron bar (y >= 186).
 */
async function measureGifFrameLuma(page, pngPath) {
  const base64 = readFileSync(pngPath).toString('base64');
  return page.evaluate(async (b64) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    try {
      const sy = Math.min(34, Math.floor(bmp.height * 0.16));
      const ey = Math.max(sy + 1, Math.min(bmp.height - 30, Math.floor(bmp.height * 0.86)));
      const sh = ey - sy;
      const w = 160;
      const h = 76;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2D canvas context unavailable');
      ctx.drawImage(bmp, 0, sy, bmp.width, sh, 0, 0, w, h);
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

async function checkRigGif(browser, rig, ffmpegReady) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const tempDir = mkdtempSync(join(tmpdir(), `sorry-truck-gif-${rig}-`));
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

    await page.click('#btn-start-game');
    await page.waitForFunction(() => window.__sorryTruck.getState().phase === 'playing', undefined, {
      timeout: 15000,
    });

    await page.keyboard.down('KeyW');
    await page.waitForTimeout(900);
    await page.evaluate(() => {
      window.__sorryTruck.boostToFiveStars();
      window.__sorryTruck.triggerTestChopperSwat();
      window.__sorryTruck.applyDamage(18);
    });
    await page.keyboard.press('Space');
    await page.waitForTimeout(1000);
    await page.keyboard.up('KeyW');

    await page.evaluate(() => {
      if (window.__sorryTruck.getState().phase === 'playing') {
        window.__sorryTruck.forceBusted();
      }
    });

    await page.waitForFunction(
      () => {
        const dlg = document.getElementById('busted-dialog');
        const img = document.getElementById('rcpt-replay-gif');
        const hs = window.__sorryTruck.getHighlightSummary();
        return Boolean(
          dlg &&
            dlg.open &&
            hs.replayState === 'ready' &&
            hs.hasReplayGif &&
            img &&
            img.getAttribute('src')?.startsWith('blob:'),
        );
      },
      undefined,
      { timeout: 45000 },
    );

    const gifPayload = await page.evaluate(async () => {
      const img = document.getElementById('rcpt-replay-gif');
      const resp = await fetch(img.getAttribute('src'));
      if (!resp.ok) throw new Error(`blob fetch failed with status ${resp.status}`);
      const buf = new Uint8Array(await resp.arrayBuffer());
      let b64 = '';
      const chunk = 0x8000;
      for (let i = 0; i < buf.length; i += chunk) {
        b64 += String.fromCharCode(...buf.subarray(i, i + chunk));
      }
      return {
        byteLength: buf.length,
        header: String.fromCharCode(...buf.subarray(0, 6)),
        base64: btoa(b64),
        summary: window.__sorryTruck.getHighlightSummary(),
      };
    });

    const failures = [];
    if (gifPayload.header !== 'GIF89a') {
      failures.push(`${rig}: invalid GIF header ${JSON.stringify(gifPayload.header)}`);
    }
    if (gifPayload.byteLength < MIN_GIF_BYTES) {
      failures.push(`${rig}: GIF too small (${gifPayload.byteLength} bytes < ${MIN_GIF_BYTES})`);
    }
    if (consoleErrors.length > 0) failures.push(`${rig}: console/WebGL errors: ${consoleErrors.join(' | ')}`);
    if (pageErrors.length > 0) failures.push(`${rig}: page errors: ${pageErrors.join(' | ')}`);
    if (httpErrors.length > 0) failures.push(`${rig}: HTTP errors: ${httpErrors.join(' | ')}`);

    const frameStats = [];
    let extractedCount = 0;
    if (ffmpegReady && gifPayload.header === 'GIF89a') {
      const gifPath = join(tempDir, 'replay.gif');
      writeFileSync(gifPath, Buffer.from(gifPayload.base64, 'base64'));
      const outPattern = join(tempDir, 'frame_%03d.png');
      const ff = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', gifPath, outPattern], {
        stdio: 'pipe',
        timeout: 15000,
      });
      if (ff.error || ff.status !== 0) {
        const stderr = ff.stderr ? ff.stderr.toString('utf8').trim() : '';
        failures.push(
          `${rig}: ffmpeg decode failed (status=${ff.status}, error=${ff.error?.message ?? 'none'}, stderr=${stderr})`,
        );
      } else {
        const files = readdirSync(tempDir)
          .filter((name) => /^frame_\d+\.png$/.test(name))
          .sort();
        extractedCount = files.length;
        if (files.length === 0) {
          failures.push(`${rig}: ffmpeg extracted 0 frames`);
        } else {
          const probeIndices = [
            ...new Set([0, Math.floor((files.length - 1) / 2), files.length - 1]),
          ];
          for (const idx of probeIndices) {
            const fname = files[idx];
            const stats = await measureGifFrameLuma(page, join(tempDir, fname));
            frameStats.push({ frame: fname, ...stats });
            if (
              !Number.isFinite(stats.meanLuma) ||
              stats.meanLuma < MIN_FRAME_LUMA ||
              !Number.isFinite(stats.nonBlackPct) ||
              stats.nonBlackPct < MIN_NON_BLACK_PCT
            ) {
              failures.push(`${rig}: ${fname} appears black/dark (${JSON.stringify(stats)})`);
            }
          }
        }
      }
    }

    console.log(
      `[gif_${rig}]`,
      JSON.stringify({
        header: gifPayload.header,
        byteLength: gifPayload.byteLength,
        extractedFrames: ffmpegReady ? extractedCount : 'skipped',
        label: gifPayload.summary.bestLabel,
        ffmpegChecked: ffmpegReady,
        frameStats,
      }),
    );
    return failures;
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error so primary test result is preserved
    }
    await context.close();
  }
}

async function main() {
  const ffmpegReady = hasFfmpeg();
  const requireFfmpeg = process.argv.includes('--require-ffmpeg');
  if (requireFfmpeg && !ffmpegReady) {
    throw new Error('ffmpeg is required (--require-ffmpeg) but was not found on PATH');
  }
  console.log(`Running replay GIF check against: ${URL} (ffmpeg=${ffmpegReady ? 'ready' : 'SKIPPED'})`);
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
      const failures = await checkRigGif(browser, rig, ffmpegReady);
      allFailures.push(...failures);
    }
    if (allFailures.length > 0) {
      console.error('REPLAY GIF CHECK FAILED:', allFailures);
      process.exit(1);
    }
    console.log(
      ffmpegReady
        ? 'REPLAY GIF CHECK PASSED (valid non-black GIF89a across all 3 rigs)!'
        : 'REPLAY GIF CHECK PASSED (GIF89a header/size verified; ffmpeg pixel check SKIPPED)!',
    );
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('REPLAY GIF CHECK ERROR:', err);
  process.exit(1);
});
