import { getBikeDef, getWeaponDef, type BikeId, type WeaponId } from '../meta';

export type AttackKind =
  | 'light_left'
  | 'light_right'
  | 'heavy_left'
  | 'heavy_right'
  | 'kick_left'
  | 'kick_right'
  | 'surge';

export type CombatPhase = 'idle' | 'windup' | 'active' | 'recovery';

export type EnemyKind = 'rival' | 'patrol' | 'boss';

export interface CombatEnemy {
  id: string;
  kind: EnemyKind;
  name?: string;
  s: number;
  lateralX: number;
  hp: number;
  maxHp: number;
  weaponId: WeaponId | null;
  attackPhase: CombatPhase;
  attackTimer: number;
  attackHeavy: boolean;
  staggerTimer: number;
  hitFlashTimer: number;
  lateralKnockVel: number;
  knockedOut: boolean;
  hasBeenHitThisSwing: boolean;
  armored: boolean;
}

export interface CombatPlayerState {
  bikeId: BikeId;
  weaponId: WeaponId;
  durability: number;
  maxDurability: number;
  attackKind: AttackKind | null;
  attackPhase: CombatPhase;
  attackTimer: number;
  hitstopSec: number;
  combo: number;
  comboTimer: number;
  maxCombo: number;
  bounty: number;
  apologiesYelled: number;
  knockouts: number;
  patrolsWrecked: number;
  steals: number;
  bossesDefeated: number;
  wantedStars: number;
  maxWantedStars: number;
  lastCallout: string;
  lastCalloutTimer: number;
}

export interface HitOutcome {
  enemyId: string;
  damage: number;
  stolenWeapon: WeaponId | null;
  knockedOut: boolean;
  knockbackVel: number;
  bountyAwarded: number;
  callout: string;
}

export function createInitialCombatState(bikeId: BikeId): CombatPlayerState {
  const bike = getBikeDef(bikeId);
  const wpn = getWeaponDef(bike.starterWeapon);
  return {
    bikeId,
    weaponId: wpn.id,
    durability: wpn.maxDurability,
    maxDurability: wpn.maxDurability,
    attackKind: null,
    attackPhase: 'idle',
    attackTimer: 0,
    hitstopSec: 0,
    combo: 0,
    comboTimer: 0,
    maxCombo: 0,
    bounty: 0,
    apologiesYelled: 0,
    knockouts: 0,
    patrolsWrecked: 0,
    steals: 0,
    bossesDefeated: 0,
    wantedStars: 1,
    maxWantedStars: 1,
    lastCallout: '',
    lastCalloutTimer: 0,
  };
}

export function equipWeapon(state: CombatPlayerState, weaponId: WeaponId): void {
  const wpn = getWeaponDef(weaponId);
  state.weaponId = wpn.id;
  state.durability = wpn.maxDurability;
  state.maxDurability = wpn.maxDurability;
}

export function awardBounty(state: CombatPlayerState, baseAmount: number, bumpCombo = true): number {
  if (bumpCombo) {
    state.combo = Math.min(20, state.combo + 1);
    state.maxCombo = Math.max(state.maxCombo, state.combo);
    state.comboTimer = 4.5;
  }
  const mult = 1 + Math.min(3.0, Math.max(0, state.combo - 1) * 0.25);
  const total = Math.round(baseAmount * mult);
  state.bounty += total;
  return total;
}

export function setCallout(state: CombatPlayerState, text: string, duration = 1.45): void {
  state.lastCallout = text;
  state.lastCalloutTimer = duration;
}

export function recomputeWantedStars(state: CombatPlayerState, distanceM: number): number {
  const heat =
    state.patrolsWrecked * 1.4 +
    state.knockouts * 0.55 +
    state.steals * 0.45 +
    state.bossesDefeated * 1.8 +
    distanceM / 1100;
  const stars = Math.max(1, Math.min(5, Math.floor(1 + heat / 2.2)));
  state.wantedStars = stars;
  state.maxWantedStars = Math.max(state.maxWantedStars, stars);
  return stars;
}

