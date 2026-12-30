import * as THREE from 'three';
import { WEAPON_IDS, getWeaponDef, type WeaponId } from '../meta';
import {
  BIOME_PALETTES,
  GUARDRAIL_OFFSET_X,
  LANE_CENTERS,
  roadToWorld,
  sampleRoad,
} from '../world/HighwaySpline';
import { BikeRigView, type HogRashAssetBank } from './BikeRigView';
import type { CombatEnemy, EnemyKind } from '../game/CombatSystem';
import type { NearMissTarget } from '../game/BikePhysics';

export interface TrafficCar extends NearMissTarget {
  group: THREE.Group;
  oncoming: boolean;
  speedMps: number;
  laneIdx: number;
  active: boolean;
  isPatrol: boolean;
  hitCooldownSec: number;
  wobbleTimer: number;
  wobbleDir: number;
  enemyHitCooldownSec: number;
  redBeacon?: THREE.Mesh;
  blueBeacon?: THREE.Mesh;
}

export interface EnemyEntity {
  data: CombatEnemy;
  rig: BikeRigView;
  preferredSide: -1 | 1;
  speedMps: number;
  wheelSpinRad: number;
  leanRad: number;
  attackCooldown: number;
  hitPlayerThisSwing: boolean;
  lastHitByPlayerTimer: number;
  knockoutY: number;
  knockoutVy: number;
  knockoutSpin: number;
  nearMissAwarded: boolean;
  beaconRed?: THREE.Mesh;
  beaconBlue?: THREE.Mesh;
}

export interface TrafficCrashEvent {
  id: string;
  kind: EnemyKind;
  name?: string;
  oncoming: boolean;
  playerAssisted: boolean;
  knockedOut: boolean;
}

export function resolveEnemyTrafficAvoidanceLatX(
  enemyS: number,
  desiredLatX: number,
  cars: ReadonlyArray<{ active: boolean; oncoming: boolean; s: number; lateralX: number; halfWidth: number }>,
  maxLatX: number,
): number {
  let nearestDs = Infinity;
  let threat: { lateralX: number; halfWidth: number } | null = null;
  for (const car of cars) {
    if (!car.active) continue;
    const ds = car.s - enemyS;
    const maxLook = car.oncoming ? 28 : 16;
    if (ds < -2 || ds > maxLook) continue;
    if (Math.abs(car.lateralX - desiredLatX) >= car.halfWidth + 1.15) continue;
    if (ds < nearestDs) {
      nearestDs = ds;
      threat = car;
    }
  }
  if (!threat) return Math.max(-maxLatX, Math.min(maxLatX, desiredLatX));
  const leftOpt = threat.lateralX - (threat.halfWidth + 1.35);
  const rightOpt = threat.lateralX + (threat.halfWidth + 1.35);
  const leftRoom = leftOpt >= -maxLatX;
  const rightRoom = rightOpt <= maxLatX;
  let chosen = desiredLatX;
  if (leftRoom && rightRoom) {
    chosen = Math.abs(leftOpt - desiredLatX) <= Math.abs(rightOpt - desiredLatX) ? leftOpt : rightOpt;
  } else if (leftRoom) {
    chosen = leftOpt;
  } else if (rightRoom) {
    chosen = rightOpt;
  } else {
    chosen = Math.abs(leftOpt) < Math.abs(rightOpt) ? -maxLatX : maxLatX;
  }
  return Math.max(-maxLatX, Math.min(maxLatX, chosen));
}

