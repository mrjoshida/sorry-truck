import { describe, expect, it } from 'vitest';
import {
  BROADCAST_TIER2_STARS,
  BROADCAST_TIER2_WRECKS,
  DOZER_TIER2_BUILDINGS,
  JobFormManager,
  LOGGING_REHITCH_TREES,
  LOGGING_TIER2_TREES,
  TANKER_TIER2_CANOPIES,
  TANKER_TIER2_PUMPS,
} from '../src/core/JobFormManager';

const baseStats = {
  treesFelled: 0,
  buildingsSmashed: 0,
  canopyCollapsed: false,
  canopiesCollapsed: 0,
  gasPumpsExploded: 0,
  chopperDazzled: false,
  chopperSwatted: false,
  wantedStars: 0,
  copsWrecked: 0,
};

describe('JobFormManager', () => {
  it('starts on stock rig and unlocks all 4 Tier-1 job forms from gameplay milestones', () => {
    const mgr = new JobFormManager();
    expect(mgr.getActiveForm()).toBe('stock');
    expect(mgr.getActiveTier()).toBe(1);
    expect(mgr.getState().unlockedForms).toEqual(['stock']);
    expect(mgr.getProgressHint()).toBe('3 TREES: TIMBER');

    const logEv = mgr.evaluateUnlocks({ ...baseStats, treesFelled: 3 });
    expect(logEv?.form).toBe('logging');
    expect(logEv?.tier).toBe(1);
    expect(logEv?.isTier2Upgrade).toBe(false);
    expect(mgr.hasLogDropPerk()).toBe(true);
    expect(mgr.hasFlannelWrap()).toBe(false);
    expect(mgr.hasLoggingTrailer()).toBe(false);
    expect(mgr.getScoreMultiplier()).toBe(1);

    const dozerEv = mgr.evaluateUnlocks({
      ...baseStats,
      treesFelled: 3,
      buildingsSmashed: 2,
    });
    expect(dozerEv?.form).toBe('dozer');
    expect(mgr.getBuildingImpactBoost()).toBeGreaterThan(1.4);
    expect(mgr.getBuildingDamageTakenScale()).toBe(0.5);
    expect(mgr.getBuildingRecoilScale()).toBeLessThan(0.6);

    const tankerEv = mgr.evaluateUnlocks({
      ...baseStats,
      treesFelled: 3,
      buildingsSmashed: 2,
      canopyCollapsed: true,
    });
    expect(tankerEv?.form).toBe('tanker');
    expect(mgr.hasFuelFlameBoost()).toBe(true);
    expect(mgr.hasBlueAfterburner()).toBe(false);
    expect(mgr.getApologyRadiusMultiplier()).toBeCloseTo(1.35, 3);

    const bcastEv = mgr.evaluateUnlocks({
      ...baseStats,
      treesFelled: 3,
      buildingsSmashed: 2,
      canopyCollapsed: true,
      wantedStars: 4,
      copsWrecked: 3,
    });
    expect(bcastEv?.form).toBe('broadcast');
    expect(mgr.getScoreMultiplier()).toBeCloseTo(1.25, 3);
    expect(mgr.getComboWindowMultiplier()).toBe(1.0);
    expect(mgr.getState().unlockedForms).toEqual([
      'stock',
      'logging',
      'dozer',
      'tanker',
      'broadcast',
    ]);
  });

  it('unlocks all 4 Tier-2 evolutions with stronger perks and compact progress counters', () => {
    const mgr = new JobFormManager();

    // 1. Logging Tier 1 -> progress hint -> 20-tree Timber Boss
    mgr.evaluateUnlocks({ ...baseStats, treesFelled: 3 });
    mgr.evaluateUnlocks({ ...baseStats, treesFelled: 12 });
    expect(mgr.getProgressHint()).toBe('TIMBER 12/20: FLANNEL RIG');
    const logT2 = mgr.evaluateUnlocks({ ...baseStats, treesFelled: LOGGING_TIER2_TREES });
    expect(logT2?.form).toBe('logging');
    expect(logT2?.tier).toBe(2);
    expect(logT2?.isTier2Upgrade).toBe(true);
    expect(logT2?.def.name).toBe('TIMBER BOSS');
    expect(mgr.isTimberBossActive()).toBe(true);
    expect(mgr.hasFlannelWrap()).toBe(true);
    expect(mgr.hasLoggingTrailer()).toBe(true);
    expect(mgr.getProgressHint()).toBe('TRAILER WHIP + LOGS');

    // 2. Dozer Tier 1 unlocks without stealing active Timber Boss; switch via [J] to inspect hint, then evolve to Tier 2
    const dozerT1 = mgr.evaluateUnlocks({ ...baseStats, treesFelled: LOGGING_TIER2_TREES, buildingsSmashed: 4 });
    expect(dozerT1?.form).toBe('dozer');
    expect(dozerT1?.tier).toBe(1);
    expect(dozerT1?.autoEquipped).toBe(false);
    expect(mgr.getActiveForm()).toBe('logging');
    expect(mgr.setActiveForm('dozer')).toBe(true);
    expect(mgr.getProgressHint()).toBe('DOZER 4/6: MEGA PLOW');
    const dozerT2 = mgr.evaluateUnlocks({
      ...baseStats,
      treesFelled: LOGGING_TIER2_TREES,
      buildingsSmashed: DOZER_TIER2_BUILDINGS,
    });
    expect(dozerT2?.form).toBe('dozer');
    expect(dozerT2?.tier).toBe(2);
    expect(mgr.getBuildingImpactBoost()).toBeCloseTo(2.25, 3);
    expect(mgr.getBuildingDamageTakenScale()).toBeCloseTo(0.25, 3);
    expect(mgr.getBuildingRecoilScale()).toBeCloseTo(0.22, 3);

    // 3. Tanker Tier 2 (Afterburner) via 10 gas pumps (Tier 1 unlocks without stealing Dozer Tier 2)
    const tankerT1 = mgr.evaluateUnlocks({
      ...baseStats,
      treesFelled: LOGGING_TIER2_TREES,
      buildingsSmashed: DOZER_TIER2_BUILDINGS,
      gasPumpsExploded: 6,
    });
    expect(tankerT1?.form).toBe('tanker');
    expect(tankerT1?.tier).toBe(1);
    expect(tankerT1?.autoEquipped).toBe(false);
    expect(mgr.setActiveForm('tanker')).toBe(true);
    expect(mgr.getProgressHint()).toBe('TANKER 6/10: BLUE FLAMES');
    const tankerT2 = mgr.evaluateUnlocks({
      ...baseStats,
      treesFelled: LOGGING_TIER2_TREES,
      buildingsSmashed: DOZER_TIER2_BUILDINGS,
      gasPumpsExploded: TANKER_TIER2_PUMPS,
    });
    expect(tankerT2?.form).toBe('tanker');
    expect(tankerT2?.tier).toBe(2);
    expect(mgr.hasBlueAfterburner()).toBe(true);
    expect(mgr.getApologyRadiusMultiplier()).toBeCloseTo(1.75, 3);

    // 4. Broadcast Tier 2 (CH.04 Boss) via 5 stars + 8 wrecks (Tier 1 unlocks without stealing Tanker Tier 2)
    const bcastT1 = mgr.evaluateUnlocks({
      ...baseStats,
      treesFelled: LOGGING_TIER2_TREES,
      buildingsSmashed: DOZER_TIER2_BUILDINGS,
      gasPumpsExploded: TANKER_TIER2_PUMPS,
      wantedStars: 4,
      copsWrecked: 5,
    });
    expect(bcastT1?.form).toBe('broadcast');
    expect(bcastT1?.tier).toBe(1);
    expect(bcastT1?.autoEquipped).toBe(false);
    expect(mgr.setActiveForm('broadcast')).toBe(true);
    expect(mgr.getProgressHint()).toBe('CH.04 5/8: DUAL DISH');
    const bcastT2 = mgr.evaluateUnlocks({
      ...baseStats,
      treesFelled: LOGGING_TIER2_TREES,
      buildingsSmashed: DOZER_TIER2_BUILDINGS,
      gasPumpsExploded: TANKER_TIER2_PUMPS,
      wantedStars: BROADCAST_TIER2_STARS,
      copsWrecked: BROADCAST_TIER2_WRECKS,
    });
    expect(bcastT2?.form).toBe('broadcast');
    expect(bcastT2?.tier).toBe(2);
    expect(mgr.getScoreMultiplier()).toBeCloseTo(1.5, 3);
    expect(mgr.getComboWindowMultiplier()).toBeCloseTo(1.55, 3);
    expect(mgr.getState().tier2Forms).toEqual(['logging', 'dozer', 'tanker', 'broadcast']);

    // Cycling preserves Tier 2 status on unlocked forms
    expect(mgr.cycleUnlockedForm().activeForm).toBe('stock');
    const backToLog = mgr.cycleUnlockedForm();
    expect(backToLog.activeForm).toBe('logging');
    expect(backToLog.activeTier).toBe(2);
    expect(mgr.hasLoggingTrailer()).toBe(true);
  });

  it('supports direct-to-Tier-2 unlocks (chopper swat / 2 canopies) and clean reset', () => {
    const mgr = new JobFormManager();
    expect(mgr.setActiveForm('dozer')).toBe(false);

    const swatEv = mgr.evaluateUnlocks({ ...baseStats, chopperSwatted: true });
    expect(swatEv?.form).toBe('broadcast');
    expect(swatEv?.tier).toBe(2);
    expect(swatEv?.isTier2Upgrade).toBe(false);

    const canopyEv = mgr.evaluateUnlocks({
      ...baseStats,
      chopperSwatted: true,
      canopiesCollapsed: TANKER_TIER2_CANOPIES,
    });
    expect(canopyEv?.form).toBe('tanker');
    expect(canopyEv?.tier).toBe(2);

    mgr.reset();
    expect(mgr.getActiveForm()).toBe('stock');
    expect(mgr.getActiveTier()).toBe(1);
    expect(mgr.getState().unlockedForms).toEqual(['stock']);
    expect(mgr.getState().tier2Forms).toEqual([]);
    expect(mgr.hasLoggingTrailer()).toBe(false);
  });

  it('does not steal active Tier-2 Timber Boss on Tier-1 unlock and resets tree baseline on trailer destruction', () => {
    const mgr = new JobFormManager();
    const t2Ev = mgr.evaluateUnlocks({ ...baseStats, treesFelled: 24 });
    expect(t2Ev?.form).toBe('logging');
    expect(t2Ev?.tier).toBe(2);
    expect(t2Ev?.autoEquipped).toBe(true);
    expect(mgr.hasLoggingTrailer()).toBe(true);

    // Tier-1 unlock while piloting Tier-2 Timber Boss stays unlocked in [J] without stealing the trailer
    const dozerT1 = mgr.evaluateUnlocks({ ...baseStats, treesFelled: 24, buildingsSmashed: 2 });
    expect(dozerT1?.form).toBe('dozer');
    expect(dozerT1?.tier).toBe(1);
    expect(dozerT1?.autoEquipped).toBe(false);
    expect(mgr.getActiveForm()).toBe('logging');
    expect(mgr.hasLoggingTrailer()).toBe(true);
    expect(mgr.getState().unlockedForms).toContain('dozer');

    // Wrecking the trailer fully resets Logging so 3 fresh trees restore cab logs
    // and 10 fresh trees (LOGGING_REHITCH_TREES) re-hitch a fresh Timber Boss trailer.
    const afterWreck = mgr.onTrailerDestroyed(24);
    expect(afterWreck.activeForm).toBe('stock');
    expect(afterWreck.activeTier).toBe(1);
    expect(afterWreck.unlockedForms).not.toContain('logging');
    expect(afterWreck.tier2Forms).not.toContain('logging');
    expect(mgr.hasLoggingTrailer()).toBe(false);
    expect(mgr.hasFlannelWrap()).toBe(false);
    expect(mgr.getProgressHint()).toBe('3 TREES: LOGS BACK');

    expect(mgr.evaluateUnlocks({ ...baseStats, treesFelled: 26, buildingsSmashed: 2 })).toBeNull();
    expect(mgr.getProgressHint()).toBe('TIMBER 2/3: LOGS');

    // 3 fresh trees immediately re-unlock & auto-equip Timber Hauler (cab logs back!)
    const reT1 = mgr.evaluateUnlocks({ ...baseStats, treesFelled: 27, buildingsSmashed: 2 });
    expect(reT1?.form).toBe('logging');
    expect(reT1?.tier).toBe(1);
    expect(reT1?.autoEquipped).toBe(true);
    expect(mgr.hasLogDropPerk()).toBe(true);
    expect(mgr.hasLoggingTrailer()).toBe(false);
    expect(mgr.getProgressHint()).toBe(`TIMBER 3/${LOGGING_REHITCH_TREES}: NEW TRAILER`);

    // Even if another kit reaches Tier 2 in the meantime, 10 fresh trees always re-hitch Timber Boss
    const dozerT2 = mgr.evaluateUnlocks({
      ...baseStats,
      treesFelled: 27,
      buildingsSmashed: DOZER_TIER2_BUILDINGS,
    });
    expect(dozerT2?.form).toBe('dozer');
    expect(dozerT2?.tier).toBe(2);
    expect(mgr.getActiveForm()).toBe('dozer');

    expect(
      mgr.evaluateUnlocks({
        ...baseStats,
        treesFelled: 24 + LOGGING_REHITCH_TREES - 1,
        buildingsSmashed: DOZER_TIER2_BUILDINGS,
      }),
    ).toBeNull();
    expect(mgr.hasLoggingTrailer()).toBe(false);

    const reEarn = mgr.evaluateUnlocks({
      ...baseStats,
      treesFelled: 24 + LOGGING_REHITCH_TREES,
      buildingsSmashed: DOZER_TIER2_BUILDINGS,
    });
    expect(reEarn?.form).toBe('logging');
    expect(reEarn?.tier).toBe(2);
    expect(reEarn?.autoEquipped).toBe(true);
    expect(mgr.hasLoggingTrailer()).toBe(true);

    // reset() restores tree baseline back to 0 and initial 20-tree threshold
    mgr.reset();
    expect(mgr.evaluateUnlocks({ ...baseStats, treesFelled: 10 })?.tier).toBe(1);
    const freshT2 = mgr.evaluateUnlocks({ ...baseStats, treesFelled: 20 });
    expect(freshT2?.form).toBe('logging');
    expect(freshT2?.tier).toBe(2);
  });

  it('prefers simultaneous Tier-2 unlock over a later Tier-1 unlock in the same tick', () => {
    const mgr = new JobFormManager();
    const ev = mgr.evaluateUnlocks({ ...baseStats, treesFelled: 20, buildingsSmashed: 2 });
    expect(ev?.form).toBe('logging');
    expect(ev?.tier).toBe(2);
    expect(ev?.autoEquipped).toBe(true);
    expect(mgr.getActiveForm()).toBe('logging');
    expect(mgr.hasLoggingTrailer()).toBe(true);
    expect(mgr.getState().unlockedForms).toContain('dozer');
  });
});
