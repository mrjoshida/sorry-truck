import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core/GameState';

describe('GameState (Scoring, Polite Destruction, Wanted Stars, Vocal Arc, BUSTED)', () => {
  it('awards cash, builds combo up to x10, and escalates 1 to 5 Wanted Stars', () => {
    const gs = new GameState();
    gs.startRun();

    const r1 = gs.registerSmash(1200, 'MAILBOX');
    expect(r1.awarded).toBe(1200);
    expect(gs.getWantedStars()).toBe(1);

    // Hit within combo window increments multiplier
    const r2 = gs.registerSmash(2000, 'HYDRANT');
    expect(r2.combo).toBe(2);
    expect(r2.awarded).toBe(4000);

    // Push past 5-star threshold ($250k)
    for (let i = 0; i < 14; i++) {
      gs.registerSmash(25000, 'GAS PUMP');
    }
    expect(gs.getWantedStars()).toBe(5);
    expect(gs.getSnapshot().combo).toBeLessThanOrEqual(10);
  });

  it('grants Polite Destruction +50% bonus when yelling I\'M SORRRY within 2.5s of a smash and enforces 2.8s shockwave cooldown', () => {
    const gs = new GameState();
    gs.startRun();
    gs.registerSmash(10000, 'CRUISER');

    const ap1 = gs.triggerApology();
    expect(ap1.politeBonus).toBe(5000);
    expect(ap1.shockwaveFired).toBe(true);
    expect(gs.getSnapshot().apologiesOwed).toBe(15000);
    expect(gs.getSnapshot().apologiesYelled).toBe(1);

    // Immediate second press still yells/animates jaw, but shockwave is on 2.8s cooldown and cannot double-claim polite bonus
    const ap2 = gs.triggerApology();
    expect(ap2.shockwaveFired).toBe(false);
    expect(ap2.politeBonus).toBe(0);

    // Still on cooldown at 2.0s
    gs.update(2.0, 20, 0);
    expect(gs.triggerApology().shockwaveFired).toBe(false);

    // After 2.9s total cooldown resets shockwave
    gs.update(0.9, 20, 0);
    const ap3 = gs.triggerApology();
    expect(ap3.shockwaveFired).toBe(true);
  });

  it('maps Wanted Stars and low health to the 4-stage emotional vocal breakdown arc', () => {
    const gs = new GameState();
    gs.startRun();
    expect(gs.getVocalTier()).toBe('t1');

    gs.registerSmash(55000, 'BIG HIT'); // 3 stars
    expect(gs.getWantedStars()).toBe(3);
    expect(gs.getVocalTier()).toBe('t2');

    gs.registerSmash(80000, 'HUGE HIT'); // 4 stars
    expect(gs.getWantedStars()).toBe(4);
    expect(gs.getVocalTier()).toBe('t3');

    gs.applyDamage(75); // health = 25% -> exhausted pleading tier t4!
    expect(gs.getVocalTier()).toBe('t4');
  });

  it('triggers BUSTED when health reaches 0 or when boxed in below 3.5 m/s by >=2 cops for 3.0s', () => {
    const gs1 = new GameState();
    gs1.startRun();
    gs1.applyDamage(120);
    expect(gs1.getSnapshot().phase).toBe('busted');
    expect(gs1.getVocalTier()).toBe('busted');

    const gs2 = new GameState();
    gs2.startRun();
    gs2.update(1.5, 2.0, 2);
    expect(gs2.getSnapshot().phase).toBe('playing');
    expect(gs2.getSnapshot().boxedInProgress).toBeCloseTo(0.5, 2);
    gs2.update(1.6, 1.5, 3);
    expect(gs2.getSnapshot().phase).toBe('busted');
  });

  it('supports touch opening callout, tire repair bays, near-miss, big air, and spike disarm bonuses', () => {
    const gs = new GameState();
    gs.startRun(true);
    expect(gs.getSnapshot().lastCallout).toBe("TAP I'M SORRRY!");

    gs.applyDamage(60); // health = 40 (bare rims!)
    expect(gs.getSnapshot().bareRims).toBe(true);
    gs.repairRig(35); // health = 75 (fresh rubber!)
    expect(gs.getSnapshot().health).toBe(75);
    expect(gs.getSnapshot().bareRims).toBe(false);

    expect(gs.registerNearMiss()).toBe(1500);
    expect(gs.registerBigAir()).toBe(5000);
    expect(gs.registerSpikeDisarmed()).toBe(4000);
    gs.registerTreeFelled();
    gs.registerTreeFelled();
    gs.registerBuildingSmashed();
    gs.registerHorn();
    gs.registerHorn();
    gs.registerHorn();
    expect(gs.registerMissionComplete(25000)).toBe(25000);
    const snap = gs.getSnapshot();
    expect(snap.apologiesOwed).toBe(35500);
    expect(snap.bigAirCount).toBe(1);
    expect(snap.treesFelled).toBe(2);
    expect(snap.buildingsSmashed).toBe(1);
    expect(snap.hornHonks).toBe(3);
    expect(snap.missionsCompleted).toBe(1);
    expect(snap.lastCallout).toBe('MISSION COMPLETE!');

    // Routine smashes do NOT overwrite or duplicate the HUD milestone banner
    gs.registerSmash(1200, 'MAILBOX');
    gs.registerNearMiss();
    gs.registerBigAir();
    expect(gs.getSnapshot().lastCallout).toBe('MISSION COMPLETE!');

    // Milestone helper explicitly updates the banner
    gs.showBanner('GAS STATION LEVELED!');
    expect(gs.getSnapshot().lastCallout).toBe('GAS STATION LEVELED!');

    // startRun resets all badge & mission counters cleanly
    gs.startRun();
    const resetSnap = gs.getSnapshot();
    expect(resetSnap.bigAirCount).toBe(0);
    expect(resetSnap.treesFelled).toBe(0);
    expect(resetSnap.buildingsSmashed).toBe(0);
    expect(resetSnap.hornHonks).toBe(0);
    expect(resetSnap.missionsCompleted).toBe(0);
    expect(resetSnap.copsWrecked).toBe(0);
    expect(resetSnap.distanceMeters).toBe(0);
  });

  it('tracks copsWrecked and distanceMeters during play and resets them on startRun', () => {
    const gs = new GameState();
    gs.startRun();
    gs.registerCopWrecked();
    gs.registerCopWrecked();
    gs.update(2.0, 25, 0);
    gs.update(1.0, -5, 0); // reverse clamps >= 0 for odometer

    const snap = gs.getSnapshot();
    expect(snap.copsWrecked).toBe(2);
    expect(snap.distanceMeters).toBeCloseTo(50, 4);

    gs.startRun();
    expect(gs.getSnapshot().copsWrecked).toBe(0);
    expect(gs.getSnapshot().distanceMeters).toBe(0);
  });

  it('applies diminishing returns to repeated repairs, removes passive 5-star wear, and records bustedCause', () => {
    const gs = new GameState();
    gs.startRun();

    // Repeated 20% repairs drop: 20 (100%) -> 17 (85%) -> 14 (70%) -> 11 (55%) -> 8 (40%) -> 7 (35% floor)
    gs.applyDamage(80); // 20
    expect(gs.repairRig(20)).toBe(40);
    expect(gs.repairRig(20)).toBe(57);
    expect(gs.repairRig(20)).toBe(71);
    expect(gs.getSnapshot().lastCallout).toContain('DUCT TAPE PATCH!');
    expect(gs.repairRig(20)).toBe(82);
    expect(gs.repairRig(20)).toBe(90);
    expect(gs.repairRig(20)).toBe(97);

    // startRun resets repair fatigue and bustedCause
    gs.startRun();
    gs.applyDamage(60); // 40
    expect(gs.repairRig(20)).toBe(60);
    expect(gs.getSnapshot().bustedCause).toBeNull();
    expect(gs.getSnapshot().bustedDetail).toBe('');

    // Zero passive HP drain at 5 stars when driving cleanly without police hits
    gs.startRun();
    for (let i = 0; i < 14; i++) gs.registerSmash(25000, 'GAS PUMP');
    expect(gs.getWantedStars()).toBe(5);
    const hpBefore = gs.getSnapshot().health;
    for (let i = 0; i < 40; i++) {
      expect(gs.update(1.0, 25, 0)).toBe(false);
    }
    expect(gs.getSnapshot().health).toBe(hpBefore);

    // Scaled boxed-in rate arrests faster and stamps bustedCause = 'boxed_in'
    expect(gs.update(2.3, 1.0, 2, 1.35)).toBe(true);
    expect(gs.getSnapshot().phase).toBe('busted');
    expect(gs.getSnapshot().bustedCause).toBe('boxed_in');
    expect(gs.getSnapshot().bustedDetail).toBe('BOXED IN BY POLICE');

    // Damage arrest stamps bustedCause = 'health' and caller sourceLabel
    gs.startRun();
    expect(gs.applyDamage(105, 'POLICE RAM')).toBe(true);
    expect(gs.getSnapshot().bustedCause).toBe('health');
    expect(gs.getSnapshot().bustedDetail).toBe('POLICE RAM');
  });

  it('scores midair spins with combo scaling, caps at x10, arms Polite Destruction, and resets midairSpins', () => {
    const gs = new GameState();
    gs.startRun();
    expect(gs.getSnapshot().lastCallout).toBe('HIT SPACE TO APOLOGIZE!');

    // Cold combo + boost 1 -> x1 (1.0x), clears opening hint, arms +50% Polite Destruction
    const first = gs.registerMidairSpin(10_000, 1, 1.0);
    expect(first).toEqual({ awarded: 10_000, combo: 1 });
    expect(gs.getSnapshot().midairSpins).toBe(1);
    expect(gs.getWantedStars()).toBe(1);
    expect(gs.getSnapshot().lastCallout).toBe('');

    const polite = gs.triggerApology();
    expect(polite.politeBonus).toBe(5_000);
    expect(gs.getSnapshot().apologiesOwed).toBe(15_000);

    // Active combo + boost 2 -> x3 (1.4x) with scoreMultiplier 1.5
    const second = gs.registerMidairSpin(20_000, 2, 1.5);
    expect(second).toEqual({ awarded: 42_000, combo: 3 });
    expect(gs.getSnapshot().midairSpins).toBe(2);
    expect(gs.getWantedStars()).toBe(3);

    // Push combo past cap of 10 -> comboScale stays capped at 2.8x
    for (let i = 0; i < 4; i++) {
      gs.registerMidairSpin(5_000, 4, 1.0);
    }
    const capped = gs.registerMidairSpin(10_000, 4, 1.0);
    expect(capped).toEqual({ awarded: 28_000, combo: 10 });

    // Sanitizes non-finite and negative inputs safely without mutating spin count or Polite window
    const spinsBeforeSanitize = gs.getSnapshot().midairSpins;
    const sanitized = gs.registerMidairSpin(-5_000, Number.NaN, Number.POSITIVE_INFINITY);
    expect(Number.isFinite(sanitized.awarded)).toBe(true);
    expect(sanitized.awarded).toBe(0);
    expect(sanitized.combo).toBe(10);
    expect(gs.getSnapshot().midairSpins).toBe(spinsBeforeSanitize);
    const nanBase = gs.registerMidairSpin(Number.NaN, -3, -2);
    expect(nanBase).toEqual({ awarded: 0, combo: 10 });
    expect(gs.getSnapshot().midairSpins).toBe(spinsBeforeSanitize);
    const politeAfterInvalid = gs.triggerApology();
    expect(politeAfterInvalid.politeBonus).toBe(14_000);

    // Resets cleanly on startRun and ignores calls outside playing phase
    gs.forceBusted();
    expect(gs.registerMidairSpin(10_000, 2, 1.0)).toEqual({ awarded: 0, combo: 10 });
    gs.startRun();
    expect(gs.getSnapshot().midairSpins).toBe(0);
  });
});
