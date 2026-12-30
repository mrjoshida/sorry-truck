import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  MAX_SCORE_MULTIPLIER,
  MEGA_APOLOGY_AUTO_PULSE_INTERVAL_SEC,
  POWERUP_DEFS,
  POWERUP_ORDER,
  PowerupManager,
  type PowerupType,
} from '../src/core/PowerupManager';
import { PLANET_RADIUS, greatCircleDistance } from '../src/world/PlanetMath';
import {
  ROUNDABOUT_INNER_RADIUS,
  ROUNDABOUT_OUTER_RADIUS,
  getRoundaboutCenters,
  isInsideRoundaboutIsland,
  sampleRoadAtUnit,
} from '../src/world/RoadNetwork';
import {
  POWERUP_DRAW_CALL_COUNT,
  POWERUP_PAD_COUNT,
  POWERUP_REPAIR_RESPAWN_SEC,
  POWERUP_RESPAWN_SEC,
  PowerupSystem,
} from '../src/world/PowerupSystem';

describe('PowerupManager', () => {
  it('defines all 5 on-brand arcade powerups with expected durations and palette hex colors', () => {
    expect(POWERUP_ORDER).toEqual([
      'mega_apology',
      'turbo_espresso',
      'chrome_bumper',
      'cash_magnet',
      'instant_repair',
    ]);

    expect(POWERUP_DEFS.mega_apology.color).toBe('#39ff14');
    expect(POWERUP_DEFS.mega_apology.durationSec).toBe(10);
    expect(POWERUP_DEFS.mega_apology.label).toBe('MEGA APOLOGY!!');

    expect(POWERUP_DEFS.turbo_espresso.color).toBe('#38bdf8');
    expect(POWERUP_DEFS.turbo_espresso.durationSec).toBe(8);
    expect(POWERUP_DEFS.turbo_espresso.label).toBe('TURBO ESPRESSO!!');

    expect(POWERUP_DEFS.chrome_bumper.color).toBe('#facc15');
    expect(POWERUP_DEFS.chrome_bumper.durationSec).toBe(6);
    expect(POWERUP_DEFS.chrome_bumper.label).toBe('CHROME INVINCIBLE!');

    expect(POWERUP_DEFS.cash_magnet.color).toBe('#f43f5e');
    expect(POWERUP_DEFS.cash_magnet.durationSec).toBe(12);
    expect(POWERUP_DEFS.cash_magnet.label).toBe('2X CHAOS JACKPOT!');

    expect(POWERUP_DEFS.instant_repair.color).toBe('#10b981');
    expect(POWERUP_DEFS.instant_repair.durationSec).toBe(0);
    expect(POWERUP_DEFS.instant_repair.label).toBe('TIRES & RIG PATCHED!');
    expect(POWERUP_DEFS.instant_repair.instantHealPct).toBe(15);

    for (const type of POWERUP_ORDER) {
      expect(POWERUP_DEFS[type].headline.length).toBeLessThanOrEqual(46);
    }
  });

  it('activates buffs individually, reports headlines/popups, and expires cleanly', () => {
    const mgr = new PowerupManager();

    expect(mgr.getSpeedMultiplier()).toBe(1.0);
    expect(mgr.getScoreMultiplier()).toBe(1.0);
    expect(mgr.isInvincible()).toBe(false);
    expect(mgr.hasTurboEspresso()).toBe(false);
    expect(mgr.getPickupRadiusMultiplier()).toBe(1.0);
    expect(mgr.getApologyCooldownScale()).toBe(1.0);
    expect(mgr.getApologyRadiusScale()).toBe(1.0);
    expect(mgr.getActivePowerups()).toEqual([]);

    mgr.activate('turbo_espresso');
    expect(mgr.hasTurboEspresso()).toBe(true);
    expect(mgr.getSpeedMultiplier()).toBeCloseTo(1.35);
    expect(mgr.getPickupPopup('turbo_espresso')).toBe('TURBO ESPRESSO!!');
    expect(mgr.getPickupHeadline('turbo_espresso').length).toBeGreaterThan(10);

    mgr.activate('chrome_bumper');
    expect(mgr.isInvincible()).toBe(true);

    mgr.activate('cash_magnet');
    expect(mgr.getScoreMultiplier()).toBeCloseTo(2.0);
    expect(mgr.getPickupRadiusMultiplier()).toBeCloseTo(1.35);

    mgr.activate('instant_repair');
    // Instant repair does not remain in active timed buff tray.
    expect(mgr.getActivePowerups().some((entry) => entry.type === 'instant_repair')).toBe(false);

    // Expire turbo_espresso (8s) and chrome_bumper (6s) while cash_magnet (4s left) persists.
    mgr.update(8.0);
    expect(mgr.hasTurboEspresso()).toBe(false);
    expect(mgr.getSpeedMultiplier()).toBe(1.0);
    expect(mgr.isInvincible()).toBe(false);
    expect(mgr.getScoreMultiplier()).toBeCloseTo(2.0);

    const active = mgr.getActivePowerups();
    expect(active.map((e) => e.type)).toEqual(['cash_magnet']);
    expect(active[0].remainingSec).toBeCloseTo(4.0);
    expect(active[0].progress).toBeCloseTo(4.0 / 12.0);

    mgr.update(5.0);
    expect(mgr.getActivePowerups()).toEqual([]);
    expect(mgr.isInvincible()).toBe(false);
    expect(mgr.getScoreMultiplier()).toBe(1.0);
    expect(mgr.getPickupRadiusMultiplier()).toBe(1.0);
  });

  it('refreshes timer without stacking duration and composes score multipliers up to cap', () => {
    const mgr = new PowerupManager();

    mgr.activate('mega_apology');
    expect(mgr.getApologyCooldownScale()).toBeCloseTo(0.5);
    expect(mgr.getApologyRadiusScale()).toBeCloseTo(1.9);
    expect(mgr.getScoreMultiplier()).toBeCloseTo(1.5);

    mgr.update(4.0);
    expect(mgr.getRemainingSec('mega_apology')).toBeCloseTo(6.0);

    // Re-collecting refreshes to full 10s rather than adding to 16s.
    mgr.activate('mega_apology');
    expect(mgr.getRemainingSec('mega_apology')).toBeCloseTo(10.0);

    mgr.activate('cash_magnet');
    expect(mgr.getScoreMultiplier()).toBeCloseTo(3.0);
    expect(mgr.getScoreMultiplier()).toBeLessThanOrEqual(MAX_SCORE_MULTIPLIER);

    // Invalid dt values are safely ignored.
    mgr.update(Number.NaN);
    mgr.update(-5);
    expect(mgr.getRemainingSec('mega_apology')).toBeCloseTo(10.0);
  });

  it('emits mega_apology auto-pulse tick every 2.5s and clears cleanly on consume or expiry', () => {
    const mgr = new PowerupManager();
    mgr.activate('mega_apology');
    expect(mgr.consumeAutoPulse()).toBe(false);

    mgr.update(2.4);
    expect(mgr.consumeAutoPulse()).toBe(false);

    mgr.update(0.2);
    expect(mgr.consumeAutoPulse()).toBe(true);
    expect(mgr.consumeAutoPulse()).toBe(false);

    // Re-activating while active preserves pulse cadence instead of stalling it.
    mgr.activate('mega_apology');
    mgr.update(MEGA_APOLOGY_AUTO_PULSE_INTERVAL_SEC);
    expect(mgr.consumeAutoPulse()).toBe(true);

    // Fast-forward past remaining duration: triggers pending pulse only while still active, then expires.
    mgr.update(10.0);
    expect(mgr.isActive('mega_apology')).toBe(false);
    expect(mgr.getApologyCooldownScale()).toBe(1.0);
    expect(mgr.getApologyRadiusScale()).toBe(1.0);
    expect(mgr.consumeAutoPulse()).toBe(true);
    expect(mgr.consumeAutoPulse()).toBe(false);

    // Once expired, further updates never fire pulses.
    mgr.update(5.0);
    expect(mgr.consumeAutoPulse()).toBe(false);
  });

  it('clears all timers and pending flags on reset()', () => {
    const mgr = new PowerupManager();
    for (const type of POWERUP_ORDER) {
      mgr.activate(type);
    }
    mgr.update(2.6);
    mgr.reset();

    expect(mgr.getActivePowerups()).toEqual([]);
    expect(mgr.getSpeedMultiplier()).toBe(1.0);
    expect(mgr.getScoreMultiplier()).toBe(1.0);
    expect(mgr.isInvincible()).toBe(false);
    expect(mgr.hasTurboEspresso()).toBe(false);
    expect(mgr.getPickupRadiusMultiplier()).toBe(1.0);
    expect(mgr.getApologyCooldownScale()).toBe(1.0);
    expect(mgr.getApologyRadiusScale()).toBe(1.0);
    expect(mgr.consumeAutoPulse()).toBe(false);
  });
});

