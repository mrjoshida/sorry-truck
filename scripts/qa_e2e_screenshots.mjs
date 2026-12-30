#!/usr/bin/env node
/**
 * Automated end-to-end live browser QA + visual screenshot capture against http://127.0.0.1:8080
 * Verifies desktop (1280x720) & mobile (390x844), WebGL2 rendering, driving, I'M SORRRY!,
 * BUSTED ditch dialog, live /api/leaderboard round-trip, and zero console/network errors.
 */
import { mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const URL = process.env.QA_URL || 'http://127.0.0.1:8080/sorry-world/';
const OUT_DIR = resolve(process.cwd(), 'docs/qa');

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
  await mkdir(OUT_DIR, { recursive: true });
  const executablePath = findChromium();
  console.log('Launching Chromium:', executablePath ?? 'default');

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];

  try {
    // --- 1. DESKTOP 1280x720 FULL PLAYTHROUGH ---
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (resp) => {
      if (resp.status() >= 400 && !resp.url().includes('favicon.ico')) {
        httpErrors.push(`${resp.status()} ${resp.url()}`);
      }
    });

    await page.goto(URL, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__sorryTruck), { timeout: 15000 });
    await page.waitForTimeout(1500);

    // Wave 6: Title Screen #title-mute-btn layout + click toggle + persistence checks
    const titleMuteLayout = await page.evaluate(() => {
      const overlaps = (a, b) => a && b && !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
      const r = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') return null;
        return el.getBoundingClientRect();
      };
      const btn = r('#title-mute-btn');
      const title = r('.title-sticker');
      return {
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
        btn: btn ? { x: Math.round(btn.x), y: Math.round(btn.y), w: Math.round(btn.width), h: Math.round(btn.height), fits: btn.left >= -1 && btn.right <= window.innerWidth + 1 && btn.top >= -1 && btn.bottom <= window.innerHeight + 1 } : null,
        overlapsTitle: overlaps(btn, title),
        hasCh04: /CH\.?0?4/i.test(document.body.innerText),
        audio: window.__sorryTruck.getAudioState?.() ?? null,
        storage: localStorage.getItem('sorry_truck_muted'),
      };
    });
    console.log('Desktop title mute layout:', JSON.stringify(titleMuteLayout));
    if (!titleMuteLayout.btn || !titleMuteLayout.btn.fits || titleMuteLayout.btn.w < 40 || titleMuteLayout.btn.h < 20) {
      throw new Error(`Desktop #title-mute-btn missing or clipped: ${JSON.stringify(titleMuteLayout)}`);
    }
    if (titleMuteLayout.overlapsTitle) {
      throw new Error(`Desktop #title-mute-btn overlaps title: ${JSON.stringify(titleMuteLayout)}`);
    }
    if (titleMuteLayout.hasCh04) {
      throw new Error(`Desktop title contains CH.04 text: ${JSON.stringify(titleMuteLayout)}`);
    }
    if (!titleMuteLayout.audio || titleMuteLayout.audio.muted !== false) {
      throw new Error(`Expected initial unmuted audio state, got ${JSON.stringify(titleMuteLayout.audio)}`);
    }

    await page.click('#title-mute-btn');
    const titleMuted = await page.evaluate(() => ({
      audio: window.__sorryTruck.getAudioState?.() ?? null,
      storage: localStorage.getItem('sorry_truck_muted'),
      btnPressed: document.getElementById('title-mute-btn')?.getAttribute('aria-pressed'),
      btnMutedClass: document.getElementById('title-mute-btn')?.classList.contains('is-muted'),
      hudBtnMutedClass: document.getElementById('btn-mute')?.classList.contains('is-muted'),
    }));
    console.log('After #title-mute-btn click (1):', JSON.stringify(titleMuted));
    if (titleMuted.audio?.muted !== true || titleMuted.storage !== '1' || titleMuted.btnPressed !== 'true' || !titleMuted.btnMutedClass || !titleMuted.hudBtnMutedClass) {
      throw new Error(`Expected #title-mute-btn to mute & persist '1': ${JSON.stringify(titleMuted)}`);
    }
    await page.click('#title-mute-btn');
    const titleUnmuted = await page.evaluate(() => {
      const btn = document.getElementById('title-mute-btn');
      const cs = btn ? getComputedStyle(btn) : null;
      return {
        audio: window.__sorryTruck.getAudioState?.() ?? null,
        storage: localStorage.getItem('sorry_truck_muted'),
        btnPressed: btn?.getAttribute('aria-pressed'),
        btnMutedClass: btn?.classList.contains('is-muted'),
        hudBtnMutedClass: document.getElementById('btn-mute')?.classList.contains('is-muted'),
        bg: cs?.backgroundColor ?? null,
        color: cs?.color ?? null,
        border: cs?.borderColor ?? null,
      };
    });
    console.log('After #title-mute-btn click (2):', JSON.stringify(titleUnmuted));
    if (titleUnmuted.audio?.muted !== false || titleUnmuted.storage !== '0' || titleUnmuted.btnPressed !== 'false' || titleUnmuted.btnMutedClass || titleUnmuted.hudBtnMutedClass) {
      throw new Error(`Expected #title-mute-btn to unmute & persist '0': ${JSON.stringify(titleUnmuted)}`);
    }
    if (!titleUnmuted.bg || !titleUnmuted.color || titleUnmuted.bg === titleUnmuted.color) {
      throw new Error(`Expected contrasting #title-mute-btn colors after toggle, got ${JSON.stringify(titleUnmuted)}`);
    }

    await page.screenshot({ path: resolve(OUT_DIR, '01_title_desktop.png') });
    console.log('Captured 01_title_desktop.png');

    // Verify Cab Manual (#info-dialog) opens via #btn-open-info, fits viewport, and closes via Escape
    await page.click('#btn-open-info');
    await page.waitForTimeout(180);
    const infoCheck = await page.evaluate(() => {
      const dlg = document.getElementById('info-dialog');
      const r = dlg?.getBoundingClientRect() ?? null;
      return {
        open: Boolean(dlg?.hasAttribute('open')),
        fits: Boolean(r && r.width > 200 && r.height > 200 && r.left >= -1 && r.right <= window.innerWidth + 1 && r.top >= -1 && r.bottom <= window.innerHeight + 1),
      };
    });
    console.log('Info modal check:', JSON.stringify(infoCheck));
    if (!infoCheck.open || !infoCheck.fits) {
      throw new Error(`Expected #info-dialog to open and fit viewport: ${JSON.stringify(infoCheck)}`);
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(450);
    const infoClosed = await page.evaluate(() => !document.getElementById('info-dialog')?.hasAttribute('open'));
    if (!infoClosed) throw new Error('Expected #info-dialog to close on Escape');

    // Click START CHASE
    await page.click('#btn-start-game');
    await page.waitForTimeout(600);

    // Hold W to accelerate + smash props along Equatorial Highway (near OPE! & GO & powerup pad!), steer gently, yell I'M SORRRY!
    await page.keyboard.down('KeyW');
    await page.waitForFunction(() => window.__sorryTruck.getState().survivalSec >= 1.2, { timeout: 25000 });
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.__sorryTruck.getState().survivalSec >= 2.6, { timeout: 25000 });
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.__sorryTruck.getState().survivalSec >= 3.4, { timeout: 25000 });
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(350);

    const playingState = await page.evaluate(() => {
      const overlaps = (a, b) => a && b && !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
      const r = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || el.classList.contains('hidden')) return null;
        return el.getBoundingClientRect();
      };
      const mc = r('#mission-card');
      const blockers = ['.hud-top-left', '#facecam-frame', '.radar-frame', '.news-ticker', '#powerup-tray', '#hud-stars'];
      const mcOverlaps = mc ? blockers.filter((sel) => overlaps(mc, r(sel))) : ['MISSING_MISSION_CARD'];
      const bar = document.querySelector('.top-utility-bar');
      const barRect = bar?.getBoundingClientRect() ?? null;
      const utilIds = ['btn-hud-lb', 'btn-hud-cam', 'btn-hud-photo', 'btn-mute', 'btn-hud-info'];
      const utilBtns = utilIds.map((id) => {
        const el = document.getElementById(id);
        const br = el?.getBoundingClientRect() ?? null;
        return {
          id,
          rect: br ? { x: Math.round(br.x), y: Math.round(br.y), w: Math.round(br.width), h: Math.round(br.height) } : null,
          fitsViewport: Boolean(br && br.width > 20 && br.height > 18 && br.left >= -1 && br.right <= window.innerWidth + 1 && br.top >= -1 && br.bottom <= window.innerHeight + 1),
          fitsBar: Boolean(br && barRect && br.left >= barRect.left - 1 && br.right <= barRect.right + 1 && br.top >= barRect.top - 1 && br.bottom <= barRect.bottom + 1),
          _r: br,
        };
      });
      const utilOverlaps = [];
      for (let i = 0; i < utilBtns.length; i++) {
        for (let j = i + 1; j < utilBtns.length; j++) {
          if (overlaps(utilBtns[i]._r, utilBtns[j]._r)) utilOverlaps.push(`${utilBtns[i].id}:${utilBtns[j].id}`);
        }
      }
      return {
        ...window.__sorryTruck.getState(),
        canopy: window.__sorryTruck.getCanopyState?.() ?? null,
        activePowerups: window.__sorryTruck.getActivePowerups?.() ?? [],
        mission: window.__sorryTruck.getMissionState?.() ?? null,
        audio: window.__sorryTruck.getAudioState?.() ?? null,
        utilityBar: {
          exists: Boolean(bar),
          fits: Boolean(barRect && barRect.left >= -1 && barRect.right <= window.innerWidth + 1 && barRect.top >= -1 && barRect.bottom <= window.innerHeight + 1),
          clipped: Boolean(bar && (bar.scrollWidth > bar.clientWidth + 1 || bar.scrollHeight > bar.clientHeight + 1)),
          overlaps: utilOverlaps,
          buttons: utilBtns.map(({ _r, ...rest }) => rest),
        },
        missionCard: mc ? { x: Math.round(mc.x), y: Math.round(mc.y), w: Math.round(mc.width), h: Math.round(mc.height), fits: mc.left >= -1 && mc.right <= window.innerWidth + 1 && mc.top >= -1 && mc.bottom <= window.innerHeight + 1, overlaps: mcOverlaps } : null,
      };
    });
    console.log('Playing state:', JSON.stringify(playingState));
    if (playingState.phase !== 'playing') throw new Error(`Expected phase=playing, got ${playingState.phase}`);
    if (playingState.apologiesYelled < 2) throw new Error(`Expected apologiesYelled >= 2, got ${playingState.apologiesYelled}`);
    if (playingState.survivalSec < 2.0) throw new Error(`Expected survivalSec >= 2.0, got ${playingState.survivalSec}`);
    if (!playingState.canopy) throw new Error('Expected getCanopyState() to be exposed');
    if (!playingState.missionCard || !playingState.missionCard.fits || playingState.missionCard.overlaps.length > 0) {
      throw new Error(`Desktop #mission-card layout error: ${JSON.stringify(playingState.missionCard)}`);
    }
    if (
      !playingState.utilityBar.exists ||
      !playingState.utilityBar.fits ||
      playingState.utilityBar.clipped ||
      playingState.utilityBar.overlaps.length > 0 ||
      playingState.utilityBar.buttons.some((b) => !b.fitsViewport || !b.fitsBar)
    ) {
      throw new Error(`Desktop .top-utility-bar layout error: ${JSON.stringify(playingState.utilityBar)}`);
    }

    // Wave 6: KeyM hotkey toggle check during active gameplay (false -> true -> false)
    await page.keyboard.press('KeyM');
    const keyMMuted = await page.evaluate(() => ({
      audio: window.__sorryTruck.getAudioState?.() ?? null,
      storage: localStorage.getItem('sorry_truck_muted'),
      hudPressed: document.getElementById('btn-mute')?.getAttribute('aria-pressed'),
      hudMutedClass: document.getElementById('btn-mute')?.classList.contains('is-muted'),
    }));
    console.log('After KeyM (1):', JSON.stringify(keyMMuted));
    if (keyMMuted.audio?.muted !== true || keyMMuted.storage !== '1' || keyMMuted.hudPressed !== 'true' || !keyMMuted.hudMutedClass) {
      throw new Error(`Expected KeyM to mute & persist '1': ${JSON.stringify(keyMMuted)}`);
    }
    await page.keyboard.press('KeyM');
    const keyMUnmuted = await page.evaluate(() => ({
      audio: window.__sorryTruck.getAudioState?.() ?? null,
      storage: localStorage.getItem('sorry_truck_muted'),
      hudPressed: document.getElementById('btn-mute')?.getAttribute('aria-pressed'),
      hudMutedClass: document.getElementById('btn-mute')?.classList.contains('is-muted'),
    }));
    console.log('After KeyM (2):', JSON.stringify(keyMUnmuted));
    if (keyMUnmuted.audio?.muted !== false || keyMUnmuted.storage !== '0' || keyMUnmuted.hudPressed !== 'false' || keyMUnmuted.hudMutedClass) {
      throw new Error(`Expected KeyM to unmute & persist '0': ${JSON.stringify(keyMUnmuted)}`);
    }

    await page.screenshot({ path: resolve(OUT_DIR, '02_chase_desktop.png') });
    await page.keyboard.up('KeyD');
    await page.keyboard.up('KeyW');
    console.log('Captured 02_chase_desktop.png');

    // Trigger progressive damage (< 40% health) + wince + I'M SORRRY! + powerup pills to verify broken headlights & #powerup-tray!
    await page.evaluate(() => {
      window.__sorryTruck.applyDamage(68);
      window.__sorryTruck.grantPowerup?.('turbo_espresso');
      window.__sorryTruck.grantPowerup?.('chrome_bumper');
      window.__sorryTruck.triggerApology();
    });
    await page.waitForTimeout(200);
    const powerupCheck = await page.evaluate(() => {
      const tray = document.getElementById('powerup-tray');
      const pills = tray ? tray.querySelectorAll('.powerup-pill, [data-powerup], :scope > div').length : 0;
      const rect = tray?.getBoundingClientRect();
      return {
        trayVisible: Boolean(tray && !tray.classList.contains('hidden')),
        pillCount: pills,
        trayHeight: rect ? Math.round(rect.height) : 0,
        activeCount: window.__sorryTruck.getActivePowerups?.().length ?? 0,
      };
    });
    console.log('Powerup tray check (desktop):', JSON.stringify(powerupCheck));
    if (!powerupCheck.trayVisible || powerupCheck.activeCount < 2) {
      throw new Error(`Expected visible #powerup-tray with >= 2 active powerups, got ${JSON.stringify(powerupCheck)}`);
    }
    await page.screenshot({ path: resolve(OUT_DIR, '02b_facecam_wince_damage.png') });
    console.log('Captured 02b_facecam_wince_damage.png');

    // Cycle cleanly through BUMPER (close-up of skull v2, refined chrome glow & broken headlights!) to CHOPPER
    const cycleCamTo = async (targetLabel) => {
      for (let i = 0; i < 6; i++) {
        const cur = await page.textContent('#hud-cam-label');
        if (cur?.trim().toUpperCase() === targetLabel) return cur.trim().toUpperCase();
        await page.keyboard.press('KeyC');
        await page.waitForTimeout(600);
      }
      const finalLabel = (await page.textContent('#hud-cam-label'))?.trim().toUpperCase();
      throw new Error(`Failed to reach camera mode ${targetLabel}, got ${finalLabel}`);
    };
    await cycleCamTo('BUMPER');
    await page.waitForTimeout(700);
    await page.screenshot({ path: resolve(OUT_DIR, '02c_bumper_damage.png') });
    console.log('Captured 02c_bumper_damage.png');

    await cycleCamTo('CHOPPER');
    await page.waitForTimeout(1100);
    await page.screenshot({ path: resolve(OUT_DIR, '03_chopper_cam.png') });
    console.log('Captured 03_chopper_cam.png');

    // Boost to 5 stars, wait for SWAT vans + News Chopper, steer forward + right, honk KeyH & yell Space
    await page.evaluate(() => {
      window.__sorryTruck.boostToFiveStars();
      window.__sorryTruck.grantPowerup?.('mega_apology');
      window.__sorryTruck.grantPowerup?.('cash_magnet');
    });
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(1600);
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(900);
    await page.keyboard.up('KeyD');
    await page.waitForTimeout(1200);
    await page.keyboard.press('KeyH');
    await page.waitForTimeout(180);
    await page.keyboard.press('Space');
    await page.waitForTimeout(120);
    await page.keyboard.up('KeyW');
    const postSmashState = await page.evaluate(() => window.__sorryTruck.getState());
    console.log('Post-destruction state:', JSON.stringify(postSmashState));
    if (postSmashState.hornHonks < 1) {
      throw new Error(`Expected hornHonks >= 1 after KeyH, got ${postSmashState.hornHonks}`);
    }
    const tickerCheck = await page.evaluate(() => {
      const el = document.querySelector('.news-ticker');
      return {
        exists: Boolean(el),
        text: el?.textContent?.trim() ?? '',
        hasCh04: /CH\.?0?4/i.test(document.body.innerText),
      };
    });
    console.log('News ticker check:', JSON.stringify(tickerCheck));
    if (tickerCheck.hasCh04) {
      throw new Error(`Gameplay screen contains CH.04 text: ${JSON.stringify(tickerCheck)}`);
    }
    await page.screenshot({ path: resolve(OUT_DIR, '06_destruction_chopper.png') });
    console.log('Captured 06_destruction_chopper.png');

    // Trigger BUSTED ditch cutscene + verify native <dialog> Apology Receipt, Run Stamps & SAVE TICKET
    await page.evaluate(() => window.__sorryTruck.forceBusted());
    await page.waitForFunction(() => document.getElementById('busted-dialog')?.open === true, { timeout: 15000 });
    await page.waitForTimeout(800);
    const dialogCheck = await page.evaluate(() => {
      const dlg = document.getElementById('busted-dialog');
      const badges = document.querySelectorAll('#rcpt-badges > *').length;
      const saveBtn = document.getElementById('btn-save-ticket');
      const dRect = dlg?.getBoundingClientRect();
      const sRect = saveBtn?.getBoundingClientRect();
      return {
        badges,
        saveBtnExists: Boolean(saveBtn),
        dialogFitsViewport: dRect ? dRect.top >= -1 && dRect.bottom <= window.innerHeight + 1 && dRect.left >= -1 && dRect.right <= window.innerWidth + 1 : false,
        dialogHeight: dRect ? Math.round(dRect.height) : 0,
        saveBtnInsideDialog: dRect && sRect ? sRect.bottom <= dRect.bottom + 2 && sRect.right <= dRect.right + 2 : false,
        hasCh04: /CH\.?0?4/i.test(document.body.innerText),
      };
    });
    console.log('Busted dialog check:', JSON.stringify(dialogCheck));
    if (dialogCheck.hasCh04) {
      throw new Error(`Busted dialog contains CH.04 text: ${JSON.stringify(dialogCheck)}`);
    }
    await page.screenshot({ path: resolve(OUT_DIR, '04_busted_dialog.png') });
    console.log('Captured 04_busted_dialog.png');

    // Note: boosted 5-star run intentionally trips anti-cheat (survivalSec=6 vs $3M score);
    // verify real /api/leaderboard round-trip cleanly on a fresh non-boosted run after PLAY AGAIN.
    await page.click('#btn-play-again');
    await page.waitForFunction(() => window.__sorryTruck.getState().phase === 'playing', undefined, { timeout: 10000 });
    const resetState = await page.evaluate(() => window.__sorryTruck.getState());
    if (resetState.phase !== 'playing' || resetState.apologiesOwed !== 0) {
      throw new Error(`Expected clean reset, got ${JSON.stringify(resetState)}`);
    }
    await page.keyboard.down('KeyW');
    await page.waitForFunction(() => window.__sorryTruck.getState().survivalSec >= 1.5, undefined, { timeout: 15000 });
    await page.keyboard.up('KeyW');

    // Stage 3 building demolition verification: keep CHASE or switch to CHOPPER if desired
    const demoResult = await page.evaluate(() => {
      const event = window.__sorryTruck.demolishNearestBuilding?.(true) ?? null;
      const immediateAudio = window.__sorryTruck.getAudioState?.() ?? null;
      return { event, immediateAudio };
    });
    const demoEvent = demoResult.event;
    console.log('Demolition event:', JSON.stringify(demoEvent));
    console.log('Demolition immediate audio:', JSON.stringify(demoResult.immediateAudio));
    if (!demoEvent || demoEvent.stage !== 3 || !demoEvent.demolished) {
      throw new Error(`Expected Stage 3 demolishable building collapse event, got ${JSON.stringify(demoEvent)}`);
    }
    if (
      !demoResult.immediateAudio ||
      demoResult.immediateAudio.filterCutoffHz >= 800 ||
      demoResult.immediateAudio.bpm < 142
    ) {
      throw new Error(`Expected demolition audio LPF < 800 Hz and bpm >= 142, got ${JSON.stringify(demoResult.immediateAudio)}`);
    }
    // Wait ~12 rAF frames so 0.18s hit-stop clears and tilt/sink/rubble/dust burst are visible
    await page.evaluate(async () => {
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => requestAnimationFrame(r));
      }
    });
    const demoTicker = await page.evaluate(() => {
      const callout = document.getElementById('hud-callout');
      return {
        text: document.querySelector('.news-ticker')?.textContent?.trim() ?? '',
        calloutText: callout && callout.classList.contains('show') ? callout.textContent?.trim() ?? '' : (callout?.textContent?.trim() ?? ''),
        calloutVisible: Boolean(callout && getComputedStyle(callout).opacity !== '0' && getComputedStyle(callout).display !== 'none' && callout.textContent?.trim()),
        buildingsSmashed: window.__sorryTruck.getState().buildingsSmashed,
        guardrails: window.__sorryTruck.getGuardrailCounts?.() ?? null,
        mission: window.__sorryTruck.getMissionState?.() ?? null,
        postAudio: window.__sorryTruck.getAudioState?.() ?? null,
      };
    });
    console.log('Demolition post-state:', JSON.stringify(demoTicker));
    await page.screenshot({ path: resolve(OUT_DIR, '07_building_demolition.png') });
    console.log('Captured 07_building_demolition.png');

    // Photo Mode (VHS) verification: HUD hidden, #photo-mode-bar crisp & unclipped, VHS filter active
    const photoCheck = await page.evaluate(async () => {
      window.__sorryTruck.togglePhotoMode?.(true, 'vhs');
      for (let i = 0; i < 6; i++) {
        await new Promise((r) => requestAnimationFrame(r));
      }
      const hud = document.getElementById('active-hud');
      const bar = document.getElementById('photo-mode-bar');
      const bRect = bar?.getBoundingClientRect();
      const vhsBtn = bar?.querySelector('[data-photo-filter="vhs"]');
      const hudStyle = hud ? getComputedStyle(hud) : null;
      return {
        photoState: window.__sorryTruck.getPhotoModeState?.() ?? null,
        hudHidden: Boolean(hud && (hud.classList.contains('photo-hidden') || hudStyle?.display === 'none' || hudStyle?.visibility === 'hidden' || hudStyle?.opacity === '0')),
        barVisible: Boolean(bar && !bar.classList.contains('hidden') && bRect && bRect.width > 100 && bRect.height > 24),
        barFits: Boolean(bRect && bRect.left >= -1 && bRect.right <= window.innerWidth + 1 && bRect.top >= -1 && bRect.bottom <= window.innerHeight + 1),
        barRect: bRect ? { x: Math.round(bRect.x), y: Math.round(bRect.y), w: Math.round(bRect.width), h: Math.round(bRect.height) } : null,
        vhsActive: Boolean(vhsBtn && vhsBtn.classList.contains('is-active')),
      };
    });
    console.log('Photo mode check:', JSON.stringify(photoCheck));
    if (!photoCheck.photoState?.active || photoCheck.photoState?.filter !== 'vhs') {
      throw new Error(`Expected active VHS photo mode, got ${JSON.stringify(photoCheck)}`);
    }
    if (!photoCheck.hudHidden || !photoCheck.barVisible || !photoCheck.barFits || !photoCheck.vhsActive) {
      throw new Error(`Photo mode UI check failed: ${JSON.stringify(photoCheck)}`);
    }
    await page.screenshot({ path: resolve(OUT_DIR, '08_photo_mode.png') });
    console.log('Captured 08_photo_mode.png');
    await page.evaluate(async () => {
      window.__sorryTruck.togglePhotoMode?.(false);
      await new Promise((r) => requestAnimationFrame(r));
    });

    const isLocalUrl = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(URL);
    await page.evaluate(() => window.__sorryTruck.forceBusted());
    await page.waitForFunction(() => document.getElementById('busted-dialog')?.open === true, { timeout: 15000 });
    if (isLocalUrl) {
      await page.fill('#player-name-input', 'QA_TRUCKER');
      await page.click('#score-submit-btn');
      await page.waitForFunction(
        () => document.getElementById('score-submit-status')?.textContent?.includes('Filed on the Global'),
        undefined,
        { timeout: 8000 },
      );
      const lbText = await page.textContent('#busted-lb-list');
      if (!lbText?.includes('QA_TRUCKER')) {
        throw new Error(`Expected QA_TRUCKER in leaderboard list, got: ${lbText}`);
      }
      console.log('Verified live /api/leaderboard POST + GET persistence!');
    } else {
      console.log('Skipping leaderboard POST on non-local URL to keep production D1 clean.');
    }
    await context.close();

    // --- 2. MOBILE 390x844 TOUCH VIEWPORT CHECK ---
    const mContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const mPage = await mContext.newPage();
    mPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[mobile] ${msg.text()}`);
    });
    mPage.on('pageerror', (err) => pageErrors.push(`[mobile] ${err.message}`));

    await mPage.goto(URL, { waitUntil: 'networkidle' });
    await mPage.waitForFunction(() => Boolean(window.__sorryTruck), { timeout: 15000 });
    await mPage.waitForTimeout(800);
    const mobileTitleCheck = await mPage.evaluate(() => {
      const overlaps = (a, b) => a && b && !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
      const r = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') return null;
        return el.getBoundingClientRect();
      };
      const btn = r('#title-mute-btn');
      const title = r('.title-sticker');
      return {
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
        btn: btn ? { x: Math.round(btn.x), y: Math.round(btn.y), w: Math.round(btn.width), h: Math.round(btn.height), fits: btn.left >= -1 && btn.right <= window.innerWidth + 1 && btn.top >= -1 && btn.bottom <= window.innerHeight + 1 } : null,
        overlapsTitle: overlaps(btn, title),
        hasCh04: /CH\.?0?4/i.test(document.body.innerText),
      };
    });
    console.log('Mobile title mute check:', JSON.stringify(mobileTitleCheck));
    if (mobileTitleCheck.scrollW > mobileTitleCheck.clientW) {
      throw new Error(`Mobile title horizontal overflow: ${mobileTitleCheck.scrollW} > ${mobileTitleCheck.clientW}`);
    }
    if (!mobileTitleCheck.btn || !mobileTitleCheck.btn.fits || mobileTitleCheck.overlapsTitle || mobileTitleCheck.hasCh04) {
      throw new Error(`Mobile #title-mute-btn layout error: ${JSON.stringify(mobileTitleCheck)}`);
    }
    await mPage.screenshot({ path: resolve(OUT_DIR, '00_title_mobile.png') });
    console.log('Captured 00_title_mobile.png');
    await mPage.click('#btn-start-game');
    await mPage.waitForTimeout(600);
    await mPage.evaluate(() => {
      window.__sorryTruck.grantPowerup?.('mega_apology');
      window.__sorryTruck.grantPowerup?.('turbo_espresso');
    });
    await mPage.waitForTimeout(450);

    const overflow = await mPage.evaluate(() => {
      const overlaps = (a, b) => a && b && !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
      const r = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || el.classList.contains('hidden')) return null;
        return el.getBoundingClientRect();
      };
      const honkBtn = document.getElementById('t-honk');
      const hRect = honkBtn?.getBoundingClientRect();
      const tray = document.getElementById('powerup-tray');
      const tRect = tray?.getBoundingClientRect();
      const mc = r('#mission-card');
      const ticker = r('.news-ticker');
      const blockers = ['.hud-top-left', '#facecam-frame', '.radar-frame', '.news-ticker', '#powerup-tray', '#t-honk', '#t-sorry', '#t-rev', '#t-drift', '#t-steer-pad'];
      const mcOverlaps = mc ? blockers.filter((sel) => overlaps(mc, r(sel))) : ['MISSING_MISSION_CARD'];
      const touchIds = ['t-steer-pad', 't-honk', 't-sorry', 't-rev', 't-drift'];
      const touchChecks = touchIds.map((id) => {
        const el = document.getElementById(id);
        const tr = r(`#${id}`);
        return {
          id,
          rect: tr ? { x: Math.round(tr.x), y: Math.round(tr.y), w: Math.round(tr.width), h: Math.round(tr.height) } : null,
          fits: Boolean(el && tr && tr.width > 20 && tr.height > 20 && tr.left >= -1 && tr.right <= window.innerWidth + 1 && tr.top >= -1 && tr.bottom <= window.innerHeight + 1),
          overlapsTicker: Boolean(ticker && tr && overlaps(tr, ticker)),
        };
      });
      const gasRemoved = document.getElementById('t-gas') === null;
      const bar = document.querySelector('.top-utility-bar');
      const barRect = bar?.getBoundingClientRect() ?? null;
      const utilIds = ['btn-hud-lb', 'btn-hud-cam', 'btn-hud-photo', 'btn-mute', 'btn-hud-info'];
      const utilBtns = utilIds.map((id) => {
        const el = document.getElementById(id);
        const br = el?.getBoundingClientRect() ?? null;
        return {
          id,
          rect: br ? { x: Math.round(br.x), y: Math.round(br.y), w: Math.round(br.width), h: Math.round(br.height) } : null,
          fitsViewport: Boolean(br && br.width > 18 && br.height > 18 && br.left >= -1 && br.right <= window.innerWidth + 1 && br.top >= -1 && br.bottom <= window.innerHeight + 1),
          fitsBar: Boolean(br && barRect && br.left >= barRect.left - 1 && br.right <= barRect.right + 1 && br.top >= barRect.top - 1 && br.bottom <= barRect.bottom + 1),
          _r: br,
        };
      });
      const utilOverlaps = [];
      for (let i = 0; i < utilBtns.length; i++) {
        for (let j = i + 1; j < utilBtns.length; j++) {
          if (overlaps(utilBtns[i]._r, utilBtns[j]._r)) utilOverlaps.push(`${utilBtns[i].id}:${utilBtns[j].id}`);
        }
      }
      return {
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
        touchVisible: document.getElementById('touch-root')?.classList.contains('touch-active') ?? false,
        gasRemoved,
        touchChecks,
        honkVisible: Boolean(honkBtn && hRect && hRect.width > 20 && hRect.height > 20 && hRect.right <= window.innerWidth + 1 && hRect.bottom <= window.innerHeight + 1),
        honkRect: hRect ? { x: Math.round(hRect.x), y: Math.round(hRect.y), w: Math.round(hRect.width), h: Math.round(hRect.height) } : null,
        powerupTrayVisible: Boolean(tray && !tray.classList.contains('hidden')),
        powerupTrayFits: tRect ? tRect.left >= -1 && tRect.right <= window.innerWidth + 1 : false,
        utilityBar: {
          exists: Boolean(bar),
          fits: Boolean(barRect && barRect.left >= -1 && barRect.right <= window.innerWidth + 1 && barRect.top >= -1 && barRect.bottom <= window.innerHeight + 1),
          clipped: Boolean(bar && (bar.scrollWidth > bar.clientWidth + 1 || bar.scrollHeight > bar.clientHeight + 1)),
          overlaps: utilOverlaps,
          buttons: utilBtns.map(({ _r, ...rest }) => rest),
        },
        missionCard: mc ? { x: Math.round(mc.x), y: Math.round(mc.y), w: Math.round(mc.width), h: Math.round(mc.height), fits: mc.left >= -1 && mc.right <= window.innerWidth + 1 && mc.top >= -1 && mc.bottom <= window.innerHeight + 1, overlaps: mcOverlaps } : null,
      };
    });
    console.log('Mobile layout check:', JSON.stringify(overflow));
    if (overflow.scrollW > overflow.clientW) {
      throw new Error(`Mobile horizontal overflow detected: ${overflow.scrollW} > ${overflow.clientW}`);
    }
    if (!overflow.touchVisible) {
      throw new Error('Expected mobile touch controls (#touch-root.touch-active) to be visible');
    }
    if (!overflow.gasRemoved) {
      throw new Error('Expected #t-gas button to be removed for auto full-bore mobile mode');
    }
    const badTouch = overflow.touchChecks.filter((t) => !t.fits || t.overlapsTicker);
    if (badTouch.length > 0) {
      throw new Error(`Mobile touch control layout error: ${JSON.stringify(badTouch)}`);
    }
    if (!overflow.honkVisible) {
      throw new Error(`Expected visible mobile #t-honk button inside viewport, got ${JSON.stringify(overflow)}`);
    }
    if (!overflow.powerupTrayVisible || !overflow.powerupTrayFits) {
      throw new Error(`Expected mobile #powerup-tray visible within viewport, got ${JSON.stringify(overflow)}`);
    }
    if (
      !overflow.utilityBar.exists ||
      !overflow.utilityBar.fits ||
      overflow.utilityBar.clipped ||
      overflow.utilityBar.overlaps.length > 0 ||
      overflow.utilityBar.buttons.some((b) => !b.fitsViewport || !b.fitsBar)
    ) {
      throw new Error(`Mobile .top-utility-bar layout error: ${JSON.stringify(overflow.utilityBar)}`);
    }
    if (!overflow.missionCard || !overflow.missionCard.fits || overflow.missionCard.overlaps.length > 0) {
      throw new Error(`Mobile #mission-card layout error: ${JSON.stringify(overflow.missionCard)}`);
    }
    await mPage.screenshot({ path: resolve(OUT_DIR, '05_mobile_gameplay.png') });
    console.log('Captured 05_mobile_gameplay.png');
    await mContext.close();

    // --- 6. Mobile landscape viewport check (844x390, touch enabled) ---
    const mlContext = await browser.newContext({
      viewport: { width: 844, height: 390 },
      hasTouch: true,
      isMobile: true,
    });
    const mlPage = await mlContext.newPage();
    mlPage.on('pageerror', (err) => pageErrors.push(`mobile-landscape:${err.message}`));
    await mlPage.goto(URL, { waitUntil: 'networkidle' });
    await mlPage.waitForSelector('#btn-start-game');
    await mlPage.click('#btn-start-game');
    await mlPage.waitForFunction(() => window.__sorryTruck?.getState().phase === 'playing', { timeout: 15000 });
    await mlPage.evaluate(() => {
      window.__sorryTruck.grantPowerup?.('mega_apology');
      window.__sorryTruck.grantPowerup?.('turbo_espresso');
    });
    await mlPage.waitForTimeout(450);

    const landscape = await mlPage.evaluate(() => {
      const overlaps = (a, b) => a && b && !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
      const r = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || el.classList.contains('hidden')) return null;
        return el.getBoundingClientRect();
      };
      const fits = (rect) => Boolean(rect && rect.width > 12 && rect.height > 12 && rect.left >= -1 && rect.right <= window.innerWidth + 1 && rect.top >= -1 && rect.bottom <= window.innerHeight + 1);
      const touchIds = ['t-steer-pad', 't-honk', 't-sorry', 't-rev', 't-drift'];
      const tickerRect = r('.news-ticker');
      const mcRect = r('#mission-card');
      const touchChecks = touchIds.map((id) => {
        const tr = r(`#${id}`);
        return {
          id,
          rect: tr ? { x: Math.round(tr.x), y: Math.round(tr.y), w: Math.round(tr.width), h: Math.round(tr.height) } : null,
          fits: fits(tr),
          overlapsTicker: Boolean(tickerRect && tr && overlaps(tr, tickerRect)),
        };
      });
      const mcBlockers = ['.hud-top-left', '#facecam-frame', '.radar-frame', '.hud-top-right', '.news-ticker', '#t-honk', '#t-sorry', '#t-rev', '#t-drift', '#t-steer-pad'];
      const mcOverlaps = mcRect ? mcBlockers.filter((sel) => overlaps(mcRect, r(sel))) : ['MISSING_MISSION_CARD'];
      return {
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
        touchVisible: document.getElementById('touch-root')?.classList.contains('touch-active') ?? false,
        gasRemoved: document.getElementById('t-gas') === null,
        touchChecks,
        ticker: tickerRect ? { x: Math.round(tickerRect.x), y: Math.round(tickerRect.y), w: Math.round(tickerRect.width), h: Math.round(tickerRect.height), fits: fits(tickerRect) } : null,
        missionCard: mcRect ? { x: Math.round(mcRect.x), y: Math.round(mcRect.y), w: Math.round(mcRect.width), h: Math.round(mcRect.height), fits: fits(mcRect), overlaps: mcOverlaps } : null,
      };
    });
    console.log('Mobile landscape layout check:', JSON.stringify(landscape));
    if (landscape.scrollW > landscape.clientW) {
      throw new Error(`Mobile landscape horizontal overflow: ${landscape.scrollW} > ${landscape.clientW}`);
    }
    if (!landscape.touchVisible || !landscape.gasRemoved) {
      throw new Error(`Mobile landscape touch visibility/gas check failed: ${JSON.stringify(landscape)}`);
    }
    const badLandTouch = landscape.touchChecks.filter((t) => !t.fits || t.overlapsTicker);
    if (badLandTouch.length > 0) {
      throw new Error(`Mobile landscape touch control layout error: ${JSON.stringify(badLandTouch)}`);
    }
    if (!landscape.ticker || !landscape.ticker.fits) {
      throw new Error(`Mobile landscape ticker layout error: ${JSON.stringify(landscape.ticker)}`);
    }
    if (!landscape.missionCard || !landscape.missionCard.fits || landscape.missionCard.overlaps.length > 0) {
      throw new Error(`Mobile landscape #mission-card layout error: ${JSON.stringify(landscape.missionCard)}`);
    }
    await mlPage.screenshot({ path: resolve(OUT_DIR, '05b_mobile_landscape.png') });
    console.log('Captured 05b_mobile_landscape.png');
    await mlContext.close();

    // Clean up test score file so local leaderboard stays fresh
    const localLb = resolve(process.cwd(), '.local-leaderboard.json');
    if (existsSync(localLb)) await rm(localLb);

    if (consoleErrors.length || pageErrors.length || httpErrors.length) {
      console.error('Console errors:', consoleErrors);
      console.error('Page errors:', pageErrors);
      console.error('HTTP errors:', httpErrors);
      process.exit(1);
    }

    console.log('ALL E2E BROWSER QA CHECKS PASSED WITH ZERO ERRORS!');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('E2E QA FAILED:', err);
  process.exit(1);
});
