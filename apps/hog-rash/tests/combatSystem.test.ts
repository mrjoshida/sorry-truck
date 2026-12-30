import { describe, expect, it } from 'vitest';
import {
  createInitialCombatState,
  equipWeapon,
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
  });
});