describe('PowerupSystem', () => {
  it('creates 15 grounded pads (3 of each type) rendered via exactly 7 shadowless InstancedMeshes', () => {
    const scene = new THREE.Scene();
    const system = new PowerupSystem(scene);

    expect(system.pads).toHaveLength(POWERUP_PAD_COUNT);
    expect(system.getDrawCallCount()).toBe(POWERUP_DRAW_CALL_COUNT);
    expect(scene.children).toContain(system.group);

    let instancedCount = 0;
    system.group.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        instancedCount++;
        expect(obj.castShadow).toBe(false);
        expect(obj.receiveShadow).toBe(false);
        expect(obj.frustumCulled).toBe(false);
      }
    });
    expect(instancedCount).toBe(POWERUP_DRAW_CALL_COUNT);

    const perType = new Map<PowerupType, number>();
    const roundabouts = getRoundaboutCenters();

    for (const pad of system.pads) {
      perType.set(pad.type, (perType.get(pad.type) ?? 0) + 1);
      expect(pad.pos.length()).toBeCloseTo(PLANET_RADIUS, 3);

      const unit = pad.pos.clone().normalize();
      expect(isInsideRoundaboutIsland(unit.x, unit.y, unit.z)).toBe(false);

      const sample = sampleRoadAtUnit(unit.x, unit.y, unit.z);
      expect(sample.onRoad).toBe(true);

      // Verify roundabout pads sit safely on the dashed rotary ring band.
      for (const rb of roundabouts) {
        const d = greatCircleDistance(pad.pos, rb.clone().multiplyScalar(PLANET_RADIUS));
        if (d < ROUNDABOUT_OUTER_RADIUS) {
          expect(d).toBeGreaterThan(ROUNDABOUT_INNER_RADIUS + 1.5);
          expect(d).toBeLessThan(ROUNDABOUT_OUTER_RADIUS - 1.5);
        }
      }
    }

    for (const type of POWERUP_ORDER) {
      expect(perType.get(type)).toBe(3);
    }

    system.dispose();
    expect(scene.children).not.toContain(system.group);
  });

  it('collects pads on proximity, hides radar points, respawns after 28s, and resets cleanly', () => {
    const system = new PowerupSystem();
    expect(system.getActiveRadarPoints()).toHaveLength(POWERUP_PAD_COUNT);

    const targetPad = system.pads[0];
    const farAway = targetPad.pos.clone().negate();

    // Far away -> zero pickups, returns stable empty array
    const noneA = system.update(0.1, farAway, 4.0);
    const noneB = system.update(0.1, farAway, 4.0);
    expect(noneA).toEqual([]);
    expect(noneA).toBe(noneB);

    // Collect target pad
    const collected = system.update(0.1, targetPad.pos.clone(), 3.2);
    expect(collected).toEqual([targetPad.type]);
    expect(system.getActiveRadarPoints()).toHaveLength(POWERUP_PAD_COUNT - 1);
    expect(
      system.getActiveRadarPoints().some((p) => p.pos === targetPad.pos),
    ).toBe(false);

    // Immediately revisiting does not double-collect
    expect(system.update(0.1, targetPad.pos.clone(), 3.2)).toEqual([]);

    // Still respawning just before 28s
    system.update(POWERUP_RESPAWN_SEC - 0.5, farAway, 3.2);
    expect(system.getActiveRadarPoints()).toHaveLength(POWERUP_PAD_COUNT - 1);

    // Crosses 28s threshold -> pad returns to active radar & becomes collectible again
    system.update(0.6, farAway, 3.2);
    expect(system.getActiveRadarPoints()).toHaveLength(POWERUP_PAD_COUNT);

    const recollected = system.update(0.1, targetPad.pos.clone(), 3.2);
    expect(recollected).toEqual([targetPad.type]);
    expect(system.getActiveRadarPoints()).toHaveLength(POWERUP_PAD_COUNT - 1);

    // reset() restores all pads immediately
    system.reset();
    expect(system.getActiveRadarPoints()).toHaveLength(POWERUP_PAD_COUNT);
    expect(system.pads.every((p) => p.respawnRemaining === 0)).toBe(true);
  });

  it('gives instant_repair pads a longer 65s respawn cooldown than offensive powerups', () => {
    const system = new PowerupSystem();
    const repairPad = system.pads.find((p) => p.type === 'instant_repair')!;
    const farAway = repairPad.pos.clone().negate();

    expect(system.update(0.1, repairPad.pos.clone(), 3.2)).toEqual(['instant_repair']);
    // Still down well past standard 28s respawn
    system.update(POWERUP_RESPAWN_SEC + 5, farAway, 3.2);
    expect(system.getActiveRadarPoints().some((p) => p.pos === repairPad.pos)).toBe(false);

    // Respawns after crossing 65s total
    system.update(POWERUP_REPAIR_RESPAWN_SEC - POWERUP_RESPAWN_SEC - 4, farAway, 3.2);
    expect(system.getActiveRadarPoints().some((p) => p.pos === repairPad.pos)).toBe(true);
  });
});