export function resolveEnemyTrafficHit(
  enemy: {
    hp: number;
    kind: EnemyKind;
    lateralX: number;
    lateralKnockVel: number;
    staggerTimer: number;
    knockedOut: boolean;
  },
  car: {
    active: boolean;
    oncoming: boolean;
    isPatrol: boolean;
    s: number;
    lateralX: number;
    halfWidth: number;
    enemyHitCooldownSec: number;
  },
  enemyS: number,
  lastHitByPlayerTimer: number,
): {
  collided: boolean;
  knockedOut: boolean;
  damage: number;
  oncoming: boolean;
  playerAssisted: boolean;
  launchVy: number;
  knockVel: number;
} {
  if (!car.active || car.enemyHitCooldownSec > 0 || enemy.knockedOut) {
    return {
      collided: false,
      knockedOut: false,
      damage: 0,
      oncoming: car.oncoming,
      playerAssisted: false,
      launchVy: 0,
      knockVel: 0,
    };
  }
  if (Math.abs(enemyS - car.s) >= 2.65 || Math.abs(enemy.lateralX - car.lateralX) >= car.halfWidth + 0.55) {
    return {
      collided: false,
      knockedOut: false,
      damage: 0,
      oncoming: car.oncoming,
      playerAssisted: false,
      launchVy: 0,
      knockVel: 0,
    };
  }
  const playerAssisted = lastHitByPlayerTimer > 0 || Math.abs(enemy.lateralKnockVel) > 4.0;
  const dir = enemy.lateralX >= car.lateralX ? 1 : -1;
  const damage = car.oncoming
    ? enemy.kind === 'boss' ? 95 : enemy.hp
    : enemy.kind === 'boss'
      ? 55
      : enemy.staggerTimer > 0 || Math.abs(enemy.lateralKnockVel) > 3.5
        ? enemy.hp
        : 65;
  const launchVy = car.oncoming ? 11.5 : 7.8;
  const knockVel = dir * (car.oncoming ? 14.0 : 11.0);
  const knockedOut = enemy.hp - damage <= 0;
  return {
    collided: true,
    knockedOut,
    damage,
    oncoming: car.oncoming,
    playerAssisted,
    launchVy,
    knockVel,
  };
}

export interface EnemyAttackHitEvent {
  enemyId: string;
  damage: number;
  heavy: boolean;
}

const CIV_ROOT_NAMES = ['CivSedan', 'CivPickup', 'CivHatchback'] as const;

export class TrafficAndRivals {
  public readonly group = new THREE.Group();
  public readonly traffic: TrafficCar[] = [];
  public readonly enemies: EnemyEntity[] = [];
  private readonly bank: HogRashAssetBank;
  private nextEnemyUid = 1;
  private spawnedBossBiomes = new Set<number>();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly beaconGeom = new THREE.SphereGeometry(0.14, 8, 8);
  private readonly carShadowGeom = new THREE.PlaneGeometry(2.3, 4.9);
  private readonly carShadowMat = new THREE.MeshBasicMaterial({
    color: 0x000000,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  private readonly redBeaconMat = new THREE.MeshBasicMaterial({ color: 0xff2222 });
  private readonly blueBeaconMat = new THREE.MeshBasicMaterial({ color: 0x2277ff });

  constructor(bank: HogRashAssetBank) {
    this.bank = bank;
    this.carShadowGeom.rotateX(-Math.PI / 2);
    this.initTrafficPool();
  }

  private initTrafficPool(): void {
    // 5 civilian cars (2 oncoming left, 3 forward right) + 1 patrol interceptor
    for (let i = 0; i < 6; i++) {
      const isPatrol = i === 5;
      const group = new THREE.Group();
      if (isPatrol) {
        const src = this.bank.stateInterceptor.scene.clone(true);
        src.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });
        group.add(src);
      } else {
        const rootName = CIV_ROOT_NAMES[i % CIV_ROOT_NAMES.length];
        const src = this.bank.civilianCars.scene.getObjectByName(rootName);
        if (src) {
          const clone = src.clone(true);
          clone.position.set(0, 0, 0);
          clone.traverse((o) => {
            if (o instanceof THREE.Mesh) {
              o.castShadow = true;
              o.receiveShadow = true;
            }
          });
          group.add(clone);
        }
      }
      let redBeacon: THREE.Mesh | undefined;
      let blueBeacon: THREE.Mesh | undefined;
      if (isPatrol) {
        redBeacon = new THREE.Mesh(this.beaconGeom, this.redBeaconMat);
        blueBeacon = new THREE.Mesh(this.beaconGeom, this.blueBeaconMat);
        redBeacon.position.set(-0.42, 1.62, 0.05);
        blueBeacon.position.set(0.42, 1.62, 0.05);
        group.add(redBeacon, blueBeacon);
      }
      const sh = new THREE.Mesh(this.carShadowGeom, this.carShadowMat);
      sh.position.set(0, 0.03, 0);
      group.add(sh);
      this.group.add(group);
      const oncoming = !isPatrol && i < 2;
      this.traffic.push({
        id: `car-${i}`,
        group,
        oncoming,
        speedMps: oncoming ? 30 : 28,
        laneIdx: oncoming ? i % 2 : 2 + (i % 2),
        s: 120 + i * 70,
        lateralX: LANE_CENTERS[oncoming ? i % 2 : 2 + (i % 2)],
        halfWidth: 1.05,
        nearMissAwarded: false,
        active: !isPatrol,
        isPatrol,
        hitCooldownSec: 0,
        wobbleTimer: 0,
        wobbleDir: 1,
        enemyHitCooldownSec: 0,
        redBeacon,
        blueBeacon,
      });
    }
  }

