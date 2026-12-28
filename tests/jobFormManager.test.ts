import { describe, expect, it } from 'vitest';
import { JobFormManager } from '../src/core/JobFormManager';

const baseStats = {
  treesFelled: 0,
  buildingsSmashed: 0,
  canopyCollapsed: false,
  gasPumpsExploded: 0,
  chopperDazzled: false,
  wantedStars: 0,
  copsWrecked: 0,
};

describe('JobFormManager', () => {
  it('starts on stock rig and unlocks all 4 job forms from gameplay milestones', () => {
    const mgr = new JobFormManager();
    expect(mgr.getActiveForm()).toBe('stock');
    expect(mgr.getState().unlockedForms).toEqual(['stock']);

    const logEv = mgr.evaluateUnlocks({ ...baseStats, treesFelled: 6 });
    expect(logEv?.form).toBe('logging');
    expect(mgr.hasLogDropPerk()).toBe(true);
    expect(mgr.getScoreMultiplier()).toBe(1);

    const dozerEv = mgr.evaluateUnlocks({
      ...baseStats,
      treesFelled: 6,
      buildingsSmashed: 2,
    });
    expect(dozerEv?.form).toBe('dozer');
    expect(mgr.getBuildingImpactBoost()).toBeGreaterThan(1.4);
    expect(mgr.getBuildingDamageTakenScale()).toBe(0.5);
    expect(mgr.getBuildingRecoilScale()).toBeLessThan(0.6);

    const tankerEv = mgr.evaluateUnlocks({
      ...baseStats,
      treesFelled: 6,
      buildingsSmashed: 2,
      canopyCollapsed: true,
    });
    expect(tankerEv?.form).toBe('tanker');
    expect(mgr.hasFuelFlameBoost()).toBe(true);
    expect(mgr.getApologyRadiusMultiplier()).toBeCloseTo(1.35, 3);

    const bcastEv = mgr.evaluateUnlocks({
      ...baseStats,
      treesFelled: 6,
      buildingsSmashed: 2,
      canopyCollapsed: true,
      wantedStars: 4,
      copsWrecked: 3,
    });
    expect(bcastEv?.form).toBe('broadcast');
    expect(mgr.getScoreMultiplier()).toBeCloseTo(1.25, 3);
    expect(mgr.getState().unlockedForms).toEqual([
      'stock',
      'logging',
      'dozer',
      'tanker',
      'broadcast',
    ]);
  });

  it('unlocks broadcast on chopper dazzle alone and supports cycling & reset', () => {
    const mgr = new JobFormManager();
    expect(mgr.setActiveForm('dozer')).toBe(false);

    const ev = mgr.evaluateUnlocks({ ...baseStats, chopperDazzled: true });
    expect(ev?.form).toBe('broadcast');
    expect(mgr.cycleUnlockedForm().activeForm).toBe('stock');
    expect(mgr.cycleUnlockedForm().activeForm).toBe('broadcast');

    mgr.reset();
    expect(mgr.getActiveForm()).toBe('stock');
    expect(mgr.getState().unlockedForms).toEqual(['stock']);
  });
});
