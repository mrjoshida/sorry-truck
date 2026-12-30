#!/usr/bin/env node
/**
 * Hog Rash 3D Vertical Slice Smoke QA + optional Hub poster capture (`--capture-card`).
 * Tests /hog-rash/ across desktop (1280x720), mobile portrait (390x844), and
 * phone landscape (844x390), checking all 3 bikes in Classic & Ultra, non-black WebGL2
 * frames, melee combat + weapon steal, biome transitions, Wrecked dialog + leaderboard
 * POST/GET, mute persistence, draw-call budget (< 350), zero CH.04, and #btn-hog-hub.
 */
import { existsSync, mkdtempSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const BASE_URL = (process.env.QA_URL || 'http://127.0.0.1:8094').replace(/\/+$/, '');
const CAPTURE_CARD = process.argv.includes('--capture-card');
const OUT_DIR = mkdtempSync(join(tmpdir(), 'hog-rash-qa-'));
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CARD_PATH = join(ROOT, 'packages/assets/public/hog-rash-card.png');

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

async function sampleCanvasBrightness(page) {
  return page.evaluate(() => {
    const canvas = document.getElementById('hog-canvas');
    if (!(canvas instanceof HTMLCanvasElement)) return { avg: 0, nonBlack: false };
    const off = document.createElement('canvas');
    off.width = 64;
    off.height = 36;
    const ctx = off.getContext('2d');
    if (!ctx) return { avg: 0, nonBlack: false };
    ctx.drawImage(canvas, 0, 0, 64, 36);
    const data = ctx.getImageData(0, 0, 64, 36).data;
    let sum = 0;
    let bright = 0;
    const count = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
      sum += lum;
      if (lum > 18) bright++;
    }
    return { avg: Number((sum / count).toFixed(1)), nonBlack: bright > count * 0.12 };
  });
}

async function waitFrames(page, n = 4) {
  await page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  }, n);
}

