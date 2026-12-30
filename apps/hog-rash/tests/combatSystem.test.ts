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

  it('steals rival weapon when landing a light swing during rival heavy windup', () => {
    const state = createInitialCombatState('pit-viper');
    expect(state.weaponId).toBe('bat');
    const enemy = makeEnemy({
      weaponId: 'wrench',
      attackPhase: 'windup',
      attackHeavy: true,
      attackTimer: 0.5,
      lateralX: 1.9,
    });

    startPlayerAttack(state, 'light_right');
    for (let i = 0; i < 5; i++) stepPlayerCombat(state, 0.03, [enemy]);
    const hits = resolvePlayerHits(state, 50, 0, [enemy], 400);

    expect(hits).toHaveLength(1);
    expect(hits[0].stolenWeapon).toBe('wrench');
    expect(state.weaponId).toBe('wrench');
    expect(enemy.weaponId).toBeNull();
    expect(state.steals).toBe(1);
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

  it('auto-targets stealable rival first, then nearest rival, then steer input', () => {
    const leftNormal = makeEnemy({ id: 'l', lateralX: -1.7, attackPhase: 'idle' });
    const rightSteal = makeEnemy({ id: 'r', lateralX: 2.6, attackPhase: 'windup', attackHeavy: true, weaponId: 'bat' });
    expect(pickAutoTargetSide(50, 0, -1, [leftNormal, rightSteal])).toBe('right');
    expect(pickAutoTargetSide(50, 0, 1, [leftNormal])).toBe('left');
    expect(pickAutoTargetSide(50, 0, -0.5, [])).toBe('left');
    expect(pickAutoTargetSide(50, 0, 0.5, [])).toBe('right');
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
    startPlayerAttack(state, 'light_right');
    for (let i = 0; i < 6; i++) stepPlayerCombat(state, 0.03, [armored]);
    const stealHits = resolvePlayerHits(state, 50, 0, [armored], 600);
    expect(stealHits[0].stolenWeapon).toBe('chain');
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

  it('never buffers surge, prioritizes in-reach rivals over out-of-reach steals, preserves WEAPON BROKE callout, and skips airborne non-surge hits', () => {
    const state = createInitialCombatState('pit-viper');
    const farSteal = makeEnemy({ id: 'far', lateralX: -4.2, attackPhase: 'windup', attackHeavy: true, weaponId: 'chain' });
    const closeEnemy = makeEnemy({ id: 'near', lateralX: 2.0, attackPhase: 'idle' });
    expect(pickAutoTargetSide(50, 0, 0, [farSteal, closeEnemy], 'right', 2.35)).toBe('right');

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
});
