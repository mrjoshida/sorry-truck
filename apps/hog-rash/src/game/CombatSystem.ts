import { getBikeDef, getWeaponDef, type BikeId, type WeaponId } from '../meta';

export type AttackKind =
  | 'light_left'
  | 'light_right'
  | 'heavy_left'
  | 'heavy_right'
  | 'kick_left'
  | 'kick_right'
  | 'steal_left'
  | 'steal_right'
  | 'surge';

export type CombatActionRequest =
  | 'auto_light'
  | 'auto_heavy'
  | 'auto_kick'
  | 'auto_steal'
  | 'swing_left'
  | 'swing_right'
  | AttackKind;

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
  attackPhaseDuration: number;
  attackTotalDuration: number;
  swingSeq: number;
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
  attackPhaseDuration: number;
  attackTotalDuration: number;
  swingSeq: number;
  comboChainStep: 0 | 1 | 2 | 3;
  comboChainTimer: number;
  bufferedAction: CombatActionRequest | null;
  bufferedActionTimer: number;
  postStealSorryTimer: number;
  stealCooldownSec: number;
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
  healAmount: number;
  nitroGain: number;
  triggeredSorry: boolean;
  wasCounterSteal: boolean;
  callout: string;
  shovedEnemyIds?: string[];
}

interface AttackDurations {
  windup: number;
  active: number;
  recovery: number;
}

function getAttackDurations(kind: AttackKind, wpn: ReturnType<typeof getWeaponDef>): AttackDurations {
  if (kind === 'surge') {
    return { windup: 0.04, active: 0.26, recovery: 0.20 };
  }
  if (kind === 'steal_left' || kind === 'steal_right') {
    return { windup: 0.06, active: 0.22, recovery: 0.18 };
  }
  if (kind === 'heavy_left' || kind === 'heavy_right') {
    return {
      windup: wpn.windupSec * 1.35,
      active: wpn.activeSec + 0.04,
      recovery: wpn.recoverySec * 1.1,
    };
  }
  if (kind === 'kick_left' || kind === 'kick_right') {
    return { windup: 0.05, active: 0.20, recovery: 0.18 };
  }
  return {
    windup: wpn.windupSec,
    active: wpn.activeSec,
    recovery: wpn.recoverySec,
  };
}