async function main() {
  console.log('Running Hog Rash QA against:', `${BASE_URL}/hog-rash/`);
  console.log('Screenshots dir:', OUT_DIR);

  const browser = await chromium.launch({
    executablePath: findChromium(),
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];
  const attach = (page, tag) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[${tag}] ${msg.text()}`);
    });
    page.on('pageerror', (err) => pageErrors.push(`[${tag}] ${err.message}`));
    page.on('response', (resp) => {
      if (resp.status() >= 400 && !resp.url().includes('favicon.ico')) {
        httpErrors.push(`[${tag}] ${resp.status()} ${resp.url()}`);
      }
    });
  };

  try {
    // 1. Desktop 1280x720
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    attach(page, 'desktop');

    await page.goto(`${BASE_URL}/hog-rash/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__hogRash?.getState().phase === 'title', { timeout: 45000 });
    await waitFrames(page, 6);

    const hasCh04 = await page.evaluate(() => /CH\.?0?4/i.test(document.body.innerText));
    if (hasCh04) throw new Error('Hog Rash contains CH.04 text');

    const overflow = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
    }));
    if (overflow.sw > overflow.cw) throw new Error(`Desktop overflow: ${JSON.stringify(overflow)}`);

    // Check all 3 bikes in Classic & Ultra for non-black frames and draw-call budget
    for (const quality of ['classic', 'ultra']) {
      await page.evaluate((q) => window.__hogRash.setQuality(q), quality);
      for (const bikeId of ['the-pack', 'pit-viper', 'sorrry-hog']) {
        await page.evaluate((b) => window.__hogRash.selectBike(b), bikeId);
        await waitFrames(page, 5);
        const lum = await sampleCanvasBrightness(page);
        const st = await page.evaluate(() => window.__hogRash.getState());
        console.log(`[title:${quality}:${bikeId}]`, JSON.stringify({ avg: lum.avg, nonBlack: lum.nonBlack, drawCalls: st.drawCalls, tris: st.triangles }));
        if (!lum.nonBlack) throw new Error(`Black canvas on ${quality}/${bikeId}: ${JSON.stringify(lum)}`);
        if (st.drawCalls > 350) throw new Error(`Draw calls exceeded 350 on ${quality}/${bikeId}: ${st.drawCalls}`);
      }
    }

    // Back to Classic & THE PACK for title screenshot
    await page.evaluate(() => {
      window.__hogRash.setQuality('classic');
      window.__hogRash.selectBike('the-pack');
    });
    await waitFrames(page, 6);
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_title_desktop.png') });

    // Optional clean 3D poster capture (1200x630) for Hub card
    if (CAPTURE_CARD) {
      await page.setViewportSize({ width: 1200, height: 630 });
      await page.evaluate(() => {
        window.__hogRash.setQuality('ultra');
        window.__hogRash.setCardHeroPose('the-pack');
        window.__hogRash.setUiHidden(true);
      });
      await waitFrames(page, 8);
      await page.screenshot({ path: CARD_PATH });
      const kb = (statSync(CARD_PATH).size / 1024).toFixed(1);
      console.log(`[card_captured] ${CARD_PATH} (${kb} KB)`);
      await page.evaluate(() => {
        window.__hogRash.setUiHidden(false);
        window.__hogRash.setQuality('classic');
      });
      await page.setViewportSize({ width: 1280, height: 720 });
      await waitFrames(page, 4);
    }

    // Mute toggle persistence check
    await page.click('#btn-hog-mute');
    const muted = await page.evaluate(() => localStorage.getItem('sorry_truck_muted'));
    if (muted !== '1') throw new Error(`Expected sorry_truck_muted='1', got ${muted}`);

    // Start gameplay & test rival combat + weapon steal
    await page.click('#btn-hog-ride');
    await page.waitForFunction(() => window.__hogRash?.getState().phase === 'playing', { timeout: 10000 });
    await waitFrames(page, 10);

    // Spawn heavy-windup rival on right side and steal weapon with light swing
    await page.evaluate(() => {
      window.__hogRash.spawnTestRival(1, true);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__hogRash.triggerAttack('light_right'));
    await waitFrames(page, 14);
    const afterCombat = await page.evaluate(() => window.__hogRash.getState());
    console.log('[gameplay_gorge]', JSON.stringify(afterCombat));
    if (afterCombat.drawCalls > 350) throw new Error(`Gameplay draw calls exceeded 350: ${afterCombat.drawCalls}`);
    if (afterCombat.steals < 1 || afterCombat.bounty <= 0) {
      throw new Error(`Expected weapon steal + bounty after combat: ${JSON.stringify(afterCombat)}`);
    }
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_gameplay_desktop.png') });

    // Advance to Desert biome & confirm Road Boss spawns
    await page.evaluate(() => {
      window.__hogRash.advanceToBiome(1);
    });
    await waitFrames(page, 12);
    const desertState = await page.evaluate(() => window.__hogRash.getState());
    console.log('[gameplay_desert]', JSON.stringify({ biome: desertState.biome, bossActive: desertState.bossActive, drawCalls: desertState.drawCalls }));
    if (desertState.biome !== 'desert') throw new Error(`Expected desert biome, got ${desertState.biome}`);
    if (!desertState.bossActive) throw new Error('Expected Road Boss active after advancing to Desert biome');
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_desert_desktop.png') });

    // Trigger Wrecked/Busted dialog & verify /api/leaderboard?game=hog-rash POST/GET
    await page.evaluate(() => window.__hogRash.triggerWrecked());
    await page.waitForFunction(() => document.getElementById('hog-wrecked-dialog')?.open === true, { timeout: 5000 });
    await page.fill('#hw-name-input', 'QATEST');
    await page.click('#btn-hw-submit');
    await page.waitForFunction(() => /Filed/i.test(document.getElementById('hw-submit-status')?.textContent || ''), { timeout: 8000 });
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_wrecked_desktop.png') });

    const lbCheck = await page.evaluate(async () => {
      const r = await fetch('/api/leaderboard?game=hog-rash&t=' + Date.now());
      return r.json();
    });
    if (!lbCheck?.scores?.some((s) => s.name === 'QATEST')) {
      throw new Error(`Leaderboard roundtrip missing QATEST: ${JSON.stringify(lbCheck)}`);
    }

    // Retry & verify #btn-hog-hub navigation back to Hub after reload
    await page.goto(`${BASE_URL}/hog-rash/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__hogRash?.getState().phase === 'title', { timeout: 45000 });
    await Promise.all([
      page.waitForURL(`${BASE_URL}/`, { timeout: 15000 }),
      page.click('#btn-hog-hub'),
    ]);
    await ctx.close();

    // 2. Mobile Portrait 390x844
    const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const mPage = await mCtx.newPage();
    attach(mPage, 'mobile_portrait');
    await mPage.goto(`${BASE_URL}/hog-rash/`, { waitUntil: 'domcontentloaded' });
    await mPage.waitForFunction(() => window.__hogRash?.getState().phase === 'title', { timeout: 45000 });
    await waitFrames(mPage, 6);
    const mOv = await mPage.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    if (mOv.sw > mOv.cw) throw new Error(`Mobile portrait overflow: ${JSON.stringify(mOv)}`);
    const mLum = await sampleCanvasBrightness(mPage);
    if (!mLum.nonBlack) throw new Error(`Black canvas on mobile portrait: ${JSON.stringify(mLum)}`);
    await mPage.screenshot({ path: join(OUT_DIR, 'hog_rash_mobile_portrait.png') });
    await mPage.click('#btn-hog-ride');
    await waitFrames(mPage, 8);
    await mPage.screenshot({ path: join(OUT_DIR, 'hog_rash_mobile_gameplay.png') });
    await mCtx.close();

    // 3. Mobile Landscape 844x390
    const lCtx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
    const lPage = await lCtx.newPage();
    attach(lPage, 'mobile_landscape');
    await lPage.goto(`${BASE_URL}/hog-rash/`, { waitUntil: 'domcontentloaded' });
    await lPage.waitForFunction(() => window.__hogRash?.getState().phase === 'title', { timeout: 45000 });
    await waitFrames(lPage, 6);
    const lOv = await lPage.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    if (lOv.sw > lOv.cw) throw new Error(`Mobile landscape overflow: ${JSON.stringify(lOv)}`);
    const lLum = await sampleCanvasBrightness(lPage);
    if (!lLum.nonBlack) throw new Error(`Black canvas on mobile landscape: ${JSON.stringify(lLum)}`);
    const touchTooSmall = await lPage.evaluate(() =>
      Array.from(document.querySelectorAll('#btn-hog-hub, #btn-hog-controls, #btn-hog-lb, #btn-hog-mute, #btn-hog-ride'))
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { id: el.id, w: Math.round(r.width), h: Math.round(r.height) };
        })
        .filter((x) => x.w < 44 || x.h < 44),
    );
    if (touchTooSmall.length > 0) {
      throw new Error(`Mobile landscape touch targets < 44px: ${JSON.stringify(touchTooSmall)}`);
    }
    await lPage.screenshot({ path: join(OUT_DIR, 'hog_rash_mobile_landscape.png') });
    await lCtx.close();

    if (consoleErrors.length || pageErrors.length || httpErrors.length) {
      console.error('Console errors:', consoleErrors);
      console.error('Page errors:', pageErrors);
      console.error('HTTP errors:', httpErrors);
      process.exit(1);
    }

    console.log('HOG_RASH_SMOKE_OK');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('HOG RASH SMOKE FAILED:', err);
  process.exit(1);
});
