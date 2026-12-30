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

    // Start gameplay & test boosted HP, instant keydown attack, weapon steal, and mid-swing action shots
    await page.click('#btn-hog-ride');
    await page.waitForFunction(() => window.__hogRash?.getState().phase === 'playing', { timeout: 10000 });
    await waitFrames(page, 8);

    // Verify boosted maxHp >= 300 on all 3 bikes
    for (const bikeId of ['the-pack', 'pit-viper', 'sorrry-hog']) {
      await page.evaluate((b) => window.__hogRash.selectBike(b), bikeId);
      const bst = await page.evaluate(() => window.__hogRash.getState());
      if (bst.maxHp < 300) throw new Error(`Expected boosted maxHp >= 300 on ${bikeId}, got ${bst.maxHp}`);
    }
    await page.evaluate(() => window.__hogRash.selectBike('the-pack'));
    await waitFrames(page, 4);

    // Verify Space fires IMMEDIATELY on keydown AND respects most recent lean side when no rival is close
    await page.keyboard.down('KeyA');
    await waitFrames(page, 4);
    await page.keyboard.up('KeyA');
    await waitFrames(page, 2);
    await page.keyboard.down('Space');
    const leftLeanState = await page.evaluate(() => window.__hogRash.getState());
    if (leftLeanState.attackKind !== 'light_left' || leftLeanState.lastLeanSide !== 'left') {
      throw new Error(`Expected Space after leaning left to swing light_left, got: ${JSON.stringify(leftLeanState)}`);
    }
    await page.keyboard.up('Space');
    await waitFrames(page, 24);

    await page.keyboard.down('KeyD');
    await waitFrames(page, 4);
    await page.keyboard.up('KeyD');
    await waitFrames(page, 2);
    await page.keyboard.down('Space');
    const rightLeanState = await page.evaluate(() => window.__hogRash.getState());
    if (rightLeanState.attackKind !== 'light_right' || rightLeanState.lastLeanSide !== 'right') {
      throw new Error(`Expected Space after leaning right to swing light_right, got: ${JSON.stringify(rightLeanState)}`);
    }
    await page.keyboard.up('Space');
    await waitFrames(page, 20);

    // Capture mid-swing action shot on THE PACK (articulated bony arm + slash arc + rival target ring + duel HP bar)
    await page.evaluate(() => {
      window.__hogRash.selectBike('the-pack');
      window.__hogRash.startRun();
      window.__hogRash.spawnTestRival(1, true);
      window.__hogRash.triggerAttack('heavy_right');
    });
    await page.waitForFunction(() => window.__hogRash?.getState().attackPhase === 'active', { timeout: 3000 });
    await waitFrames(page, 2);
    const packSwing = await page.evaluate(() => window.__hogRash.getState());
    console.log('[swing_the_pack]', JSON.stringify({ phase: packSwing.attackPhase, kind: packSwing.attackKind, drawCalls: packSwing.drawCalls, activeRivals: packSwing.activeRivals }));
    if (packSwing.drawCalls > 350) throw new Error(`Mid-swing draw calls exceeded 350 on the-pack: ${packSwing.drawCalls}`);
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_swing_the_pack.png') });

    // Capture mid-swing heavy-left shot on PIT VIPER (skinned rider SwingLeft_Heavy + gold slash arc)
    await page.evaluate(() => {
      window.__hogRash.selectBike('pit-viper');
      window.__hogRash.startRun();
      window.__hogRash.spawnTestRival(-1, false);
      window.__hogRash.triggerAttack('heavy_left');
    });
    await page.waitForFunction(() => window.__hogRash?.getState().attackPhase === 'active', { timeout: 3000 });
    await waitFrames(page, 2);
    const viperSwing = await page.evaluate(() => window.__hogRash.getState());
    console.log('[swing_pit_viper]', JSON.stringify({ phase: viperSwing.attackPhase, kind: viperSwing.attackKind, drawCalls: viperSwing.drawCalls, activeRivals: viperSwing.activeRivals }));
    if (viperSwing.drawCalls > 350) throw new Error(`Mid-swing draw calls exceeded 350 on pit-viper: ${viperSwing.drawCalls}`);
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_swing_pit_viper.png') });

    // Capture kick-left shot on SORRRY HOG (skinned rider KickLeft)
    await page.evaluate(() => {
      window.__hogRash.selectBike('sorrry-hog');
      window.__hogRash.startRun();
      window.__hogRash.spawnTestRival(-1, false);
      window.__hogRash.triggerAttack('kick_left');
    });
    await page.waitForFunction(() => window.__hogRash?.getState().attackPhase === 'active', { timeout: 3000 });
    await waitFrames(page, 2);
    const hogKick = await page.evaluate(() => window.__hogRash.getState());
    console.log('[kick_sorrry_hog]', JSON.stringify({ phase: hogKick.attackPhase, kind: hogKick.attackKind, drawCalls: hogKick.drawCalls, activeRivals: hogKick.activeRivals }));
    if (hogKick.drawCalls > 350) throw new Error(`Mid-kick draw calls exceeded 350 on sorrry-hog: ${hogKick.drawCalls}`);
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_kick_sorrry_hog.png') });

    // Switch back to THE PACK, spawn armed rival on right side and steal with Shift+Space (+ post-steal SORRRY!! shockwave!)
    await page.evaluate(() => {
      window.__hogRash.selectBike('the-pack');
      window.__hogRash.startRun();
      window.__hogRash.spawnTestRival(1, false);
    });
    await waitFrames(page, 2);
    await page.keyboard.down('ShiftLeft');
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    await page.keyboard.up('ShiftLeft');
    await page.waitForFunction(() => window.__hogRash?.getState().steals >= 1, { timeout: 3000 });
    await waitFrames(page, 4);
    const afterCombat = await page.evaluate(() => window.__hogRash.getState());
    console.log('[gameplay_gorge]', JSON.stringify(afterCombat));
    if (afterCombat.drawCalls > 350) throw new Error(`Gameplay draw calls exceeded 350: ${afterCombat.drawCalls}`);
    if (afterCombat.steals < 1 || afterCombat.apologiesYelled < 1 || afterCombat.bounty <= 0) {
      throw new Error(`Expected Shift+Space steal + Sorry + bounty: ${JSON.stringify(afterCombat)}`);
    }
    if (!/SORRRY/i.test(afterCombat.lastCallout)) {
      throw new Error(`Expected SORRRY callout after steal, got: ${afterCombat.lastCallout}`);
    }
    if (afterCombat.nitro < 60) {
      throw new Error(`Expected Shift+Space steal to grant +20 nitro without firing plain Shift boost, got ${afterCombat.nitro}`);
    }
    if (afterCombat.activeTraffic > 4) {
      throw new Error(`Expected lighter spaced traffic (<= 4 active incl patrol), got ${afterCombat.activeTraffic}`);
    }
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_gameplay_desktop.png') });

    // Verify mid-swing rival duel HUD and flank badge visible during active duel (before resetting for Shift test)
    const rivalBarVisible = await page.evaluate(() => !document.getElementById('hud-rival-bar')?.hidden);
    if (!rivalBarVisible) throw new Error('Expected #hud-rival-bar visible during active duel');
    const hitBadgeVisible = await page.evaluate(() => !document.getElementById('hud-threat-right')?.hidden || !document.getElementById('hud-threat-left')?.hidden);
    if (!hitBadgeVisible) throw new Error('Expected flank threat badge visible during active duel');

    // Verify #btn-touch-steal.is-ready lights up when an armed rival is in range, and plain Shift tap boosts (-22 nitro)
    await page.evaluate(() => {
      window.__hogRash.startRun();
      window.__hogRash.spawnTestRival(1, false);
    });
    await waitFrames(page, 6);
    const stealReady = await page.evaluate(() => document.getElementById('btn-touch-steal')?.classList.contains('is-ready') === true);
    if (!stealReady) throw new Error('Expected #btn-touch-steal.is-ready when armed rival is in range');

    const preBoostNitro = await page.evaluate(() => window.__hogRash.getState().nitro);
    await page.keyboard.down('ShiftLeft');
    await page.keyboard.up('ShiftLeft');
    await waitFrames(page, 6);
    const postBoostNitro = await page.evaluate(() => window.__hogRash.getState().nitro);
    if (postBoostNitro >= preBoostNitro - 10) {
      throw new Error(`Expected plain Shift tap to trigger nitro boost: pre=${preBoostNitro} post=${postBoostNitro}`);
    }

    // Verify spline-aligned chase camera rotates visibly into curves
    await page.evaluate(() => {
      window.__hogRash.advanceToDistance(700);
    });
    await waitFrames(page, 6);
    const curveState = await page.evaluate(() => window.__hogRash.getState());
    console.log('[curve_camera]', JSON.stringify({ distanceM: curveState.distanceM, camYawRad: curveState.camYawRad, drawCalls: curveState.drawCalls }));
    if (Math.abs(curveState.camYawRad) <= 0.08) {
      throw new Error(`Expected spline-aligned camera yaw > 0.08 on curve at s=700, got ${curveState.camYawRad}`);
    }
    if (curveState.drawCalls > 350) throw new Error(`Curve camera draw calls exceeded 350: ${curveState.drawCalls}`);
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_curve_camera.png') });

    // Verify knocking a rival into oncoming traffic triggers HEAD-ON / TRAFFIC KO!
    await page.evaluate(() => {
      window.__hogRash.spawnTrafficCrashScenario();
    });
    await waitFrames(page, 2);
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    await page.waitForFunction(() => window.__hogRash?.getState().trafficKos >= 1, undefined, { timeout: 5000 });
    await waitFrames(page, 2);
    const trafficKoState = await page.evaluate(() => window.__hogRash.getState());
    console.log('[traffic_ko]', JSON.stringify({ trafficKos: trafficKoState.trafficKos, bounty: trafficKoState.bounty, lastCallout: trafficKoState.lastCallout, drawCalls: trafficKoState.drawCalls }));
    if (trafficKoState.bounty < 800) {
      throw new Error(`Expected traffic KO bounty >= 800, got ${trafficKoState.bounty}`);
    }
    if (!/HEAD-ON KO|TRAFFIC KO/i.test(trafficKoState.lastCallout)) {
      throw new Error(`Expected HEAD-ON KO or TRAFFIC KO callout, got: ${trafficKoState.lastCallout}`);
    }
    if (trafficKoState.drawCalls > 350) throw new Error(`Traffic KO draw calls exceeded 350: ${trafficKoState.drawCalls}`);
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_traffic_ko.png') });

    // Verify Slice 2: Shift+Space steals once (starting cooldown), second Shift+Space on unarmed rival fires BOOT KICK!
    await page.evaluate(() => {
      window.__hogRash.selectBike('the-pack');
      window.__hogRash.startRun();
      window.__hogRash.spawnTestRival(1, false);
    });
    await waitFrames(page, 2);
    await page.keyboard.down('ShiftLeft');
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    await page.keyboard.up('ShiftLeft');
    await page.waitForFunction(() => window.__hogRash?.getState().steals >= 1, undefined, { timeout: 4000 });
    await page.waitForFunction(() => window.__hogRash?.getState().attackPhase === 'idle', undefined, { timeout: 4000 });
    const cdState = await page.evaluate(() => window.__hogRash.getState());
    if (cdState.stealCooldownSec <= 0) {
      throw new Error(`Expected stealCooldownSec > 0 after non-counter steal, got ${cdState.stealCooldownSec}`);
    }
    await page.keyboard.down('ShiftLeft');
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    await page.keyboard.up('ShiftLeft');
    await page.waitForFunction(() => window.__hogRash?.getState().attackPhase === 'active', undefined, { timeout: 3000 });
    await waitFrames(page, 2);
    const kickState = await page.evaluate(() => window.__hogRash.getState());
    console.log('[boot_kick]', JSON.stringify({ kind: kickState.attackKind, lastCallout: kickState.lastCallout, drawCalls: kickState.drawCalls }));
    if (kickState.attackKind !== 'kick_right' && kickState.attackKind !== 'kick_left') {
      throw new Error(`Expected Shift+Space on unarmed rival to trigger boot kick, got ${kickState.attackKind}`);
    }
    if (kickState.drawCalls > 350) throw new Error(`Boot kick draw calls exceeded 350: ${kickState.drawCalls}`);
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_boot_kick.png') });

    // Verify Slice 2: Bike visual DamageStage2 activates at low HP
    await page.evaluate(() => {
      window.__hogRash.setTestHp(100);
    });
    await waitFrames(page, 4);
    const dmgState = await page.evaluate(() => window.__hogRash.getState());
    console.log('[damage_stage2]', JSON.stringify({ hp: dmgState.hp, damageStage: dmgState.damageStage, drawCalls: dmgState.drawCalls }));
    if (dmgState.damageStage !== 2) {
      throw new Error(`Expected damageStage === 2 at 100 HP, got ${dmgState.damageStage}`);
    }
    if (dmgState.drawCalls > 350) throw new Error(`Damage stage 2 draw calls exceeded 350: ${dmgState.drawCalls}`);
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_damage_stage2.png') });

    // Verify wreckable Patrol Cruiser duel (#hud-rival-bar shows PATROL CRUISER, melee wrecks it)
    await page.evaluate(() => {
      window.__hogRash.spawnPatrolCruiserDuelScenario();
    });
    await waitFrames(page, 6);
    const cruiserHud = await page.evaluate(() => ({
      visible: !document.getElementById('hud-rival-bar')?.hidden,
      name: document.getElementById('hud-rival-name')?.textContent?.trim() || '',
    }));
    if (!cruiserHud.visible || cruiserHud.name !== 'PATROL CRUISER') {
      throw new Error(`Expected PATROL CRUISER HUD bar, got ${JSON.stringify(cruiserHud)}`);
    }
    for (let i = 0; i < 6; i++) {
      const st = await page.evaluate(() => window.__hogRash.getState());
      if (st.patrolsWrecked >= 1) break;
      await page.keyboard.down('Space');
      await page.keyboard.up('Space');
      let wrecked = false;
      for (let step = 0; step < 10; step++) {
        await waitFrames(page, 2);
        const cur = await page.evaluate(() => window.__hogRash.getState());
        if (cur.patrolsWrecked >= 1) {
          wrecked = true;
          break;
        }
      }
      if (wrecked) break;
    }
    const cruiserAfter = await page.evaluate(() => window.__hogRash.getState());
    console.log('[patrol_wreck]', JSON.stringify({ patrolsWrecked: cruiserAfter.patrolsWrecked, bounty: cruiserAfter.bounty, lastCallout: cruiserAfter.lastCallout, drawCalls: cruiserAfter.drawCalls }));
    if (cruiserAfter.patrolsWrecked < 1) {
      throw new Error(`Expected patrol cruiser to be wreckable via Space melee, got ${JSON.stringify(cruiserAfter)}`);
    }
    if (cruiserAfter.drawCalls > 350) throw new Error(`Patrol wreck draw calls exceeded 350: ${cruiserAfter.drawCalls}`);
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_patrol_wreck.png') });

    // Verify NPC vehicles launch visibly off stunt ramps
    await page.evaluate(() => {
      window.__hogRash.spawnNpcRampScenario();
    });
    await page.waitForFunction(() => window.__hogRash?.getState().npcAirborneCount >= 1, undefined, { timeout: 4000 });
    await waitFrames(page, 2);
    const npcRampState = await page.evaluate(() => window.__hogRash.getState());
    console.log('[npc_ramp]', JSON.stringify({ npcAirborneCount: npcRampState.npcAirborneCount, drawCalls: npcRampState.drawCalls }));
    if (npcRampState.drawCalls > 350) throw new Error(`NPC ramp draw calls exceeded 350: ${npcRampState.drawCalls}`);
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_npc_ramp.png') });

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

    // Verify Slice 2: slow-motion wipeout plays before automatically opening Wrecked dialog
    await page.evaluate(() => window.__hogRash.triggerWipeout());
    await page.waitForFunction(() => window.__hogRash?.getState().phase === 'wipeout', undefined, { timeout: 3000 });
    await waitFrames(page, 4);
    await page.screenshot({ path: join(OUT_DIR, 'hog_rash_wipeout.png') });
    await page.waitForFunction(
      () => window.__hogRash?.getState().phase === 'wrecked' && document.getElementById('hog-wrecked-dialog')?.open === true,
      undefined,
      { timeout: 10000 },
    );

    // Verify Escape does not close Wrecked dialog & test /api/leaderboard?game=hog-rash POST/GET
    await page.keyboard.press('Escape');
    const stillOpen = await page.evaluate(() => document.getElementById('hog-wrecked-dialog')?.open === true);
    if (!stillOpen) throw new Error('Escape closed #hog-wrecked-dialog and soft-locked game');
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
    const mTouchTooSmall = await mPage.evaluate(() =>
      Array.from(document.querySelectorAll('#btn-touch-attack, #btn-touch-steal, #btn-touch-left, #btn-touch-right'))
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { id: el.id, w: Math.round(r.width), h: Math.round(r.height) };
        })
        .filter((x) => x.w < 44 || x.h < 44),
    );
    if (mTouchTooSmall.length > 0) {
      throw new Error(`Mobile portrait combat touch targets < 44px: ${JSON.stringify(mTouchTooSmall)}`);
    }
    await mPage.screenshot({ path: join(OUT_DIR, 'hog_rash_mobile_gameplay.png') });
    const mPlayLum = await sampleCanvasBrightness(mPage);
    if (!mPlayLum.nonBlack) throw new Error(`Black canvas on mobile portrait gameplay: ${JSON.stringify(mPlayLum)}`);
    const mClippedBtns = await mPage.evaluate(() =>
      Array.from(document.querySelectorAll('#hog-hud .hog-hud-right-top a, #hog-hud .hog-hud-right-top button'))
        .map((el) => ({ text: el.textContent?.trim() || '', right: Math.round(el.getBoundingClientRect().right) }))
        .filter((x) => x.right > window.innerWidth + 1),
    );
    if (mClippedBtns.length > 0) {
      throw new Error(`Mobile portrait HUD buttons clipped off right edge: ${JSON.stringify(mClippedBtns)}`);
    }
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
    await lPage.click('#btn-hog-ride');
    await waitFrames(lPage, 6);
    const lCombatTooSmall = await lPage.evaluate(() =>
      Array.from(document.querySelectorAll('#btn-touch-attack, #btn-touch-steal, #btn-touch-left, #btn-touch-right'))
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { id: el.id, w: Math.round(r.width), h: Math.round(r.height) };
        })
        .filter((x) => x.w < 44 || x.h < 44),
    );
    if (lCombatTooSmall.length > 0) {
      throw new Error(`Mobile landscape combat touch targets < 44px: ${JSON.stringify(lCombatTooSmall)}`);
    }
    await lPage.screenshot({ path: join(OUT_DIR, 'hog_rash_mobile_landscape_gameplay.png') });
    const lPlayLum = await sampleCanvasBrightness(lPage);
    if (!lPlayLum.nonBlack) throw new Error(`Black canvas on mobile landscape gameplay: ${JSON.stringify(lPlayLum)}`);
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