export function getPhaseProgress01(phase: CombatPhase, timer: number, duration: number): number {
  if (phase === 'idle') return 0;
  const p = 1 - timer / Math.max(0.001, duration);
  if (!Number.isFinite(p)) return 0;
  return p < 0 ? 0 : p > 1 ? 1 : p;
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
    attackPhaseDuration: 0,
    attackTotalDuration: 0,
    swingSeq: 0,
    comboChainStep: 0,
    comboChainTimer: 0,
    bufferedAction: null,
    bufferedActionTimer: 0,
    postStealSorryTimer: 0,
    stealCooldownSec: 0,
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

export function pickAutoTargetSide(
  playerS: number,
  playerLatX: number,
  steerInput: number,
  enemies: readonly CombatEnemy[],
  fallbackSide: 'left' | 'right' = 'right',
  weaponReachM = 2.5,
  preferArmed = false,
): 'left' | 'right' {
  const maxReachDs = preferArmed ? 4.0 : 3.6;
  const maxReachLat = (preferArmed ? Math.max(2.85, weaponReachM + 0.35) : weaponReachM) + 1.05;
  let bestWindupArmedDist = Infinity;
  let windupArmedSide: 'left' | 'right' | null = null;
  let bestArmedDist = Infinity;
  let armedSide: 'left' | 'right' | null = null;
  let bestInReachDist = Infinity;
  let inReachSide: 'left' | 'right' | null = null;
  let bestDist = Infinity;
  let nearestSide: 'left' | 'right' | null = null;

  for (const e of enemies) {
    if (e.knockedOut) continue;
    const ds = Math.abs(e.s - playerS);
    const dx = e.lateralX - playerLatX;
    if (ds > 5.2 || Math.abs(dx) > 4.8) continue;
    const d = Math.hypot(dx, ds * 0.8);
    const side: 'left' | 'right' = dx < 0 ? 'left' : 'right';
    const inReach = ds <= maxReachDs && Math.abs(dx) <= maxReachLat;
    if (preferArmed && inReach && e.weaponId !== null) {
      if (e.attackPhase === 'windup' && e.attackHeavy && d < bestWindupArmedDist) {
        bestWindupArmedDist = d;
        windupArmedSide = side;
      }
      if (d < bestArmedDist) {
        bestArmedDist = d;
        armedSide = side;
      }
    }
    if (inReach && d < bestInReachDist) {
      bestInReachDist = d;
      inReachSide = side;
    }
    if (d < bestDist) {
      bestDist = d;
      nearestSide = side;
    }
  }
  if (windupArmedSide) return windupArmedSide;
  if (armedSide) return armedSide;
  if (inReachSide) return inReachSide;
  if (nearestSide) return nearestSide;
  if (steerInput < -0.15) return 'left';
  if (steerInput > 0.15) return 'right';
  return fallbackSide;
}

export function resolveCombatActionKind(
  state: CombatPlayerState,
  req: CombatActionRequest,
  playerS: number,
  playerLatX: number,
  steerInput: number,
  enemies: readonly CombatEnemy[],
  lastLeanSide: 'left' | 'right' = 'right',
): AttackKind {
  const wpnReach = getWeaponDef(state.weaponId).reachM;
  if (req === 'auto_light') {
    const side = pickAutoTargetSide(playerS, playerLatX, steerInput, enemies, lastLeanSide, wpnReach, false);
    const finisher = state.comboChainTimer > 0 && state.comboChainStep === 2;
    return finisher
      ? side === 'left' ? 'heavy_left' : 'heavy_right'
      : side === 'left' ? 'light_left' : 'light_right';
  }
  if (req === 'auto_steal') {
    const maxReachDs = 4.0;
    const maxReachLat = Math.max(2.85, wpnReach + 0.35) + 1.05;
    let bestWindupDist = Infinity;
    let windupSide: 'left' | 'right' | null = null;
    let bestArmedDist = Infinity;
    let armedSide: 'left' | 'right' | null = null;
    for (const e of enemies) {
      if (e.knockedOut || e.weaponId === null) continue;
      const ds = Math.abs(e.s - playerS);
      const dx = e.lateralX - playerLatX;
      if (ds > maxReachDs || Math.abs(dx) > maxReachLat) continue;
      const d = Math.hypot(dx, ds * 0.8);
      const side: 'left' | 'right' = dx < 0 ? 'left' : 'right';
      if (e.attackPhase === 'windup' && e.attackHeavy && d < bestWindupDist) {
        bestWindupDist = d;
        windupSide = side;
      }
      if (d < bestArmedDist) {
        bestArmedDist = d;
        armedSide = side;
      }
    }
    if (windupSide) return windupSide === 'left' ? 'steal_left' : 'steal_right';
    if (state.stealCooldownSec <= 0 && armedSide) {
      return armedSide === 'left' ? 'steal_left' : 'steal_right';
    }
    const kickSide = pickAutoTargetSide(playerS, playerLatX, steerInput, enemies, lastLeanSide, 2.65, false);
    return kickSide === 'left' ? 'kick_left' : 'kick_right';
  }
  if (req === 'swing_left') {
    return state.comboChainTimer > 0 && state.comboChainStep === 2 ? 'heavy_left' : 'light_left';
  }
  if (req === 'swing_right') {
    return state.comboChainTimer > 0 && state.comboChainStep === 2 ? 'heavy_right' : 'light_right';
  }
  if (req === 'auto_heavy') {
    const side = pickAutoTargetSide(playerS, playerLatX, steerInput, enemies, lastLeanSide, wpnReach, false);
    return side === 'left' ? 'heavy_left' : 'heavy_right';
  }
  if (req === 'auto_kick') {
    const side = pickAutoTargetSide(playerS, playerLatX, steerInput, enemies, lastLeanSide, 2.65, false);
    return side === 'left' ? 'kick_left' : 'kick_right';
  }
  return req;
}

export function startPlayerAttack(state: CombatPlayerState, kind: AttackKind): boolean {
  if (state.attackPhase !== 'idle' && state.attackPhase !== 'recovery') return false;
  if (state.attackPhase === 'recovery' && state.attackTimer > 0.12) return false;
  const wpn = getWeaponDef(state.weaponId);
  const dur = getAttackDurations(kind, wpn);
  state.attackKind = kind;
  state.attackPhase = 'windup';
  state.attackTimer = dur.windup;
  state.attackPhaseDuration = dur.windup;
  state.attackTotalDuration = dur.windup + dur.active + dur.recovery;
  state.swingSeq += 1;
  if (kind === 'surge') {
    state.apologiesYelled += 1;
    setCallout(state, 'I AM SORRRY!!', 1.4);
  } else if (kind === 'heavy_left' || kind === 'heavy_right') {
    state.comboChainStep = 3;
    state.comboChainTimer = 0.95;
  } else if (kind === 'kick_left' || kind === 'kick_right' || kind === 'steal_left' || kind === 'steal_right') {
    state.comboChainTimer = Math.max(state.comboChainTimer, 0.75);
  } else {
    state.comboChainStep = state.comboChainTimer > 0 && state.comboChainStep === 1 ? 2 : 1;
    state.comboChainTimer = 0.95;
  }
  return true;
}

export function queueOrStartPlayerAttack(
  state: CombatPlayerState,
  req: CombatActionRequest,
  playerS: number,
  playerLatX: number,
  steerInput: number,
  enemies: readonly CombatEnemy[],
  lastLeanSide: 'left' | 'right' = 'right',
): { started: boolean; buffered: boolean; kind: AttackKind | null } {
  const kind = resolveCombatActionKind(state, req, playerS, playerLatX, steerInput, enemies, lastLeanSide);
  if (startPlayerAttack(state, kind)) {
    state.bufferedAction = null;
    state.bufferedActionTimer = 0;
    return { started: true, buffered: false, kind };
  }
  // Never buffer 'surge' so nitro checks and shockwave FX cannot be bypassed
  if (req === 'surge') {
    return { started: false, buffered: false, kind: null };
  }
  state.bufferedAction = req;
  state.bufferedActionTimer = 0.38;
  return { started: false, buffered: true, kind: null };
}

export function pickKickSide(
  playerS: number,
  playerLatX: number,
  enemies: readonly CombatEnemy[],
): 'kick_left' | 'kick_right' {
  return pickAutoTargetSide(playerS, playerLatX, 0, enemies) === 'left' ? 'kick_left' : 'kick_right';
}

export function stepPlayerCombat(
  state: CombatPlayerState,
  dtRaw: number,
  enemies: CombatEnemy[],
  playerS = 0,
  playerLatX = 0,
  steerInput = 0,
  lastLeanSide: 'left' | 'right' = 'right',
): AttackKind | null {
  const dt = Number.isFinite(dtRaw) ? Math.max(0, Math.min(0.05, dtRaw)) : 0;
  if (state.lastCalloutTimer > 0) {
    state.lastCalloutTimer = Math.max(0, state.lastCalloutTimer - dt);
  }
  if (state.postStealSorryTimer > 0) {
    state.postStealSorryTimer = Math.max(0, state.postStealSorryTimer - dt);
  }
  if (state.stealCooldownSec > 0) {
    state.stealCooldownSec = Math.max(0, state.stealCooldownSec - dt);
  }
  if (state.comboTimer > 0) {
    state.comboTimer = Math.max(0, state.comboTimer - dt);
    if (state.comboTimer <= 0) state.combo = 0;
  }
  if (state.comboChainTimer > 0) {
    state.comboChainTimer = Math.max(0, state.comboChainTimer - dt);
    if (state.comboChainTimer <= 0) state.comboChainStep = 0;
  }
  if (state.bufferedActionTimer > 0) {
    state.bufferedActionTimer = Math.max(0, state.bufferedActionTimer - dt);
    if (state.bufferedActionTimer <= 0) state.bufferedAction = null;
  }
  if (state.hitstopSec > 0) {
    state.hitstopSec = Math.max(0, state.hitstopSec - dt);
    return null;
  }

  if (state.attackPhase !== 'idle' && state.attackKind) {
    const wpn = getWeaponDef(state.weaponId);
    const dur = getAttackDurations(state.attackKind, wpn);
    state.attackTimer -= dt;
    if (state.attackTimer <= 0) {
      if (state.attackPhase === 'windup') {
        state.attackPhase = 'active';
        state.attackTimer = dur.active;
        state.attackPhaseDuration = dur.active;
        for (const e of enemies) e.hasBeenHitThisSwing = false;
      } else if (state.attackPhase === 'active') {
        state.attackPhase = 'recovery';
        state.attackTimer = dur.recovery;
        state.attackPhaseDuration = dur.recovery;
      } else {
        state.attackPhase = 'idle';
        state.attackKind = null;
        state.attackTimer = 0;
        state.attackPhaseDuration = 0;
      }
    }
  }

  if (
    state.bufferedAction &&
    state.bufferedAction !== 'surge' &&
    (state.attackPhase === 'idle' || (state.attackPhase === 'recovery' && state.attackTimer <= 0.12))
  ) {
    const req = state.bufferedAction;
    const kind = resolveCombatActionKind(state, req, playerS, playerLatX, steerInput, enemies, lastLeanSide);
    if (startPlayerAttack(state, kind)) {
      state.bufferedAction = null;
      state.bufferedActionTimer = 0;
      return kind;
    }
  }
  return null;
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
  const isSteal = kind === 'steal_left' || kind === 'steal_right';
  const isKick = kind === 'kick_left' || kind === 'kick_right';
  const isHeavy = kind === 'heavy_left' || kind === 'heavy_right';
  const isLeft = kind === 'light_left' || kind === 'heavy_left' || kind === 'kick_left' || kind === 'steal_left';

  const reach = isSurge ? 5.4 : isSteal ? Math.max(2.85, wpn.reachM + 0.35) : isKick ? 2.65 : wpn.reachM + (isHeavy ? 0.45 : 0.15);
  const longWindow = isSurge ? 5.4 : isSteal ? 4.0 : isKick ? 3.8 : 3.6;
  const outcomes: HitOutcome[] = [];
  let stoleThisSwing = false;

  for (const e of enemies) {
    if (e.knockedOut || e.hasBeenHitThisSwing) continue;
    const ds = Math.abs(e.s - playerS);
    const dx = e.lateralX - playerLatX;
    if (ds > longWindow) continue;
    if (!isSurge) {
      if (isLeft && dx > 0.65) continue;
      if (!isLeft && dx < -0.65) continue;
    }
    if (Math.abs(dx) > reach + 1.05) continue;

    e.hasBeenHitThisSwing = true;

    let stolenWeapon: WeaponId | null = null;
    let stealBounty = 0;
    let healAmount = 0;
    let nitroGain = 0;
    let triggeredSorry = false;
    let wasCounterSteal = false;
    let shovedEnemyIds: string[] | undefined;
    // Dedicated Shift+Space Steal triggers at most one post-steal I'M SORRRY!! shockwave per swing;
    // heavy-windup counter-steals bypass cooldown and incur no cooldown.
    if (isSteal && !stoleThisSwing && e.weaponId !== null) {
      const canCounter = e.attackPhase === 'windup' && e.attackHeavy;
      if (canCounter || state.stealCooldownSec <= 0) {
        stoleThisSwing = true;
        wasCounterSteal = canCounter;
        stolenWeapon = e.weaponId;
        e.weaponId = null;
        equipWeapon(state, stolenWeapon);
        state.steals += 1;
        e.attackPhase = 'idle';
        e.attackTimer = 0;
        e.attackPhaseDuration = 0;
        e.staggerTimer = 0.95;
        stealBounty = awardBounty(state, wasCounterSteal ? 600 : 350, true);
        healAmount += wasCounterSteal ? 30 : 22;
        nitroGain += wasCounterSteal ? 25 : 20;
        if (!wasCounterSteal) {
          state.stealCooldownSec = 3.2;
        }
        state.apologiesYelled += 1;
        state.postStealSorryTimer = 0.55;
        triggeredSorry = true;

        // Post-steal Sorry shockwave shoves other nearby flanking riders cleanly (clamped non-lethal)
        for (const other of enemies) {
          if (other === e || other.knockedOut) continue;
          if (Math.abs(other.s - playerS) <= 5.4 && Math.abs(other.lateralX - playerLatX) <= 5.4) {
            const pushDir = other.lateralX < playerLatX ? -1 : 1;
            other.lateralKnockVel += pushDir * 11.5;
            other.staggerTimer = Math.max(other.staggerTimer, 0.45);
            other.hitFlashTimer = 0.22;
            other.hp = Math.max(1, other.hp - 12);
            other.hasBeenHitThisSwing = true;
            if (!shovedEnemyIds) shovedEnemyIds = [];
            shovedEnemyIds.push(other.id);
          }
        }
      }
    }

    const isRegularWeaponHit = !isSurge && !isKick && !isSteal;
    const baseDmg = isSurge
      ? 18
      : isSteal
        ? stolenWeapon ? 18 : 16
        : isKick
          ? 14
          : wpn.damage * (isHeavy ? wpn.heavyMultiplier : 1.0);
    const armorMult = e.armored && !wpn.armorBreak && !isHeavy && !isSurge && !isSteal ? 0.72 : 1.0;
    const armorCrackMult = isRegularWeaponHit && wpn.quirk === 'armor_crack' && e.armored ? 1.35 : 1.0;
    const dmg = Math.round(baseDmg * bike.meleePower * armorMult * armorCrackMult);
    e.hp = Math.max(0, e.hp - dmg);
    e.hitFlashTimer = 0.24;
    e.staggerTimer = Math.max(e.staggerTimer, isHeavy ? 0.65 : isKick ? 0.75 : isSteal ? 0.55 : 0.35);

    const knockDir = dx === 0 ? (isLeft ? -1 : 1) : Math.sign(dx);
    let knockVel = knockDir * (isSurge ? 13.0 : isKick ? 15.8 : isSteal && !stolenWeapon ? 13.8 : wpn.knockback * (isHeavy ? 1.35 : 0.92));
    let quirkCallout = '';

    if (isKick) {
      e.attackPhase = 'idle';
      e.attackTimer = 0;
      e.attackPhaseDuration = 0;
      quirkCallout = 'BOOT KICK!';
    } else if (isRegularWeaponHit) {
      if (wpn.quirk === 'armor_crack') {
        if (isHeavy && e.armored) {
          e.armored = false;
          quirkCallout = 'ARMOR CRACKED!';
        }
      } else if (wpn.quirk === 'yank') {
        if (!isHeavy && Math.abs(dx) > 2.0) {
          knockVel = -knockDir * 3.8;
          quirkCallout = 'YANKED!';
        } else if (isHeavy) {
          knockVel = knockDir * 11.5;
          quirkCallout = 'WHIPPED!';
        }
      } else if (wpn.quirk === 'homerun') {
        if (isHeavy) {
          knockVel = knockDir * wpn.knockback * 1.55;
          quirkCallout = 'HOME RUN!';
        }
      } else if (wpn.quirk === 'stun_wobble') {
        e.staggerTimer = Math.max(e.staggerTimer, isHeavy ? 1.55 : 0.95);
        e.attackPhase = 'idle';
        e.attackTimer = 0;
        e.attackPhaseDuration = 0;
        quirkCallout = 'STUNNED!';
      } else if (wpn.quirk === 'combo_rush') {
        nitroGain += isHeavy ? 14 : 8;
      } else if (wpn.quirk === 'bonk_spin') {
        e.staggerTimer = Math.max(e.staggerTimer, 0.85);
        quirkCallout = 'BONK!';
      }
    }
    e.lateralKnockVel += knockVel;

    // Consume weapon durability on landed regular weapon hit only (not steals, kicks, or surges)
    let brokeWeapon = false;
    if (isRegularWeaponHit) {
      state.durability = Math.max(0, state.durability - (isHeavy ? 2 : 1));
      if (state.durability === 0) {
        equipWeapon(state, 'cone');
        brokeWeapon = true;
      }
    }

    let knockedOut = false;
    let bountyAwarded = stealBounty;
    let callout = stolenWeapon
      ? wasCounterSteal
        ? "COUNTER STEAL! I'M SORRRY!!"
        : `STOLE ${getWeaponDef(stolenWeapon).name.toUpperCase()}! I'M SORRRY!!`
      : quirkCallout
        ? quirkCallout
        : isSteal
          ? 'SHOVED!'
          : isHeavy
            ? 'CRUSHED!'
            : 'SMACK!';

    const coneBonus = isRegularWeaponHit && wpn.quirk === 'bonk_spin' ? 1.3 : 1.0;
    if (e.hp <= 0) {
      e.knockedOut = true;
      knockedOut = true;
      if (e.kind === 'boss') {
        state.bossesDefeated += 1;
        bountyAwarded += awardBounty(state, Math.round(1800 * coneBonus), !stolenWeapon);
        callout = `${e.name ?? 'BOSS'} DOWN! +$${bountyAwarded}`;
        equipWeapon(state, 'crowbar');
        healAmount += 110;
      } else if (e.kind === 'patrol') {
        state.patrolsWrecked += 1;
        state.knockouts += 1;
        const isCruiser = e.name === 'PATROL CRUISER';
        bountyAwarded += awardBounty(state, Math.round((isCruiser ? 1200 : 650) * coneBonus), !stolenWeapon);
        callout = isCruiser ? `CRUISER WRECKED! +$${bountyAwarded}` : `PATROL DOWN! +$${bountyAwarded}`;
        healAmount += isCruiser ? 60 : 48;
        if (isCruiser) nitroGain += 25;
      } else {
        state.knockouts += 1;
        bountyAwarded += awardBounty(state, Math.round(400 * coneBonus), !stolenWeapon);
        callout = `KNOCKOUT! +$${bountyAwarded}`;
        healAmount += 32;
      }
      if (coneBonus > 1.0) callout = `CONE KO! +$${bountyAwarded}`;
      if (triggeredSorry) callout = `${callout} SORRRY!!`;
      if (brokeWeapon) callout = `${callout} (BROKE!)`;
      state.hitstopSec = 0.08;
    } else {
      if (!stolenWeapon) {
        bountyAwarded = awardBounty(state, 75, true);
      }
      if (brokeWeapon) callout = 'WEAPON BROKE!';
      state.hitstopSec = isHeavy ? 0.06 : 0.04;
    }

    recomputeWantedStars(state, distanceM);
    setCallout(state, callout, triggeredSorry ? 1.75 : 1.45);
    outcomes.push({
      enemyId: e.id,
      damage: dmg,
      stolenWeapon,
      knockedOut,
      knockbackVel: knockVel,
      bountyAwarded,
      healAmount,
      nitroGain,
      triggeredSorry,
      wasCounterSteal,
      callout,
      ...(shovedEnemyIds ? { shovedEnemyIds } : {}),
    });
  }

  return outcomes;
}