export function startPlayerAttack(state: CombatPlayerState, kind: AttackKind): boolean {
  if (state.attackPhase !== 'idle' && state.attackPhase !== 'recovery') return false;
  if (state.attackPhase === 'recovery' && state.attackTimer > 0.14) return false;
  const wpn = getWeaponDef(state.weaponId);
  state.attackKind = kind;
  state.attackPhase = 'windup';
  if (kind === 'surge') {
    state.attackTimer = 0.05;
    state.apologiesYelled += 1;
    setCallout(state, 'I AM SORRRY!!', 1.4);
  } else if (kind === 'heavy_left' || kind === 'heavy_right') {
    state.attackTimer = wpn.windupSec * 1.45;
  } else if (kind === 'kick_left' || kind === 'kick_right') {
    state.attackTimer = 0.07;
  } else {
    state.attackTimer = wpn.windupSec;
  }
  return true;
}

export function pickKickSide(
  playerS: number,
  playerLatX: number,
  enemies: readonly CombatEnemy[],
): 'kick_left' | 'kick_right' {
  let bestDist = Infinity;
  let side: 'kick_left' | 'kick_right' = 'kick_right';
  for (const e of enemies) {
    if (e.knockedOut) continue;
    const ds = Math.abs(e.s - playerS);
    if (ds > 3.6) continue;
    const dx = e.lateralX - playerLatX;
    const d = Math.hypot(dx, ds);
    if (d < bestDist) {
      bestDist = d;
      side = dx < 0 ? 'kick_left' : 'kick_right';
    }
  }
  return side;
}

export function stepPlayerCombat(
  state: CombatPlayerState,
  dtRaw: number,
  enemies: CombatEnemy[],
): void {
  const dt = Number.isFinite(dtRaw) ? Math.max(0, Math.min(0.05, dtRaw)) : 0;
  if (state.lastCalloutTimer > 0) {
    state.lastCalloutTimer = Math.max(0, state.lastCalloutTimer - dt);
  }
  if (state.comboTimer > 0) {
    state.comboTimer = Math.max(0, state.comboTimer - dt);
    if (state.comboTimer <= 0) state.combo = 0;
  }
  if (state.hitstopSec > 0) {
    state.hitstopSec = Math.max(0, state.hitstopSec - dt);
    return;
  }
  if (state.attackPhase === 'idle' || !state.attackKind) return;

  const wpn = getWeaponDef(state.weaponId);
  state.attackTimer -= dt;
  if (state.attackTimer > 0) return;

  if (state.attackPhase === 'windup') {
    state.attackPhase = 'active';
    state.attackTimer = state.attackKind === 'surge' ? 0.24 : wpn.activeSec;
    for (const e of enemies) e.hasBeenHitThisSwing = false;
  } else if (state.attackPhase === 'active') {
    state.attackPhase = 'recovery';
    state.attackTimer = state.attackKind === 'surge' ? 0.22 : wpn.recoverySec;
  } else {
    state.attackPhase = 'idle';
    state.attackKind = null;
    state.attackTimer = 0;
  }
}