  spawnEnemy(
    kind: EnemyKind,
    playerS: number,
    side: -1 | 1,
    weaponId?: WeaponId,
    bossName?: string,
  ): EnemyEntity {
    const id = `enemy-${this.nextEnemyUid++}`;
    const bikeId = kind === 'patrol' ? 'sorrry-hog' : Math.random() > 0.5 ? 'pit-viper' : 'sorrry-hog';
    const variant = kind === 'patrol' ? 'Rider_Patrol' : 'Rider_Rival';
    const chosenWeapon = weaponId ?? WEAPON_IDS[Math.floor(Math.random() * WEAPON_IDS.length)];
    const maxHp = kind === 'boss' ? 230 : kind === 'patrol' ? 115 : 85;
    const scale = kind === 'boss' ? 1.14 : 1.0;

    const rig = new BikeRigView(this.bank, bikeId, variant, chosenWeapon, scale, true);
    let beaconRed: THREE.Mesh | undefined;
    let beaconBlue: THREE.Mesh | undefined;
    if (kind === 'patrol') {
      beaconRed = new THREE.Mesh(this.beaconGeom, this.redBeaconMat);
      beaconBlue = new THREE.Mesh(this.beaconGeom, this.blueBeaconMat);
      beaconRed.position.set(-0.34, 1.55, 0.95);
      beaconBlue.position.set(0.34, 1.55, 0.95);
      rig.root.add(beaconRed, beaconBlue);
    }
    this.group.add(rig.root);

    const data: CombatEnemy = {
      id,
      kind,
      name: bossName,
      s: playerS + (kind === 'boss' ? 38 : -16 - Math.random() * 14),
      lateralX: side * (kind === 'boss' ? 2.2 : 3.1),
      hp: maxHp,
      maxHp,
      weaponId: chosenWeapon,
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
      armored: kind === 'patrol' || kind === 'boss',
    };

    const ent: EnemyEntity = {
      data,
      rig,
      preferredSide: side,
      speedMps: 44,
      wheelSpinRad: 0,
      leanRad: 0,
      attackCooldown: kind === 'boss' ? 1.75 : 2.35 + Math.random() * 1.4,
      hitPlayerThisSwing: false,
      lastHitByPlayerTimer: 0,
      knockoutY: 0,
      knockoutVy: 0,
      knockoutSpin: 0,
      nearMissAwarded: false,
      beaconRed,
      beaconBlue,
    };
    this.enemies.push(ent);
    return ent;
  }

  getActiveBoss(): EnemyEntity | null {
    return this.enemies.find((e) => e.data.kind === 'boss' && !e.data.knockedOut) ?? null;
  }

