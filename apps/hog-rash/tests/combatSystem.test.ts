import { describe, expect, it } from 'vitest';
import {
  createInitialCombatState,
  equipWeapon,
  getPhaseProgress01,
  pickAutoTargetSide,
  queueOrStartPlayerAttack,
  resolveCombatActionKind,
  resolvePlayerHits,
  startPlayerAttack,
  stepPlayerCombat,
  type CombatEnemy,
} from '../src/game/CombatSystem';

function makeEnemy(overrides: Partial<CombatEnemy> = {}): CombatEnemy {
  return {
    id: 'e1',
    kind: 'rival',
    s: 50,
    lateralX: 2.0,
    hp: 80,
    maxHp: 80,
    weaponId: 'wrench',
    attackPhase: 'idle',
    attackTimer: 0,
    attackPhaseDuration: 0,
    attackTotalDuration: 0.9,
    swingSeq: 0,
    attackHeavy: false,
    staggerTimer: 0,
    hitFlashTimer: 0,
    lateralKnockVel: 0,
    knockedOut: false,
    hasBeenHitThisSwing: false,
    armored: false,
    ...overrides,
  };
}

describe('CombatSystem', () => {
  it('filters swings by side and resolves knockouts with combo bounty', () => {
    const state = createInitialCombatState('the-pack');
    const leftEnemy = makeEnemy({ id: 'left', lateralX: -2.0 });
    const rightEnemy = makeEnemy({ id: 'right', lateralX: 2.0, hp: 20 });
    const enemies = [leftEnemy, rightEnemy];

    expect(startPlayerAttack(state, 'light_right')).toBe(true);
    for (let i = 0; i < 6; i++) stepPlayerCombat(state, 0.04, enemies);
    const hits = resolvePlayerHits(state, 50, 0, enemies, 500);

    expect(hits).toHaveLength(1);
    expect(hits[0].enemyId).toBe('right');
    expect(hits[0].knockedOut).toBe(true);
    expect(leftEnemy.hp).toBe(80);
    expect(state.knockouts).toBe(1);
    expect(state.bounty).toBeGreaterThanOrEqual(400);
  });

  it('auto_steal steals armed rival weapon, triggers post-steal Sorry shockwave, heals, and boosts bounty on counter-steal', () => {
    const state = createInitialCombatState('pit-viper');
    expect(state.weaponId).toBe('bat');
    const enemy = makeEnemy({
      id: 'armed',
      weaponId: 'wrench',
      attackPhase: 'idle',
      lateralX: 1.9,
      hp: 100,
      maxHp: 100,
    });
    const other = makeEnemy({
      id: 'flanker',
      weaponId: 'bat',
      lateralX: -3.2,
      hp: 10,
      maxHp: 80,
    });

    const kind = resolveCombatActionKind(state, 'auto_steal', 50, 0, 0, [enemy, other], 'left');
    expect(kind).toBe('steal_right');
    startPlayerAttack(state, kind);
    for (let i = 0; i < 5; i++) stepPlayerCombat(state, 0.03, [enemy, other]);
    const hits = resolvePlayerHits(state, 50, 0, [enemy, other], 400);

    expect(hits).toHaveLength(1);
    expect(hits[0].stolenWeapon).toBe('wrench');
    expect(hits[0].triggeredSorry).toBe(true);
    expect(hits[0].healAmount).toBeGreaterThanOrEqual(22);
    expect(state.weaponId).toBe('wrench');
    expect(enemy.weaponId).toBeNull();
    expect(state.steals).toBe(1);
    expect(state.apologiesYelled).toBe(1);
    expect(state.postStealSorryTimer).toBeCloseTo(0.55, 2);
    expect(state.lastCallout).toMatch(/SORRRY/i);
    // Secondary flanking rider was shoved by Sorry shockwave and clamped non-lethal (>= 1 HP)
    expect(other.lateralKnockVel).toBeLessThan(0);
    expect(other.hp).toBe(1);

    // Counter-steal during heavy windup pays higher bonus bounty than normal steal
    const csState = createInitialCombatState('pit-viper');
    const winding = makeEnemy({
      id: 'cs',
      weaponId: 'crowbar',
      attackPhase: 'windup',
      attackHeavy: true,
      lateralX: 1.9,
    });
    startPlayerAttack(csState, 'steal_right');
    for (let i = 0; i < 5; i++) stepPlayerCombat(csState, 0.03, [winding]);
    const csHits = resolvePlayerHits(csState, 50, 0, [winding], 400);
    expect(csHits[0].bountyAwarded).toBeGreaterThan(hits[0].bountyAwarded);
    expect(csHits[0].callout).toMatch(/COUNTER STEAL/i);

    // Regular light attack does NOT steal weapon automatically
    const atkState = createInitialCombatState('pit-viper');
    const atkEnemy = makeEnemy({
      id: 'a',
      weaponId: 'crowbar',
      attackPhase: 'windup',
      attackHeavy: true,
      lateralX: 1.9,
    });
    startPlayerAttack(atkState, 'light_right');
    for (let i = 0; i < 5; i++) stepPlayerCombat(atkState, 0.03, [atkEnemy]);
    const atkHits = resolvePlayerHits(atkState, 50, 0, [atkEnemy], 400);
    expect(atkHits[0].stolenWeapon).toBeNull();
    expect(atkEnemy.weaponId).toBe('crowbar');
  });

  it('auto_steal shoves unarmed rivals cleanly without triggering Sorry or draining durability', () => {
    const state = createInitialCombatState('the-pack');
    const startDur = state.durability;
    const unarmed = makeEnemy({ id: 'u', weaponId: null, lateralX: -1.9, hp: 100, maxHp: 100 });
    startPlayerAttack(state, 'steal_left');
    for (let i = 0; i < 5; i++) stepPlayerCombat(state, 0.03, [unarmed]);
    const hits = resolvePlayerHits(state, 50, 0, [unarmed], 300);

    expect(hits[0].stolenWeapon).toBeNull();
    expect(hits[0].triggeredSorry).toBe(false);
    expect(hits[0].knockbackVel).toBeCloseTo(-13.8, 1);
    expect(hits[0].callout).toBe('SHOVED!');
    expect(state.durability).toBe(startDur);
    expect(state.apologiesYelled).toBe(0);
  });

  it('auto_steal only steals once per swing even when two armed rivals share the same flank', () => {
    const state = createInitialCombatState('the-pack');
    const r1 = makeEnemy({ id: 'r1', weaponId: 'wrench', lateralX: 1.8, hp: 100, maxHp: 100 });
    const r2 = makeEnemy({ id: 'r2', weaponId: 'crowbar', lateralX: 2.3, hp: 100, maxHp: 100 });
    startPlayerAttack(state, 'steal_right');
    for (let i = 0; i < 5; i++) stepPlayerCombat(state, 0.03, [r1, r2]);
    const hits = resolvePlayerHits(state, 50, 0, [r1, r2], 500);

    expect(hits.filter((h) => h.triggeredSorry)).toHaveLength(1);
    expect(state.steals).toBe(1);
    expect(state.apologiesYelled).toBe(1);
    expect(state.weaponId).toBe('wrench');
    expect(r1.weaponId).toBeNull();
    expect(r2.weaponId).toBe('crowbar');
    expect(r2.lateralKnockVel).toBeGreaterThan(0);
    expect(r2.hp).toBe(88);
  });

  it('falls back to cone when weapon durability reaches zero', () => {
    const state = createInitialCombatState('sorrry-hog');
    equipWeapon(state, 'bat');
    state.durability = 1;
    const enemy = makeEnemy({ hp: 200, lateralX: 1.8 });

    startPlayerAttack(state, 'light_right');
    for (let i = 0; i < 5; i++) stepPlayerCombat(state, 0.03, [enemy]);
    resolvePlayerHits(state, 50, 0, [enemy], 200);

    expect(state.weaponId).toBe('cone');
    expect(state.durability).toBeGreaterThan(0);
  });

  it('scales wanted stars and bounty on Road Boss defeat', () => {
    const state = createInitialCombatState('the-pack');
    const boss = makeEnemy({
      id: 'boss1',
      kind: 'boss',
      name: 'IRON JAW',
      hp: 10,
      maxHp: 230,
      lateralX: 2.0,
      armored: true,
    });

    startPlayerAttack(state, 'heavy_right');
    for (let i = 0; i < 8; i++) stepPlayerCombat(state, 0.04, [boss]);
    const hits = resolvePlayerHits(state, 50, 0, [boss], 1250);

    expect(hits[0].knockedOut).toBe(true);
    expect(state.bossesDefeated).toBe(1);
    expect(state.bounty).toBeGreaterThanOrEqual(1800);
    expect(state.wantedStars).toBeGreaterThanOrEqual(2);
    expect(hits[0].healAmount).toBeGreaterThanOrEqual(110);
  });

  it('auto-targets nearest in-reach rival, armed steal targets, steer input, and most recent lean side', () => {
    const leftNormal = makeEnemy({ id: 'l', lateralX: -1.7, attackPhase: 'idle', weaponId: null });
    const rightArmed = makeEnemy({ id: 'r', lateralX: 2.6, attackPhase: 'idle', weaponId: 'bat' });
    // Regular attack picks nearest enemy (-1.7)
    expect(pickAutoTargetSide(50, 0, 1, [leftNormal, rightArmed], 'right', 2.5, false)).toBe('left');
    // Steal prefers armed enemy in reach (+2.6)
    expect(pickAutoTargetSide(50, 0, -1, [leftNormal, rightArmed], 'left', 2.5, true)).toBe('right');
    // No enemies nearby: uses steer input, then most recent lean fallback
    expect(pickAutoTargetSide(50, 0, -0.5, [], 'right')).toBe('left');
    expect(pickAutoTargetSide(50, 0, 0.5, [], 'left')).toBe('right');
    expect(pickAutoTargetSide(50, 0, 0, [], 'left')).toBe('left');
    expect(pickAutoTargetSide(50, 0, 0, [], 'right')).toBe('right');
  });

  it('chains a 3-hit light-light-heavy finisher combo and buffers follow-up clicks', () => {
    const state = createInitialCombatState('pit-viper');
    const enemy = makeEnemy({ id: 'e', lateralX: 1.9, hp: 300, maxHp: 300 });
    const enemies = [enemy];

    const k1 = resolveCombatActionKind(state, 'auto_light', 50, 0, 0, enemies);
    expect(k1).toBe('light_right');
    expect(startPlayerAttack(state, k1)).toBe(true);
    expect(state.comboChainStep).toBe(1);
    const seq1 = state.swingSeq;

    // Pressing again during active swing buffers instead of dropping input
    const q = queueOrStartPlayerAttack(state, 'auto_light', 50, 0, 0, enemies);
    expect(q.started).toBe(false);
    expect(q.buffered).toBe(true);

    // Step through active and into recovery; buffered attack fires immediately on cancel window and returns kind
    let poppedKind: string | null = null;
    for (let i = 0; i < 14; i++) {
      const k = stepPlayerCombat(state, 0.03, enemies, 50, 0, 0);
      if (k) poppedKind = k;
    }
    expect(poppedKind).toBe('light_right');
    expect(state.swingSeq).toBe(seq1 + 1);
    expect(state.comboChainStep).toBe(2);

    // 3rd tap promotes automatically to heavy finisher
    const k3 = resolveCombatActionKind(state, 'auto_light', 50, 0, 0, enemies);
    expect(k3).toBe('heavy_right');
    expect(getPhaseProgress01('active', 0.05, 0.2)).toBeCloseTo(0.75, 2);
    expect(getPhaseProgress01('idle', 0.1, 0.2)).toBe(0);
  });

  it('awards healAmount on weapon steal and KO, and breaks armor on heavy swings', () => {
    const state = createInitialCombatState('pit-viper');
    const armored = makeEnemy({
      id: 'p1',
      kind: 'patrol',
      lateralX: 2.0,
      hp: 200,
      maxHp: 200,
      armored: true,
      weaponId: 'chain',
      attackPhase: 'windup',
      attackHeavy: true,
    });
    startPlayerAttack(state, 'steal_right');
    for (let i = 0; i < 6; i++) stepPlayerCombat(state, 0.03, [armored]);
    const stealHits = resolvePlayerHits(state, 50, 0, [armored], 600);
    expect(stealHits[0].stolenWeapon).toBe('chain');
    expect(stealHits[0].triggeredSorry).toBe(true);
    expect(stealHits[0].healAmount).toBeGreaterThanOrEqual(22);

    // Heavy swing pierces patrol armor (full damage multiplier)
    const heavyState = createInitialCombatState('the-pack');
    equipWeapon(heavyState, 'bat');
    const patrol = makeEnemy({ id: 'p2', kind: 'patrol', hp: 100, maxHp: 100, armored: true, lateralX: 2.0 });
    startPlayerAttack(heavyState, 'heavy_right');
    for (let i = 0; i < 8; i++) stepPlayerCombat(heavyState, 0.03, [patrol]);
    const heavyHits = resolvePlayerHits(heavyState, 50, 0, [patrol], 600);
    // bat dmg 22 * heavy 1.65 * the-pack 1.25 = 45.375 -> 45 (armor did NOT reduce to 33!)
    expect(heavyHits[0].damage).toBe(45);
  });

  it('never buffers surge, prioritizes in-reach rivals, preserves WEAPON BROKE callout, and skips airborne non-surge hits', () => {
    const state = createInitialCombatState('pit-viper');
    const farSteal = makeEnemy({ id: 'far', lateralX: -4.6, attackPhase: 'windup', attackHeavy: true, weaponId: 'chain' });
    const closeEnemy = makeEnemy({ id: 'near', lateralX: 2.0, attackPhase: 'idle' });
    expect(pickAutoTargetSide(50, 0, 0, [farSteal, closeEnemy], 'right', 2.35, true)).toBe('right');

    // Surge never buffers when already mid-swing
    startPlayerAttack(state, 'light_right');
    const surgeBuf = queueOrStartPlayerAttack(state, 'surge', 50, 0, 0, [closeEnemy]);
    expect(surgeBuf.started).toBe(false);
    expect(surgeBuf.buffered).toBe(false);
    expect(state.bufferedAction).toBeNull();

    // Airborne non-surge hits miss cleanly
    const airState = createInitialCombatState('the-pack');
    const target = makeEnemy({ id: 't', lateralX: 2.0, hp: 100, maxHp: 100 });
    startPlayerAttack(airState, 'light_right');
    for (let i = 0; i < 6; i++) stepPlayerCombat(airState, 0.03, [target]);
    expect(resolvePlayerHits(airState, 50, 0, [target], 100, 1.8)).toHaveLength(0);

    // Weapon break callout stays visible instead of being overwritten by SMACK!
    const breakState = createInitialCombatState('sorrry-hog');
    equipWeapon(breakState, 'bat');
    breakState.durability = 1;
    const tough = makeEnemy({ id: 'tough', lateralX: 1.9, hp: 200, maxHp: 200 });
    startPlayerAttack(breakState, 'light_right');
    for (let i = 0; i < 6; i++) stepPlayerCombat(breakState, 0.03, [tough]);
    const breakHits = resolvePlayerHits(breakState, 50, 0, [tough], 200);
    expect(breakHits[0].callout).toBe('WEAPON BROKE!');
    expect(breakState.lastCallout).toBe('WEAPON BROKE!');
  });

  it('records shovedEnemyIds when post-steal Sorry shockwave splashes nearby riders', () => {
    const state = createInitialCombatState('the-pack');
    const armed = makeEnemy({ id: 'armed-r', lateralX: 1.9, weaponId: 'crowbar' });
    const bystander = makeEnemy({ id: 'bystander-l', lateralX: -2.4, hp: 50, maxHp: 50 });
    startPlayerAttack(state, 'steal_right');
    for (let i = 0; i < 6; i++) stepPlayerCombat(state, 0.02, [armed, bystander]);
    const hits = resolvePlayerHits(state, 50, 0, [armed, bystander], 120);
    expect(hits).toHaveLength(1);
    expect(hits[0].triggeredSorry).toBe(true);
    expect(hits[0].shovedEnemyIds).toEqual(['bystander-l']);
    expect(bystander.hp).toBe(38);
  });

  it('auto_steal resolves to boot kick on unarmed rivals or during steal cooldown, while heavy windup bypasses cooldown', () => {
    const state = createInitialCombatState('the-pack');
    const startDur = state.durability;
    const unarmed = makeEnemy({
      id: 'u-kick',
      weaponId: null,
      lateralX: 1.8,
      attackPhase: 'windup',
      attackTimer: 0.4,
      hp: 100,
      maxHp: 100,
    });
    const k = resolveCombatActionKind(state, 'auto_steal', 50, 0, 0, [unarmed]);
    expect(k).toBe('kick_right');
    startPlayerAttack(state, k);
    for (let i = 0; i < 5; i++) stepPlayerCombat(state, 0.03, [unarmed]);
    const kickHits = resolvePlayerHits(state, 50, 0, [unarmed], 200);
    expect(kickHits[0].knockbackVel).toBeCloseTo(15.8, 1);
    expect(kickHits[0].callout).toBe('BOOT KICK!');
    expect(unarmed.attackPhase).toBe('idle');
    expect(state.durability).toBe(startDur);

    // Regular steal sets 3.2s cooldown; subsequent non-winding armed auto_steal kicks instead
    const cdState = createInitialCombatState('pit-viper');
    const armed = makeEnemy({ id: 'a1', weaponId: 'wrench', lateralX: 1.8, hp: 120, maxHp: 120 });
    startPlayerAttack(cdState, 'steal_right');
    for (let i = 0; i < 5; i++) stepPlayerCombat(cdState, 0.03, [armed]);
    const firstSteal = resolvePlayerHits(cdState, 50, 0, [armed], 200);
    expect(firstSteal[0].stolenWeapon).toBe('wrench');
    expect(firstSteal[0].nitroGain).toBe(20);
    expect(cdState.stealCooldownSec).toBeCloseTo(3.2, 2);

    const idleArmed = makeEnemy({ id: 'a2', weaponId: 'bat', lateralX: 1.8, attackPhase: 'idle' });
    expect(resolveCombatActionKind(cdState, 'auto_steal', 50, 0, 0, [idleArmed])).toBe('kick_right');

    // Heavy-windup armed rival bypasses cooldown and pays counter-steal bonus with zero added cooldown
    const windingArmed = makeEnemy({
      id: 'a3',
      weaponId: 'crowbar',
      lateralX: -1.8,
      attackPhase: 'windup',
      attackHeavy: true,
    });
    expect(resolveCombatActionKind(cdState, 'auto_steal', 50, 0, 0, [windingArmed])).toBe('steal_left');
    cdState.attackPhase = 'idle';
    expect(startPlayerAttack(cdState, 'steal_left')).toBe(true);
    for (let i = 0; i < 5; i++) stepPlayerCombat(cdState, 0.03, [windingArmed]);
    const csHits = resolvePlayerHits(cdState, 50, 0, [windingArmed], 200);
    expect(csHits[0].wasCounterSteal).toBe(true);
    expect(csHits[0].stolenWeapon).toBe('crowbar');
    expect(csHits[0].healAmount).toBe(30);
    expect(csHits[0].nitroGain).toBe(25);
    expect(cdState.stealCooldownSec).toBeLessThan(3.2);
  });

  it('applies distinct mechanical quirks for all 6 weapons', () => {
    // 1. Chain yank inward (light, |dx| > 2.0) and heavy whip outward
    const chainState = createInitialCombatState('the-pack');
    const farRival = makeEnemy({ id: 'ch', lateralX: 2.3, hp: 200, maxHp: 200 });
    startPlayerAttack(chainState, 'light_right');
    for (let i = 0; i < 6; i++) stepPlayerCombat(chainState, 0.03, [farRival]);
    const yank = resolvePlayerHits(chainState, 50, 0, [farRival], 100);
    expect(yank[0].knockbackVel).toBeCloseTo(-3.8, 1);
    expect(yank[0].callout).toBe('YANKED!');

    const whipState = createInitialCombatState('the-pack');
    const whipTarget = makeEnemy({ id: 'wh', lateralX: 2.3, hp: 200, maxHp: 200 });
    startPlayerAttack(whipState, 'heavy_right');
    for (let i = 0; i < 8; i++) stepPlayerCombat(whipState, 0.03, [whipTarget]);
    const whip = resolvePlayerHits(whipState, 50, 0, [whipTarget], 100);
    expect(whip[0].knockbackVel).toBeCloseTo(11.5, 1);
    expect(whip[0].callout).toBe('WHIPPED!');

    // 2. Bat heavy HOME RUN knockback (13.5 * 1.55 = 20.925)
    const batState = createInitialCombatState('pit-viper');
    const batTarget = makeEnemy({ id: 'bt', lateralX: 1.9, hp: 200, maxHp: 200 });
    startPlayerAttack(batState, 'heavy_right');
    for (let i = 0; i < 8; i++) stepPlayerCombat(batState, 0.03, [batTarget]);
    const hr = resolvePlayerHits(batState, 50, 0, [batTarget], 100);
    expect(hr[0].knockbackVel).toBeCloseTo(13.5 * 1.55, 1);
    expect(hr[0].callout).toBe('HOME RUN!');

    // 3. Crowbar +35% armored damage and heavy ARMOR CRACKED strips armored flag
    const crowState = createInitialCombatState('sorrry-hog');
    const patrol = makeEnemy({ id: 'cr', kind: 'patrol', armored: true, lateralX: 1.9, hp: 300, maxHp: 300 });
    startPlayerAttack(crowState, 'heavy_right');
    for (let i = 0; i < 8; i++) stepPlayerCombat(crowState, 0.03, [patrol]);
    const cr = resolvePlayerHits(crowState, 50, 0, [patrol], 100);
    expect(cr[0].damage).toBe(Math.round(28 * 1.85 * 1.12 * 1.35));
    expect(patrol.armored).toBe(false);
    expect(cr[0].callout).toBe('ARMOR CRACKED!');

    // 4. Wrench long stun + windup cancel
    const wrenchState = createInitialCombatState('the-pack');
    equipWeapon(wrenchState, 'wrench');
    const winder = makeEnemy({ id: 'wr', lateralX: 1.9, attackPhase: 'windup', attackTimer: 0.5, hp: 200, maxHp: 200 });
    startPlayerAttack(wrenchState, 'light_right');
    for (let i = 0; i < 8; i++) stepPlayerCombat(wrenchState, 0.03, [winder]);
    const wr = resolvePlayerHits(wrenchState, 50, 0, [winder], 100);
    expect(wr[0].callout).toBe('STUNNED!');
    expect(winder.attackPhase).toBe('idle');
    expect(winder.staggerTimer).toBeGreaterThanOrEqual(0.95);

    // 5. Rebar refills Nitro (+8 light, +14 heavy)
    const rebarState = createInitialCombatState('pit-viper');
    equipWeapon(rebarState, 'rebar');
    const rbTarget = makeEnemy({ id: 'rb', lateralX: 1.9, hp: 200, maxHp: 200 });
    startPlayerAttack(rebarState, 'light_right');
    for (let i = 0; i < 6; i++) stepPlayerCombat(rebarState, 0.03, [rbTarget]);
    expect(resolvePlayerHits(rebarState, 50, 0, [rbTarget], 100)[0].nitroGain).toBe(8);
    const rbHeavy = createInitialCombatState('pit-viper');
    equipWeapon(rbHeavy, 'rebar');
    const rbTarget2 = makeEnemy({ id: 'rb2', lateralX: 1.9, hp: 200, maxHp: 200 });
    startPlayerAttack(rbHeavy, 'heavy_right');
    for (let i = 0; i < 8; i++) stepPlayerCombat(rbHeavy, 0.03, [rbTarget2]);
    expect(resolvePlayerHits(rbHeavy, 50, 0, [rbTarget2], 100)[0].nitroGain).toBe(14);

    // 6. Cone BONK and 1.3x CONE KO bounty
    const coneState = createInitialCombatState('the-pack');
    equipWeapon(coneState, 'cone');
    const bonkTarget = makeEnemy({ id: 'cn1', lateralX: 1.9, hp: 200, maxHp: 200 });
    startPlayerAttack(coneState, 'light_right');
    for (let i = 0; i < 6; i++) stepPlayerCombat(coneState, 0.03, [bonkTarget]);
    expect(resolvePlayerHits(coneState, 50, 0, [bonkTarget], 100)[0].callout).toBe('BONK!');

    const coneKoState = createInitialCombatState('the-pack');
    equipWeapon(coneKoState, 'cone');
    const weakTarget = makeEnemy({ id: 'cn2', lateralX: 1.9, hp: 10, maxHp: 80 });
    startPlayerAttack(coneKoState, 'light_right');
    for (let i = 0; i < 6; i++) stepPlayerCombat(coneKoState, 0.03, [weakTarget]);
    const cnKo = resolvePlayerHits(coneKoState, 50, 0, [weakTarget], 100);
    expect(cnKo[0].knockedOut).toBe(true);
    expect(cnKo[0].bountyAwarded).toBe(Math.round(400 * 1.3));
    expect(cnKo[0].callout).toMatch(/^CONE KO!/);
  });

  it('awards elevated cruiser wreck payout, heal, and nitro when knocking out PATROL CRUISER', () => {
    const state = createInitialCombatState('the-pack');
    equipWeapon(state, 'crowbar');
    const cruiser = makeEnemy({
      id: 'patrol-cruiser',
      kind: 'patrol',
      name: 'PATROL CRUISER',
      hp: 10,
      maxHp: 130,
      weaponId: null,
      armored: true,
      lateralX: 2.2,
    });
    startPlayerAttack(state, 'heavy_right');
    for (let i = 0; i < 8; i++) stepPlayerCombat(state, 0.03, [cruiser]);
    const hits = resolvePlayerHits(state, 50, 0, [cruiser], 400);
    expect(hits[0].knockedOut).toBe(true);
    expect(hits[0].bountyAwarded).toBe(1200);
    expect(hits[0].healAmount).toBe(60);
    expect(hits[0].nitroGain).toBe(25);
    expect(hits[0].callout).toMatch(/^CRUISER WRECKED!/);
    expect(state.patrolsWrecked).toBe(1);
  });
});