export function resolvePlayerHits(
  state: CombatPlayerState,
  playerS: number,
  playerLatX: number,
  enemies: CombatEnemy[],
  distanceM: number,
  playerAirborneY = 0,
): HitOutcome[] {
  if (state.attackPhase !== 'active' || !state.attackKind) return [];
  if (playerAirborneY >= 1.25 && state.attackKind !== 'surge') return [];
  const bike = getBikeDef(state.bikeId);
  const wpn = getWeaponDef(state.weaponId);
  const kind = state.attackKind;
  const isSurge = kind === 'surge';
  const isKick = kind === 'kick_left' || kind === 'kick_right';
  const isHeavy = kind === 'heavy_left' || kind === 'heavy_right';
  const isLeft = kind === 'light_left' || kind === 'heavy_left' || kind === 'kick_left';

  const reach = isSurge ? 5.2 : isKick ? 2.45 : wpn.reachM + (isHeavy ? 0.35 : 0);
  const longWindow = isSurge ? 4.8 : 3.0;
  const outcomes: HitOutcome[] = [];

  for (const e of enemies) {
    if (e.knockedOut || e.hasBeenHitThisSwing) continue;
    const ds = Math.abs(e.s - playerS);
    const dx = e.lateralX - playerLatX;
    if (ds > longWindow) continue;
    if (!isSurge) {
      if (isLeft && dx > 0.35) continue;
      if (!isLeft && dx < -0.35) continue;
    }
    if (Math.abs(dx) > reach + 0.85) continue;

    e.hasBeenHitThisSwing = true;

    let stolenWeapon: WeaponId | null = null;
    let stealBounty = 0;
    // Signature Road Rash weapon steal: light swing or kick during rival heavy windup!
    if (
      !isSurge &&
      !isHeavy &&
      e.weaponId !== null &&
      e.attackPhase === 'windup' &&
      e.attackHeavy
    ) {
      stolenWeapon = e.weaponId;
      e.weaponId = null;
      equipWeapon(state, stolenWeapon);
      state.steals += 1;
      e.attackPhase = 'idle';
      e.attackTimer = 0;
      e.staggerTimer = 0.85;
      stealBounty = awardBounty(state, 350, true);
    }

    const baseDmg = isSurge ? 18 : isKick ? 14 : wpn.damage * (isHeavy ? wpn.heavyMultiplier : 1.0);
    const armorMult = e.armored && !wpn.armorBreak && !isSurge ? 0.72 : 1.0;
    const dmg = Math.round(baseDmg * bike.meleePower * armorMult);
    e.hp = Math.max(0, e.hp - dmg);
    e.hitFlashTimer = 0.24;
    e.staggerTimer = Math.max(e.staggerTimer, isHeavy ? 0.65 : 0.35);

    const knockDir = dx === 0 ? (isLeft ? -1 : 1) : Math.sign(dx);
    const knockVel = knockDir * (isSurge ? 13.0 : isKick ? 12.2 : wpn.knockback * (isHeavy ? 1.35 : 0.92));
    e.lateralKnockVel += knockVel;

    // Consume weapon durability on landed non-kick weapon hit
    if (!isSurge && !isKick && !stolenWeapon) {
      state.durability = Math.max(0, state.durability - (isHeavy ? 2 : 1));
      if (state.durability === 0) {
        equipWeapon(state, 'cone');
        setCallout(state, 'WEAPON BROKE!', 1.2);
      }
    }

    let knockedOut = false;
    let bountyAwarded = stealBounty;
    let callout = stolenWeapon ? `STOLE ${getWeaponDef(stolenWeapon).name.toUpperCase()}!` : isHeavy ? 'CRUSHED!' : isKick ? 'SHOVED!' : 'SMACK!';

    if (e.hp <= 0) {
      e.knockedOut = true;
      knockedOut = true;
      if (e.kind === 'boss') {
        state.bossesDefeated += 1;
        bountyAwarded += awardBounty(state, 1800, !stolenWeapon);
        callout = `${e.name ?? 'BOSS'} DOWN! +$${bountyAwarded}`;
        equipWeapon(state, 'crowbar');
      } else if (e.kind === 'patrol') {
        state.patrolsWrecked += 1;
        state.knockouts += 1;
        bountyAwarded += awardBounty(state, 650, !stolenWeapon);
        callout = `PATROL DOWN! +$${bountyAwarded}`;
      } else {
        state.knockouts += 1;
        bountyAwarded += awardBounty(state, 400, !stolenWeapon);
        callout = `KNOCKOUT! +$${bountyAwarded}`;
      }
      state.hitstopSec = 0.095;
    } else {
      if (!stolenWeapon) {
        bountyAwarded = awardBounty(state, 75, true);
      }
      state.hitstopSec = isHeavy ? 0.07 : 0.045;
    }

    recomputeWantedStars(state, distanceM);
    setCallout(state, callout, 1.45);
    outcomes.push({
      enemyId: e.id,
      damage: dmg,
      stolenWeapon,
      knockedOut,
      knockbackVel: knockVel,
      bountyAwarded,
      callout,
    });
  }

  return outcomes;
}