  getFocusTarget(playerS: number, playerLatX: number): EnemyEntity | null {
    let best: EnemyEntity | null = null;
    let bestScore = Infinity;
    for (const e of this.enemies) {
      if (e.data.knockedOut || e.data.kind === 'boss') continue;
      const ds = Math.abs(e.data.s - playerS);
      const damaged = e.data.hp < e.data.maxHp;
      if (ds > (damaged ? 18 : 10)) continue;
      const dx = Math.abs(e.data.lateralX - playerLatX);
      const score = Math.hypot(dx, ds) - (damaged ? 2.5 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }

  getEnemyWorldPos(enemyId: string, out: THREE.Vector3): boolean {
    const ent = this.enemies.find((e) => e.data.id === enemyId);
    if (!ent) return false;
    ent.rig.root.getWorldPosition(out);
    return true;
  }

  markEnemyHitByPlayer(enemyId: string, duration = 2.6): void {
    const ent = this.enemies.find((e) => e.data.id === enemyId);
    if (ent) ent.lastHitByPlayerTimer = Math.max(ent.lastHitByPlayerTimer, duration);
  }

  spawnTrafficCrashSetup(playerS: number, playerLatX: number): void {
    // Move all other traffic out of the crash lane first
    for (const car of this.traffic) {
      if (!car.isPatrol) {
        car.s = playerS + 260;
        car.enemyHitCooldownSec = 0;
        car.wobbleTimer = 0;
        car.hitCooldownSec = 0;
      }
    }
    const oncomingCar = this.traffic.find((c) => c.oncoming && !c.isPatrol);
    if (oncomingCar) {
      oncomingCar.active = true;
      oncomingCar.group.visible = true;
      oncomingCar.s = playerS + 28;
      oncomingCar.lateralX = playerLatX - 3.65;
      oncomingCar.laneIdx = 1;
      oncomingCar.nearMissAwarded = false;
      oncomingCar.hitCooldownSec = 0;
      oncomingCar.enemyHitCooldownSec = 0;
      oncomingCar.wobbleTimer = 0;
    }
    const rival = this.spawnEnemy('rival', playerS, -1, 'chain');
    rival.data.s = playerS;
    rival.data.lateralX = playerLatX - 1.85;
    rival.data.staggerTimer = 0.6;
    rival.speedMps = 44;
  }

  launchEnemyKnockout(enemyId: string): void {
    const ent = this.enemies.find((e) => e.data.id === enemyId);
    if (!ent) return;
    ent.knockoutVy = Math.max(ent.knockoutVy, 6.8);
    if (Math.abs(ent.data.lateralKnockVel) < 9.5) {
      ent.data.lateralKnockVel = (ent.data.lateralKnockVel < 0 ? -1 : 1) * 9.5;
    }
  }

  getFlankIndicators(playerS: number, playerLatX: number, playerReachM = 2.5, playerAirborneY = 0): {
    left: { active: boolean; inRange: boolean; stealable: boolean; armedInRange: boolean };
    right: { active: boolean; inRange: boolean; stealable: boolean; armedInRange: boolean };
  } {
    const left = { active: false, inRange: false, stealable: false, armedInRange: false };
    const right = { active: false, inRange: false, stealable: false, armedInRange: false };
    const grounded = playerAirborneY < 1.25;
    for (const e of this.enemies) {
      if (e.data.knockedOut) continue;
      const ds = Math.abs(e.data.s - playerS);
      if (ds > 8.5) continue;
      const dx = e.data.lateralX - playerLatX;
      const canHit = grounded && ds <= 3.6 && Math.abs(dx) <= playerReachM + 1.05;
      const canSteal = grounded && ds <= 4.0 && Math.abs(dx) <= Math.max(2.85, playerReachM + 0.35) + 1.05;
      const slot = dx < 0 ? left : right;
      slot.active = true;
      if (canHit) slot.inRange = true;
      if (canSteal && e.data.weaponId !== null) slot.armedInRange = true;
      if (canSteal && e.data.attackPhase === 'windup' && e.data.attackHeavy && e.data.weaponId !== null) {
        slot.stealable = true;
      }
    }
    return { left, right };
  }

  update(
    dtRaw: number,
    timeSec: number,
    playerS: number,
    playerLatX: number,
    playerSpeedMps: number,
    wantedStars: number,
    isPlaying: boolean,
    playerAirborneY = 0,
    runTimeSec = 20,
    playerReachM = 2.5,
  ): {
    enemyHits: EnemyAttackHitEvent[];
    trafficHits: Array<{ id: string; damage: number; lateralX: number; isPatrol: boolean }>;
    guardrailKos: Array<{ id: string; kind: EnemyKind; name?: string }>;
    trafficCrashes: TrafficCrashEvent[];
  } {
    const dt = Number.isFinite(dtRaw) ? Math.max(0, Math.min(0.05, dtRaw)) : 0;
    const enemyHits: EnemyAttackHitEvent[] = [];
    const trafficHits: Array<{ id: string; damage: number; lateralX: number; isPatrol: boolean }> = [];
    const guardrailKos: Array<{ id: string; kind: EnemyKind; name?: string }> = [];
    const trafficCrashes: TrafficCrashEvent[] = [];

    // Update pooled civilian traffic & patrol interceptor
    for (const car of this.traffic) {
      if (car.hitCooldownSec > 0) car.hitCooldownSec = Math.max(0, car.hitCooldownSec - dt);
      if (car.enemyHitCooldownSec > 0) car.enemyHitCooldownSec = Math.max(0, car.enemyHitCooldownSec - dt);
      if (car.wobbleTimer > 0) car.wobbleTimer = Math.max(0, car.wobbleTimer - dt);
      if (car.isPatrol) {
        const shouldBeActive = isPlaying && wantedStars >= 2;
        if (shouldBeActive && !car.active) {
          // Spawn smoothly behind player when patrol activates (prevents teleport warp)
          car.s = playerS - 28;
          car.lateralX = playerLatX > 0 ? -3.0 : 3.0;
          car.nearMissAwarded = false;
        }
        car.active = shouldBeActive;
      }
      car.group.visible = car.active;
      if (!car.active) continue;

      if (car.isPatrol) {
        // Patrol interceptor closes and paces player's flank at capped chase speed
        const targetS = playerS + (Math.sin(timeSec * 0.4) > 0 ? 4.5 : -6.0);
        const desiredSpeed = Math.max(12, Math.min(playerSpeedMps + 22, playerSpeedMps + (targetS - car.s) * 2.2));
        car.s += desiredSpeed * dt;
        const targetX = playerLatX + (playerLatX > 0 ? -2.9 : 2.9);
        car.lateralX += (targetX - car.lateralX) * Math.min(1, dt * 1.4);
        if (car.redBeacon && car.blueBeacon) {
          const flash = Math.sin(timeSec * 16) > 0;
          car.redBeacon.visible = flash;
          car.blueBeacon.visible = !flash;
        }
      } else {
        car.s += (car.oncoming ? -car.speedMps : car.speedMps) * dt;
        if (car.s < playerS - 38 || car.s > playerS + 380) {
          car.s = playerS + 185 + Math.random() * 140;
          car.laneIdx = car.oncoming ? Math.floor(Math.random() * 2) : 2 + Math.floor(Math.random() * 2);
          car.lateralX = LANE_CENTERS[car.laneIdx];
          car.nearMissAwarded = false;
        }
      }

      const pose = roadToWorld(car.s, car.lateralX, 0);
      car.group.position.set(pose.x, pose.y, pose.z);
      const wobbleYaw =
        car.wobbleTimer > 0
          ? Math.sin(car.wobbleTimer * 28) * 0.16 * car.wobbleDir * (car.wobbleTimer / 0.55)
          : 0;
      this.euler.set(pose.slopeRad, pose.headingRad + (car.oncoming ? Math.PI : 0) + wobbleYaw, pose.bankRad);
      car.group.rotation.copy(this.euler);

      if (isPlaying && playerAirborneY < 1.35 && car.hitCooldownSec <= 0) {
        const ds = Math.abs(playerS - car.s);
        const dx = Math.abs(playerLatX - car.lateralX);
        if (ds < 2.65 && dx < car.halfWidth + 0.42) {
          car.hitCooldownSec = 1.2;
          trafficHits.push({
            id: car.id,
            damage: car.isPatrol ? 20 : car.oncoming ? 24 : 16,
            lateralX: car.lateralX,
            isPatrol: car.isPatrol,
          });
        }
      }
    }

    if (!isPlaying) return { enemyHits, trafficHits, guardrailKos, trafficCrashes };

    // Spawn Biome-Milestone Road Boss as player crosses into each new biome transition
    const sample = sampleRoad(playerS);
    if (sample.biomeIndex >= 1 && !this.spawnedBossBiomes.has(sample.biomeIndex)) {
      this.spawnedBossBiomes.add(sample.biomeIndex);
      const bossName = BIOME_PALETTES[sample.biome].bossName;
      this.spawnEnemy('boss', playerS, Math.random() > 0.5 ? 1 : -1, 'crowbar', bossName);
    }

    // Opening grace period keeps 1 challenger for the first 10s, then caps at 3 for crisp duels and <350 draw calls
    const activeCount = this.enemies.filter((e) => !e.data.knockedOut).length;
    const desiredCount = runTimeSec < 10 ? 1 : Math.min(3, wantedStars <= 2 ? 2 : 3);
    if (activeCount < desiredCount) {
      const side: -1 | 1 = this.enemies.filter((e) => !e.data.knockedOut && e.preferredSide === -1).length <=
        this.enemies.filter((e) => !e.data.knockedOut && e.preferredSide === 1).length
        ? -1
        : 1;
      const isPatrol = wantedStars >= 2 && Math.random() < 0.35 + wantedStars * 0.08;
      this.spawnEnemy(isPatrol ? 'patrol' : 'rival', playerS, side);
    }

    // Update active and ragdolling enemies
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const ent = this.enemies[i];
      const d = ent.data;
      d.hitFlashTimer = Math.max(0, d.hitFlashTimer - dt);
      d.staggerTimer = Math.max(0, d.staggerTimer - dt);
      ent.lastHitByPlayerTimer = Math.max(0, ent.lastHitByPlayerTimer - dt);

      if (d.knockedOut) {
        ent.rig.clearCombatOverlays();
        ent.knockoutVy -= 19.0 * dt;
        ent.knockoutY = Math.max(0, ent.knockoutY + ent.knockoutVy * dt);
        ent.knockoutSpin += 8.5 * dt;
        d.lateralX += d.lateralKnockVel * dt;
        d.s += Math.max(6, ent.speedMps * 0.45) * dt;
        ent.speedMps = Math.max(0, ent.speedMps - 22 * dt);

        const pose = roadToWorld(d.s, d.lateralX, ent.knockoutY);
        ent.rig.root.position.set(pose.x, pose.y, pose.z);
        this.euler.set(ent.knockoutSpin * 0.35, pose.headingRad + ent.knockoutSpin, Math.PI * 0.42 * Math.sign(d.lateralKnockVel || 1));
        ent.rig.root.rotation.copy(this.euler);

        if (d.s < playerS - 28 || d.s > playerS + 140) {
          this.group.remove(ent.rig.root);
          ent.rig.dispose();
          this.enemies.splice(i, 1);
        }
        continue;
      }

      // Flanking AI chases player's longitudinal position smoothly
      const targetS = playerS + (d.kind === 'boss' ? 0.4 : Math.sin(timeSec * 0.9 + i) * 1.1);
      const sError = targetS - d.s;
      const desiredSpeed = Math.max(20, Math.min(72, playerSpeedMps + sError * 3.2));
      ent.speedMps += (desiredSpeed - ent.speedMps) * Math.min(1, dt * 4.5);
      d.s += ent.speedMps * dt;

      // Lateral flank steering + knockback decay + smart traffic avoidance when un-staggered
      const flankGap = d.kind === 'boss' ? 2.05 : 1.95;
      const maxLat = GUARDRAIL_OFFSET_X - 1.1;
      let desiredLatX = Math.max(-maxLat, Math.min(maxLat, playerLatX + ent.preferredSide * flankGap));
      if (Math.abs(d.lateralKnockVel) <= 1.2 && d.staggerTimer <= 0) {
        desiredLatX = resolveEnemyTrafficAvoidanceLatX(d.s, desiredLatX, this.traffic, maxLat);
      }
      if (Math.abs(d.lateralKnockVel) > 0.25) {
        d.lateralX += d.lateralKnockVel * dt;
        d.lateralKnockVel *= Math.exp(-5.0 * dt);
        // Guardrail slam deals bonus damage when knocked hard into rail!
        if (Math.abs(d.lateralX) > GUARDRAIL_OFFSET_X - 1.0) {
          d.lateralX = Math.sign(d.lateralX) * (GUARDRAIL_OFFSET_X - 1.0);
          if (Math.abs(d.lateralKnockVel) > 5.2) {
            d.hp = Math.max(0, d.hp - 26);
            d.hitFlashTimer = 0.25;
            if (d.hp <= 0) {
              d.knockedOut = true;
              ent.knockoutVy = 5.5;
              guardrailKos.push({ id: d.id, kind: d.kind, name: d.name });
            }
          }
          d.lateralKnockVel *= -0.4;
        }
      } else {
        const move = (desiredLatX - d.lateralX) * Math.min(1, dt * 2.4);
        d.lateralX += move;
        ent.leanRad += (Math.max(-0.38, Math.min(0.38, -move * 6.0)) - ent.leanRad) * Math.min(1, dt * 8);
      }

      // Sync weapon presence (stolen weapons clear to null; BikeRigView owns active swing hand)
      if (d.weaponId === null) ent.rig.setWeapon(null);

      // Attack AI with generous telegraphed heavy windup so player can steal weapons!
      let telegraph01 = 0;
      if (d.staggerTimer <= 0 && Math.abs(d.s - playerS) < 3.4 && Math.abs(d.lateralX - playerLatX) < 3.4) {
        if (d.attackPhase === 'idle') {
          ent.attackCooldown -= dt;
          if (ent.attackCooldown <= 0) {
            d.attackPhase = 'windup';
            d.attackHeavy = d.weaponId !== null && (d.kind === 'boss' || Math.random() < 0.62);
            const windDur = d.attackHeavy ? 0.72 : 0.36;
            d.attackTimer = windDur;
            d.attackPhaseDuration = windDur;
            d.attackTotalDuration = windDur + 0.24 + 0.50;
            d.swingSeq += 1;
            ent.hitPlayerThisSwing = false;
          }
        } else {
          d.attackTimer -= dt;
          if (d.attackPhase === 'windup') {
            telegraph01 = d.attackHeavy ? 1 - Math.max(0, d.attackTimer / Math.max(0.01, d.attackPhaseDuration)) : 0;
            if (d.attackTimer <= 0) {
              d.attackPhase = 'active';
              d.attackTimer = 0.24;
              d.attackPhaseDuration = 0.24;
            }
          } else if (d.attackPhase === 'active') {
            if (
              !ent.hitPlayerThisSwing &&
              playerAirborneY < 1.15 &&
              Math.abs(d.s - playerS) < 2.65 &&
              Math.abs(d.lateralX - playerLatX) < 2.6
            ) {
              ent.hitPlayerThisSwing = true;
              const wpnDmg = d.weaponId ? getWeaponDef(d.weaponId).damage : 10;
              enemyHits.push({
                enemyId: d.id,
                damage: Math.round(wpnDmg * (d.attackHeavy ? 0.56 : 0.36) * (d.kind === 'boss' ? 1.05 : 0.78)),
                heavy: d.attackHeavy,
              });
            }
            if (d.attackTimer <= 0) {
              d.attackPhase = 'recovery';
              d.attackTimer = 0.50;
              d.attackPhaseDuration = 0.50;
            }
          } else {
            if (d.attackTimer <= 0) {
              d.attackPhase = 'idle';
              d.attackPhaseDuration = 0;
              ent.attackCooldown = d.kind === 'boss' ? 1.75 : 2.35 + Math.random() * 1.4;
            }
          }
        }
      } else if (d.attackPhase !== 'idle') {
        // Cancel stalled windup/attack cleanly if player escapes flank range or staggers rival
        d.attackPhase = 'idle';
        d.attackTimer = 0;
        d.attackPhaseDuration = 0;
      }

      if (ent.beaconRed && ent.beaconBlue) {
        const flash = Math.sin(timeSec * 16 + i) > 0;
        ent.beaconRed.visible = flash;
        ent.beaconBlue.visible = !flash;
      }

      ent.wheelSpinRad += (ent.speedMps / 0.43) * dt;
      const pose = roadToWorld(d.s, d.lateralX, 0);
      ent.rig.root.position.set(pose.x, pose.y, pose.z);
      this.euler.set(pose.slopeRad, pose.headingRad, pose.bankRad + ent.leanRad);
      ent.rig.root.rotation.copy(this.euler);

      // Rival-vs-traffic collisions (knocking riders into oncoming cars triggers TRAFFIC KO!)
      if (!d.knockedOut) {
        for (const car of this.traffic) {
          const hit = resolveEnemyTrafficHit(d, car, d.s, ent.lastHitByPlayerTimer);
          if (!hit.collided) continue;
          car.enemyHitCooldownSec = 0.75;
          car.wobbleTimer = 0.55;
          car.wobbleDir = d.lateralX >= car.lateralX ? -1 : 1;
          d.hp = Math.max(0, d.hp - hit.damage);
          d.hitFlashTimer = 0.28;
          d.staggerTimer = Math.max(d.staggerTimer, 0.75);
          d.lateralKnockVel = hit.knockVel;
          if (hit.knockedOut) {
            d.knockedOut = true;
            ent.knockoutVy = hit.launchVy;
          }
          trafficCrashes.push({
            id: d.id,
            kind: d.kind,
            name: d.name,
            oncoming: hit.oncoming,
            playerAssisted: hit.playerAssisted,
            knockedOut: hit.knockedOut,
          });
          break;
        }
      }

      const swingSide = d.lateralX < playerLatX ? 'right' : 'left';
      const attackKind =
        d.attackPhase === 'idle'
          ? null
          : d.attackHeavy
            ? swingSide === 'left'
              ? 'heavy_left'
              : 'heavy_right'
            : swingSide === 'left'
              ? 'light_left'
              : 'light_right';

      const phaseProg = d.attackPhase === 'idle'
        ? 0
        : Math.max(0, Math.min(1, 1 - d.attackTimer / Math.max(0.001, d.attackPhaseDuration)));
      const inRangeLock01 =
        playerAirborneY < 1.25 && Math.abs(d.s - playerS) <= 3.6 && Math.abs(d.lateralX - playerLatX) <= playerReachM + 1.05
          ? 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(timeSec * 10))
          : 0;

      ent.rig.update(
        dt,
        ent.wheelSpinRad,
        0,
        ent.leanRad,
        attackKind,
        d.attackPhase,
        d.hitFlashTimer,
        telegraph01,
        0,
        0,
        phaseProg,
        d.attackTotalDuration,
        d.swingSeq,
        inRangeLock01,
      );
    }

    return { enemyHits, trafficHits, guardrailKos, trafficCrashes };
  }

  reset(playerS = 12): void {
    for (const ent of this.enemies) {
      this.group.remove(ent.rig.root);
      ent.rig.dispose();
    }
    this.enemies.length = 0;
    this.spawnedBossBiomes.clear();
    this.traffic.forEach((car, i) => {
      car.nearMissAwarded = false;
      car.hitCooldownSec = 0;
      car.enemyHitCooldownSec = 0;
      car.wobbleTimer = 0;
      car.active = !car.isPatrol;
      car.s = playerS + 100 + i * 72;
      car.laneIdx = car.oncoming ? i % 2 : 2 + (i % 2);
      car.lateralX = LANE_CENTERS[car.laneIdx];
    });
  }

  dispose(): void {
    for (const ent of this.enemies) {
      this.group.remove(ent.rig.root);
      ent.rig.dispose();
    }
    this.enemies.length = 0;
    this.beaconGeom.dispose();
    this.carShadowGeom.dispose();
    this.carShadowMat.dispose();
    this.redBeaconMat.dispose();
    this.blueBeaconMat.dispose();
  }
}
