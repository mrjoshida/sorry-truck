#!/usr/bin/env node
/**
 * Arcade Hub & Multi-App Navigation Smoke QA.
 * Verifies / (Hub), /sorry-world/, and /hog-rash/ across desktop (1280x720),
 * mobile portrait (390x844), and phone landscape (844x390), checking zero errors,
 * zero horizontal overflow, mute persistence, modal leaderboard previews, and
 * clean round-trip navigation between apps. Screenshots save to os.tmpdir().
 */
import { existsSync, mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const BASE_URL = (process.env.QA_URL || 'http://127.0.0.1:8080/').replace(/\/+$/, '');
const OUT_DIR = mkdtempSync(join(tmpdir(), 'sorry-hub-qa-'));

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

async function checkViewportLayout(page, label) {
  const layout = await page.evaluate(() => {
    const overlaps = (a, b) =>
      a &&
      b &&
      !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
    const r = (sel) => document.querySelector(sel)?.getBoundingClientRect() ?? null;
    const sw = r('[data-game-id="sorry-world"]');
    const hr = r('[data-game-id="hog-rash"]');
    const noiseCount = document.querySelectorAll(
      '.broadcast-bug, .status-badge, .card-chips, .hub-tagline, .hub-copy, .hub-footer, .champ-line',
    ).length;
    const hasCh04 = /CH\.04/i.test(document.body.innerText);
    const hasBikesOnlyBadge = /BIKES ONLY/i.test(document.documentElement.innerHTML);
    const cardOverflows = Array.from(document.querySelectorAll('.game-card')).map((card) => {
      const id = card.getAttribute('data-game-id');
      const cr = card.getBoundingClientRect();
      const children = Array.from(card.querySelectorAll(':scope > img, :scope > .media, :scope > footer'));
      const clipped = children.some((el) => {
        const er = el.getBoundingClientRect();
        return er.right > cr.right + 1 || er.left < cr.left - 1 || er.bottom > cr.bottom + 1 || er.height < 20;
      });
      let regionOverlap = false;
      for (let i = 0; i < children.length - 1; i++) {
        const a = children[i].getBoundingClientRect();
        const b = children[i + 1].getBoundingClientRect();
        if (a.bottom > b.top + 1) regionOverlap = true;
      }
      const hasPlay = Boolean(card.querySelector('.cta-label')?.textContent?.trim() === 'PLAY');
      const hasMostWanted = Boolean(card.querySelector('.btn-records')?.textContent?.trim() === 'MOST WANTED');
      return { id, scrollW: card.scrollWidth, clientW: card.clientWidth, clipped, regionOverlap, hasPlay, hasMostWanted };
    });
    return {
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
      hasSorryWorld: Boolean(sw && sw.width > 120 && sw.height > 120),
      hasHogRash: Boolean(hr && hr.width > 120 && hr.height > 120),
      cardsOverlap: overlaps(sw, hr),
      noiseCount,
      hasCh04,
      hasBikesOnlyBadge,
      cardOverflows,
    };
  });
  console.log(`[hub_${label}]`, JSON.stringify(layout));
  if (layout.scrollW > layout.clientW) {
    throw new Error(`Hub ${label} horizontal overflow: ${layout.scrollW} > ${layout.clientW}`);
  }
  if (
    !layout.hasSorryWorld ||
    !layout.hasHogRash ||
    layout.cardsOverlap ||
    layout.noiseCount > 0 ||
    layout.hasCh04 ||
    layout.hasBikesOnlyBadge ||
    layout.cardOverflows.some(
      (c) => c.clipped || c.regionOverlap || c.scrollW > c.clientW + 1 || !c.hasPlay || !c.hasMostWanted,
    )
  ) {
    throw new Error(`Hub ${label} layout failure: ${JSON.stringify(layout)}`);
  }
}

async function main() {
  console.log('Running Hub smoke QA against:', `${BASE_URL}/`);
  console.log('Screenshots dir:', OUT_DIR);

  const browser = await chromium.launch({
    executablePath: findChromium(),
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];

  const attachErrorListeners = (page, tag) => {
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
    // 1. Desktop 1280x720 + interactive flows + cross-app navigation
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    attachErrorListeners(page, 'desktop');

    await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await checkViewportLayout(page, 'desktop');
    await page.screenshot({ path: join(OUT_DIR, 'hub_desktop.png'), fullPage: true });

    // Mute persistence toggle on Hub
    await page.click('#hub-mute-btn');
    const mutedAfterClick = await page.evaluate(() => localStorage.getItem('sorry_truck_muted'));
    if (mutedAfterClick !== '1') throw new Error(`Expected sorry_truck_muted='1', got ${mutedAfterClick}`);

    // Leaderboard preview dialog open/close
    await page.click('[data-records-game="sorry-world"]');
    await page.waitForFunction(() => document.getElementById('hub-lb-dialog')?.open === true, {
      timeout: 8000,
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    const lbClosed = await page.evaluate(() => !document.getElementById('hub-lb-dialog')?.open);
    if (!lbClosed) throw new Error('Expected #hub-lb-dialog to close on Escape');

    // Navigate to Sorry World via card link, confirm mute persisted & hub back-link works
    await Promise.all([
      page.waitForURL('**/sorry-world/', { timeout: 15000 }),
      page.click('[data-game-id="sorry-world"] a.card-link'),
    ]);
    await page.waitForFunction(() => Boolean(window.__sorryTruck), { timeout: 25000 });
    const swCheck = await page.evaluate(() => {
      const overlaps = (a, b) =>
        a &&
        b &&
        !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
      const hub = document.getElementById('btn-title-hub')?.getBoundingClientRect() ?? null;
      const mute = document.getElementById('title-mute-btn')?.getBoundingClientRect() ?? null;
      const bug = document.querySelector('.broadcast-bug')?.getBoundingClientRect() ?? null;
      return {
        muted: window.__sorryTruck.getAudioState?.().muted ?? null,
        hubExists: Boolean(hub && hub.width > 30),
        overlapsMute: overlaps(hub, mute),
        overlapsBug: overlaps(hub, bug),
      };
    });
    console.log('[sorry_world_from_hub]', JSON.stringify(swCheck));
    if (swCheck.muted !== true || !swCheck.hubExists || swCheck.overlapsMute || swCheck.overlapsBug) {
      throw new Error(`Sorry World Hub integration check failed: ${JSON.stringify(swCheck)}`);
    }
    await Promise.all([
      page.waitForURL(`${BASE_URL}/`, { timeout: 15000 }),
      page.click('#btn-title-hub'),
    ]);

    // Navigate to Hog Rash staging bay and return to Hub
    await Promise.all([
      page.waitForURL('**/hog-rash/', { timeout: 15000 }),
      page.click('[data-game-id="hog-rash"] a.card-link'),
    ]);
    await page.waitForLoadState('networkidle');
    const hrHasCh04 = await page.evaluate(() => /CH\.04/i.test(document.body.innerText));
    if (hrHasCh04) {
      throw new Error('Hog Rash page still contains CH.04 text');
    }
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_desktop.png'), fullPage: true });
    await Promise.all([
      page.waitForURL(`${BASE_URL}/`, { timeout: 15000 }),
      page.click('#btn-hog-hub'),
    ]);
    await ctx.close();

    // 2. Mobile Portrait 390x844
    const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const mPage = await mCtx.newPage();
    attachErrorListeners(mPage, 'mobile_portrait');
    await mPage.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await checkViewportLayout(mPage, 'mobile_portrait');
    await mPage.screenshot({ path: join(OUT_DIR, 'hub_mobile_portrait.png'), fullPage: true });
    await mCtx.close();

    // 3. Phone Landscape 844x390
    const lCtx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
    const lPage = await lCtx.newPage();
    attachErrorListeners(lPage, 'mobile_landscape');
    await lPage.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await checkViewportLayout(lPage, 'mobile_landscape');
    await lPage.screenshot({ path: join(OUT_DIR, 'hub_mobile_landscape.png'), fullPage: true });
    await lCtx.close();

    if (consoleErrors.length || pageErrors.length || httpErrors.length) {
      console.error('Console errors:', consoleErrors);
      console.error('Page errors:', pageErrors);
      console.error('HTTP errors:', httpErrors);
      process.exit(1);
    }

    console.log('HUB_SMOKE_OK');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('HUB SMOKE FAILED:', err);
  process.exit(1);
});
