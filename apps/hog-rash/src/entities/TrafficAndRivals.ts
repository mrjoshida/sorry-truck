import * as THREE from 'three';
import { WEAPON_IDS, getWeaponDef, type WeaponId } from '../meta';
import {
  BIOME_PALETTES,
  GUARDRAIL_OFFSET_X,
  LANE_CENTERS,
  roadToWorld,
  sampleRoad,
  type ChunkHazard,
} from '../world/HighwaySpline';
import { BikeRigView, type HogRashAssetBank } from './BikeRigView';
import type { CombatEnemy, EnemyKind } from '../game/CombatSystem';
import type { NearMissTarget } from '../game/BikePhysics';

interface EmissiveRestore {
  mat: THREE.MeshStandardMaterial;
  hex: number;
  intensity: number;
}

export interface TrafficCar extends NearMissTarget {
  group: THREE.Group;
  shadowMesh: THREE.Mesh;
  oncoming: boolean;
  speedMps: number;
  laneIdx: number;
  active: boolean;
  isPatrol: boolean;
  hitCooldownSec: number;
  wobbleTimer: number;
  wobbleDir: number;
  enemyHitCooldownSec: number;
  airborneY: number;
  verticalVel: number;
  lastHazardId: string;
  targetLateralX: number;
  wrecked: boolean;
  wreckRespawnTimer: number;
  wreckSpin: number;
  lastHitByPlayerTimer: number;
  combatData?: CombatEnemy;
  hitEmissiveRestore?: EmissiveRestore[];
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
  airborneY: number;
  verticalVel: number;
  oilWobbleTimer: number;
  lastHazardId: string;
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

export interface HazardCrashEvent {
  id: string;
  kind: EnemyKind;
  name?: string;
  hazard: 'barrier' | 'guardrail' | 'traffic';
  playerAssisted: boolean;
  knockedOut: boolean;
  isCruiser: boolean;
}

export interface EnemyAttackHitEvent {
  enemyId: string;
  damage: number;
  heavy: boolean;
}

export function pickSpacedTrafficSpawnS(
  playerS: number,
  otherActiveCarS: readonly number[],
  rand01: number,
  minGapM = 75,
): number {
  const safeRand = Number.isFinite(rand01) ? Math.max(0, Math.min(1, rand01)) : 0.5;
  let candidate = playerS + 220 + safeRand * 200;
  for (let attempt = 0; attempt < 8; attempt++) {
    const tooClose = otherActiveCarS.some((s) => Math.abs(candidate - s) < minGapM);
    if (!tooClose) break;
    candidate += minGapM;
  }
  return candidate;
}

export function resolveHazardAvoidanceLatX(
  s: number,
  desiredLatX: number,
  halfWidth: number,
  oncoming: boolean,
  hazards: readonly ChunkHazard[],
  maxLatX: number,
): number {
  let nearestDs = Infinity;
  let threat: ChunkHazard | null = null;
  for (const h of hazards) {
    if (h.kind === 'oil_slick') continue;
    if (h.kind === 'ramp' && !oncoming) continue;
    const ds = oncoming ? s - h.s : h.s - s;
    const maxLook = oncoming ? 34 : 26;
    if (ds < -2 || ds > maxLook) continue;
    if (Math.abs(h.lateralX - desiredLatX) >= h.halfWidth + halfWidth + 0.45) continue;
    if (ds < nearestDs) {
      nearestDs = ds;
      threat = h;
    }
  }
  if (!threat) return Math.max(-maxLatX, Math.min(maxLatX, desiredLatX));
  const leftOpt = threat.lateralX - (threat.halfWidth + halfWidth + 0.95);
  const rightOpt = threat.lateralX + (threat.halfWidth + halfWidth + 0.95);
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

export function resolveVehicleHazardHit(
  vehicle: {
    s: number;
    lateralX: number;
    halfWidth: number;
    airborneY: number;
    speedMps: number;
    oncoming: boolean;
    kind: 'civ' | 'cruiser' | 'bike';
    lastHazardId: string;
  },
  hazards: readonly ChunkHazard[],
): {
  kind: 'none' | 'ramp' | 'barrier' | 'oil_slick';
  hazardId: string;
  launchVy: number;
  damage: number;
} {
  const longPad = vehicle.kind === 'bike' ? 0.9 : 1.5;
  for (const h of hazards) {
    if (h.kind === 'boost_arch' || h.id === vehicle.lastHazardId) continue;
    if (Math.abs(vehicle.s - h.s) > h.halfLength + longPad) continue;
    if (Math.abs(vehicle.lateralX - h.lateralX) > h.halfWidth + vehicle.halfWidth * 0.85) continue;

    if (h.kind === 'ramp' && !vehicle.oncoming && vehicle.airborneY < 0.35) {
      return {
        kind: 'ramp',
        hazardId: h.id,
        launchVy: Math.max(vehicle.kind === 'bike' ? 9.5 : 9.2, vehicle.speedMps * 0.22),
        damage: 0,
      };
    }
    if (h.kind === 'barrier' && vehicle.airborneY < 1.1) {
      return {
        kind: 'barrier',
        hazardId: h.id,
        launchVy: vehicle.kind === 'bike' ? 10.5 : 8.5,
        damage: vehicle.kind === 'civ' ? 0 : 75,
      };
    }
    if (h.kind === 'oil_slick' && vehicle.airborneY < 0.35) {
      return {
        kind: 'oil_slick',
        hazardId: h.id,
        launchVy: 0,
        damage: 0,
      };
    }
  }
  return { kind: 'none', hazardId: '', launchVy: 0, damage: 0 };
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
    wrecked?: boolean;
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
  if (!car.active || car.wrecked || car.enemyHitCooldownSec > 0 || enemy.knockedOut) {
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

function createPatrolCruiserCombatData(s: number, lateralX: number): CombatEnemy {
  return {
    id: 'patrol-cruiser',
    kind: 'patrol',
    name: 'PATROL CRUISER',
    s,
    lateralX,
    hp: 130,
    maxHp: 130,
    weaponId: null,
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
    armored: true,
  };
}

function restoreEmissiveList(list?: EmissiveRestore[]): void {
  if (!list) return;
  for (const rec of list) {
    rec.mat.emissive.setHex(rec.hex);
    rec.mat.emissiveIntensity = rec.intensity;
  }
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
    // Lighter, better-spaced traffic pool: 3 civilian cars (1 oncoming left, 2 forward right) + 1 wreckable patrol cruiser
    for (let i = 0; i < 4; i++) {
      const isPatrol = i === 3;
      const group = new THREE.Group();
      const hitEmissiveRestore: EmissiveRestore[] = [];
      if (isPatrol) {
        const src = this.bank.stateInterceptor.scene.clone(true);
        src.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.castShadow = true;
            o.receiveShadow = true;
            if (o.material instanceof THREE.MeshStandardMaterial) {
              const cloned = o.material.clone();
              o.material = cloned;
              hitEmissiveRestore.push({
                mat: cloned,
                hex: cloned.emissive.getHex(),
                intensity: cloned.emissiveIntensity,
              });
            }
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
      const oncoming = !isPatrol && i === 0;
      const laneIdx = oncoming ? 0 : i === 1 ? 2 : 3;
      const startS = 160 + i * 95;
      const startLat = LANE_CENTERS[laneIdx];
      this.traffic.push({
        id: `car-${i}`,
        group,
        shadowMesh: sh,
        oncoming,
        speedMps: oncoming ? 28 : 29,
        laneIdx,
        s: startS,
        lateralX: startLat,
        halfWidth: 1.05,
        nearMissAwarded: false,
        active: !isPatrol,
        isPatrol,
        hitCooldownSec: 0,
        wobbleTimer: 0,
        wobbleDir: 1,
        enemyHitCooldownSec: 0,
        airborneY: 0,
        verticalVel: 0,
        lastHazardId: '',
        targetLateralX: startLat,
        wrecked: false,
        wreckRespawnTimer: 0,
        wreckSpin: 0,
        lastHitByPlayerTimer: 0,
        combatData: isPatrol ? createPatrolCruiserCombatData(startS, startLat) : undefined,
        hitEmissiveRestore: isPatrol ? hitEmissiveRestore : undefined,
        redBeacon,
        blueBeacon,
      });
    }
  }

  private getPatrolCar(): TrafficCar | undefined {
    return this.traffic.find((c) => c.isPatrol);
  }

  private resetPatrolCarState(car: TrafficCar, s: number, lateralX: number): void {
    car.s = s;
    car.lateralX = lateralX;
    car.targetLateralX = lateralX;
    car.speedMps = 40;
    car.airborneY = 0;
    car.verticalVel = 0;
    car.lastHazardId = '';
    car.wobbleTimer = 0;
    car.hitCooldownSec = 0;
    car.enemyHitCooldownSec = 0;
    car.wrecked = false;
    car.wreckRespawnTimer = 0;
    car.wreckSpin = 0;
    car.lastHitByPlayerTimer = 0;
    car.nearMissAwarded = false;
    car.shadowMesh.visible = true;
    car.combatData = createPatrolCruiserCombatData(s, lateralX);
    restoreEmissiveList(car.hitEmissiveRestore);
  }

  getCombatTargets(): CombatEnemy[] {
    const list = this.enemies.map((e) => e.data);
    const patrol = this.getPatrolCar();
    if (patrol && patrol.active && !patrol.wrecked && patrol.combatData && !patrol.combatData.knockedOut) {
      list.push(patrol.combatData);
    }
    return list;
  }

  getNpcAirborneCount(): number {
    let count = 0;
    for (const e of this.enemies) {
      if (!e.data.knockedOut && e.airborneY > 0.25) count += 1;
    }
    for (const c of this.traffic) {
      if (c.active && !c.wrecked && c.airborneY > 0.25) count += 1;
    }
    return count;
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
      airborneY: 0,
      verticalVel: 0,
      oilWobbleTimer: 0,
      lastHazardId: '',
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

  getFocusTarget(playerS: number, playerLatX: number): { data: CombatEnemy } | null {
    let best: { data: CombatEnemy } | null = null;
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
    const patrol = this.getPatrolCar();
    if (patrol && patrol.active && !patrol.wrecked && patrol.combatData && !patrol.combatData.knockedOut) {
      const ds = Math.abs(patrol.s - playerS);
      const damaged = patrol.combatData.hp < patrol.combatData.maxHp;
      if (ds <= (damaged ? 18 : 12)) {
        const dx = Math.abs(patrol.lateralX - playerLatX);
        const score = Math.hypot(dx, ds) - (damaged ? 2.8 : 0);
        if (score < bestScore) {
          bestScore = score;
          best = { data: patrol.combatData };
        }
      }
    }
    return best;
  }

  getEnemyWorldPos(enemyId: string, out: THREE.Vector3): boolean {
    const ent = this.enemies.find((e) => e.data.id === enemyId);
    if (ent) {
      ent.rig.root.getWorldPosition(out);
      return true;
    }
    const patrol = this.getPatrolCar();
    if (patrol && patrol.combatData?.id === enemyId) {
      patrol.group.getWorldPosition(out);
      return true;
    }
    return false;
  }

  markEnemyHitByPlayer(enemyId: string, duration = 2.6): void {
    const ent = this.enemies.find((e) => e.data.id === enemyId);
    if (ent) {
      ent.lastHitByPlayerTimer = Math.max(ent.lastHitByPlayerTimer, duration);
      return;
    }
    const patrol = this.getPatrolCar();
    if (patrol && patrol.combatData?.id === enemyId) {
      patrol.lastHitByPlayerTimer = Math.max(patrol.lastHitByPlayerTimer, duration);
    }
  }

  spawnTrafficCrashSetup(playerS: number, playerLatX: number): void {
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
      oncomingCar.targetLateralX = oncomingCar.lateralX;
      oncomingCar.laneIdx = 0;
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

  spawnPatrolCruiserDuelSetup(playerS: number, playerLatX: number): void {
    for (const ent of this.enemies) {
      this.group.remove(ent.rig.root);
      ent.rig.dispose();
    }
    this.enemies.length = 0;
    for (const car of this.traffic) {
      if (!car.isPatrol) {
        car.s = playerS + 280;
        car.wobbleTimer = 0;
        car.hitCooldownSec = 0;
        car.enemyHitCooldownSec = 0;
      }
    }
    const patrol = this.getPatrolCar();
    if (patrol) {
      patrol.active = true;
      patrol.group.visible = true;
      patrol.wreckRespawnTimer = 0;
      this.resetPatrolCarState(patrol, playerS, playerLatX + 2.45);
    }
  }

  spawnNpcRampSetup(playerS: number, rampS: number, rampLatX: number): void {
    for (const car of this.traffic) {
      if (!car.isPatrol) {
        car.s = playerS + 320;
      }
    }
    const rival = this.spawnEnemy('rival', playerS, rampLatX >= 0 ? 1 : -1, 'bat');
    rival.data.s = rampS - 7;
    rival.data.lateralX = rampLatX;
    rival.data.staggerTimer = 0.8;
    rival.speedMps = 46;
  }

  launchEnemyKnockout(enemyId: string): void {
    const ent = this.enemies.find((e) => e.data.id === enemyId);
    if (ent) {
      ent.knockoutVy = Math.max(ent.knockoutVy, 6.8);
      if (Math.abs(ent.data.lateralKnockVel) < 9.5) {
        ent.data.lateralKnockVel = (ent.data.lateralKnockVel < 0 ? -1 : 1) * 9.5;
      }
      return;
    }
    const patrol = this.getPatrolCar();
    if (patrol && patrol.combatData?.id === enemyId) {
      patrol.wrecked = true;
      patrol.wreckRespawnTimer = 16.0;
      patrol.speedMps = Math.max(patrol.speedMps, 46);
      patrol.verticalVel = Math.max(patrol.verticalVel, 9.5);
      patrol.shadowMesh.visible = false;
      if (Math.abs(patrol.combatData.lateralKnockVel) < 8.5) {
        patrol.combatData.lateralKnockVel = (patrol.combatData.lateralKnockVel < 0 ? -1 : 1) * 8.5;
      }
      if (patrol.redBeacon) patrol.redBeacon.visible = false;
      if (patrol.blueBeacon) patrol.blueBeacon.visible = false;
      restoreEmissiveList(patrol.hitEmissiveRestore);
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
    const patrol = this.getPatrolCar();
    if (patrol && patrol.active && !patrol.wrecked && patrol.combatData && !patrol.combatData.knockedOut) {
      const ds = Math.abs(patrol.s - playerS);
      if (ds <= 8.5) {
        const dx = patrol.lateralX - playerLatX;
        const canHit = grounded && ds <= 3.6 && Math.abs(dx) <= playerReachM + 1.05;
        const slot = dx < 0 ? left : right;
        slot.active = true;
        if (canHit) slot.inRange = true;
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
    hazards: readonly ChunkHazard[] = [],
  ): {
    enemyHits: EnemyAttackHitEvent[];
    trafficHits: Array<{ id: string; damage: number; lateralX: number; isPatrol: boolean }>;
    guardrailKos: Array<{ id: string; kind: EnemyKind; name?: string }>;
    trafficCrashes: TrafficCrashEvent[];
    hazardCrashes: HazardCrashEvent[];
  } {
    const dt = Number.isFinite(dtRaw) ? Math.max(0, Math.min(0.05, dtRaw)) : 0;
    const enemyHits: EnemyAttackHitEvent[] = [];
    const trafficHits: Array<{ id: string; damage: number; lateralX: number; isPatrol: boolean }> = [];
    const guardrailKos: Array<{ id: string; kind: EnemyKind; name?: string }> = [];
    const trafficCrashes: TrafficCrashEvent[] = [];
    const hazardCrashes: HazardCrashEvent[] = [];

    // Update pooled civilian traffic & wreckable patrol cruiser
    for (const car of this.traffic) {
      if (car.hitCooldownSec > 0) car.hitCooldownSec = Math.max(0, car.hitCooldownSec - dt);
      if (car.enemyHitCooldownSec > 0) car.enemyHitCooldownSec = Math.max(0, car.enemyHitCooldownSec - dt);
      if (car.wobbleTimer > 0) car.wobbleTimer = Math.max(0, car.wobbleTimer - dt);
      if (car.lastHitByPlayerTimer > 0) car.lastHitByPlayerTimer = Math.max(0, car.lastHitByPlayerTimer - dt);

      if (car.isPatrol) {
        if (car.wrecked) {
          car.verticalVel -= 20.0 * dt;
          car.airborneY = Math.max(0, car.airborneY + car.verticalVel * dt);
          car.wreckSpin += 6.5 * dt;
          car.s += Math.max(6, car.speedMps * 0.45) * dt;
          car.speedMps = Math.max(0, car.speedMps - 22 * dt);
          if (car.combatData) {
            car.lateralX += car.combatData.lateralKnockVel * dt;
            car.combatData.lateralKnockVel *= Math.exp(-3.2 * dt);
          }
          const pose = roadToWorld(car.s, car.lateralX, car.airborneY);
          car.group.position.set(pose.x, pose.y, pose.z);
          this.euler.set(car.wreckSpin * 0.45, pose.headingRad + car.wreckSpin, Math.PI * 0.35);
          car.group.rotation.copy(this.euler);
          car.group.visible = true;
          if (car.s < playerS - 30 || car.s > playerS + 120) {
            car.wrecked = false;
            car.active = false;
            car.group.visible = false;
            car.wreckRespawnTimer = 16.0;
          }
          continue;
        }
        if (car.wreckRespawnTimer > 0) {
          car.wreckRespawnTimer = Math.max(0, car.wreckRespawnTimer - dt);
          car.active = false;
          car.group.visible = false;
          continue;
        }
        const shouldBeActive = isPlaying && wantedStars >= 2;
        if (shouldBeActive && !car.active) {
          this.resetPatrolCarState(car, playerS - 28, playerLatX > 0 ? -3.0 : 3.0);
        }
        car.active = shouldBeActive;
      }

      car.group.visible = car.active;
      if (!car.active) continue;

      if (car.isPatrol && car.combatData) {
        const cd = car.combatData;
        cd.hitFlashTimer = Math.max(0, cd.hitFlashTimer - dt);
        cd.staggerTimer = Math.max(0, cd.staggerTimer - dt);

        if (cd.knockedOut) {
          this.launchEnemyKnockout(cd.id);
          continue;
        }

        // Flank chase within melee/boot-kick reach + barrier avoidance when un-staggered
        const targetS = playerS + (Math.sin(timeSec * 0.45) > 0 ? 1.8 : -2.6);
        const desiredSpeed = Math.max(16, Math.min(playerSpeedMps + 20, playerSpeedMps + (targetS - car.s) * 2.5));
        car.speedMps += (desiredSpeed - car.speedMps) * Math.min(1, dt * 4.0);
        car.s += car.speedMps * dt;

        const maxLat = GUARDRAIL_OFFSET_X - 1.35;
        let desiredX = Math.max(-maxLat, Math.min(maxLat, playerLatX + (playerLatX > 0 ? -2.55 : 2.55)));
        if (Math.abs(cd.lateralKnockVel) <= 1.2 && cd.staggerTimer <= 0) {
          desiredX = resolveHazardAvoidanceLatX(car.s, desiredX, car.halfWidth, false, hazards, maxLat);
        }
        if (Math.abs(cd.lateralKnockVel) > 0.25) {
          car.lateralX += cd.lateralKnockVel * dt;
          cd.lateralKnockVel *= Math.exp(-4.5 * dt);
          if (Math.abs(car.lateralX) > maxLat) {
            car.lateralX = Math.sign(car.lateralX) * maxLat;
            if (Math.abs(cd.lateralKnockVel) > 5.0) {
              cd.hp = Math.max(0, cd.hp - 38);
              cd.hitFlashTimer = 0.26;
              if (cd.hp <= 0) {
                cd.knockedOut = true;
                this.launchEnemyKnockout(cd.id);
              }
              hazardCrashes.push({
                id: cd.id,
                kind: cd.kind,
                name: cd.name,
                hazard: 'guardrail',
                playerAssisted: car.lastHitByPlayerTimer > 0 || Math.abs(cd.lateralKnockVel) > 4.0,
                knockedOut: cd.knockedOut,
                isCruiser: true,
              });
            }
            cd.lateralKnockVel *= -0.35;
          }
        } else {
          const sway = car.wobbleTimer > 0 ? Math.sin(timeSec * 22) * 3.8 * (car.wobbleTimer / 0.85) : 0;
          car.lateralX += (desiredX - car.lateralX) * Math.min(1, dt * 1.9) + sway * dt;
          car.lateralX = Math.max(-maxLat, Math.min(maxLat, car.lateralX));
        }

        // Patrol cruiser ramp/barrier/oil physics
        if (!car.wrecked && hazards.length > 0) {
          const hz = resolveVehicleHazardHit(
            {
              s: car.s,
              lateralX: car.lateralX,
              halfWidth: car.halfWidth,
              airborneY: car.airborneY,
              speedMps: car.speedMps,
              oncoming: false,
              kind: 'cruiser',
              lastHazardId: car.lastHazardId,
            },
            hazards,
          );
          if (hz.kind === 'ramp') {
            car.lastHazardId = hz.hazardId;
            car.verticalVel = hz.launchVy;
            car.airborneY = 0.06;
          } else if (hz.kind === 'barrier') {
            car.lastHazardId = hz.hazardId;
            cd.hp = Math.max(0, cd.hp - hz.damage);
            cd.hitFlashTimer = 0.28;
            cd.staggerTimer = 0.7;
            car.wobbleTimer = 0.65;
            car.wobbleDir = car.lateralX >= 0 ? -1 : 1;
            const knock = cd.hp <= 0;
            if (knock) {
              cd.knockedOut = true;
              this.launchEnemyKnockout(cd.id);
              car.verticalVel = hz.launchVy;
            }
            hazardCrashes.push({
              id: cd.id,
              kind: cd.kind,
              name: cd.name,
              hazard: 'barrier',
              playerAssisted: car.lastHitByPlayerTimer > 0 || Math.abs(cd.lateralKnockVel) > 3.5,
              knockedOut: knock,
              isCruiser: true,
            });
          } else if (hz.kind === 'oil_slick') {
            car.lastHazardId = hz.hazardId;
            car.wobbleTimer = 0.85;
            car.wobbleDir = Math.random() > 0.5 ? 1 : -1;
          }
        }

        // Patrol cruiser vs civilian traffic when shoved by the player
        if (!car.wrecked && (Math.abs(cd.lateralKnockVel) > 3.5 || car.lastHitByPlayerTimer > 0)) {
          for (const other of this.traffic) {
            if (other === car || !other.active || other.isPatrol || other.enemyHitCooldownSec > 0) continue;
            if (car.airborneY >= 1.35 || other.airborneY >= 1.35) continue;
            if (Math.abs(car.s - other.s) < 3.6 && Math.abs(car.lateralX - other.lateralX) < car.halfWidth + other.halfWidth + 0.2) {
              other.enemyHitCooldownSec = 0.8;
              other.wobbleTimer = 0.65;
              other.wobbleDir = car.lateralX >= other.lateralX ? -1 : 1;
              cd.hp = Math.max(0, cd.hp - (other.oncoming ? cd.hp : 75));
              cd.hitFlashTimer = 0.28;
              const knock = cd.hp <= 0;
              if (knock) {
                cd.knockedOut = true;
                this.launchEnemyKnockout(cd.id);
                car.verticalVel = other.oncoming ? 11.0 : 8.5;
              } else {
                cd.lateralKnockVel = (car.lateralX >= other.lateralX ? 1 : -1) * 9.0;
              }
              hazardCrashes.push({
                id: cd.id,
                kind: cd.kind,
                name: cd.name,
                hazard: 'traffic',
                playerAssisted: true,
                knockedOut: knock,
                isCruiser: true,
              });
              break;
            }
          }
        }

        cd.s = car.s;
        cd.lateralX = car.lateralX;

        if (car.redBeacon && car.blueBeacon) {
          const flash = Math.sin(timeSec * 16) > 0;
          car.redBeacon.visible = flash;
          car.blueBeacon.visible = !flash;
        }
        if (car.hitEmissiveRestore) {
          const flashing = cd.hitFlashTimer > 0.02;
          const pulse = flashing ? Math.min(1, cd.hitFlashTimer / 0.28) : 0;
          for (const rec of car.hitEmissiveRestore) {
            if (flashing) {
              rec.mat.emissive.setHex(0xffd080);
              rec.mat.emissiveIntensity = rec.intensity + pulse * 0.28;
            } else {
              rec.mat.emissive.setHex(rec.hex);
              rec.mat.emissiveIntensity = rec.intensity;
            }
          }
        }
      } else {
        // Civilian traffic: well-spaced recycle + barrier/ramp/oil interaction
        car.s += (car.oncoming ? -car.speedMps : car.speedMps) * dt;
        if (car.s < playerS - 38 || car.s > playerS + 1050) {
          const others = this.traffic.filter((o) => o !== car && o.active && !o.isPatrol).map((o) => o.s);
          car.s = pickSpacedTrafficSpawnS(playerS, others, Math.random(), 75);
          car.laneIdx = car.oncoming ? Math.floor(Math.random() * 2) : 2 + Math.floor(Math.random() * 2);
          car.lateralX = LANE_CENTERS[car.laneIdx];
          car.targetLateralX = car.lateralX;
          car.nearMissAwarded = false;
          car.lastHazardId = '';
          car.airborneY = 0;
          car.verticalVel = 0;
        }
        const maxLat = GUARDRAIL_OFFSET_X - 1.3;
        car.targetLateralX = resolveHazardAvoidanceLatX(
          car.s,
          LANE_CENTERS[car.laneIdx],
          car.halfWidth,
          car.oncoming,
          hazards,
          maxLat,
        );
        car.lateralX += (car.targetLateralX - car.lateralX) * Math.min(1, dt * 3.0);

        if (hazards.length > 0) {
          const hz = resolveVehicleHazardHit(
            {
              s: car.s,
              lateralX: car.lateralX,
              halfWidth: car.halfWidth,
              airborneY: car.airborneY,
              speedMps: car.speedMps,
              oncoming: car.oncoming,
              kind: 'civ',
              lastHazardId: car.lastHazardId,
            },
            hazards,
          );
          if (hz.kind === 'ramp') {
            car.lastHazardId = hz.hazardId;
            car.verticalVel = hz.launchVy;
            car.airborneY = 0.06;
          } else if (hz.kind === 'barrier' || hz.kind === 'oil_slick') {
            car.lastHazardId = hz.hazardId;
            car.wobbleTimer = hz.kind === 'barrier' ? 0.6 : 0.75;
            car.wobbleDir = Math.random() > 0.5 ? 1 : -1;
          }
        }
      }

      // Gravity for airborne stunt-ramp cars
      if (car.airborneY > 0 || car.verticalVel > 0) {
        car.verticalVel -= 26.0 * dt;
        car.airborneY += car.verticalVel * dt;
        if (car.airborneY <= 0) {
          car.airborneY = 0;
          car.verticalVel = 0;
        }
      }
      const pitchAir = car.airborneY > 0.05 ? Math.max(-0.22, Math.min(0.28, car.verticalVel * 0.025)) : 0;
      const hGround = Math.max(0, car.airborneY - 0.03);
      car.shadowMesh.position.set(0, -hGround * Math.cos(pitchAir), hGround * Math.sin(pitchAir));
      car.shadowMesh.rotation.x = -pitchAir;

      const pose = roadToWorld(car.s, car.lateralX, car.airborneY);
      car.group.position.set(pose.x, pose.y, pose.z);
      const wobbleYaw =
        car.wobbleTimer > 0
          ? Math.sin(car.wobbleTimer * 28) * 0.16 * car.wobbleDir * (car.wobbleTimer / 0.55)
          : 0;
      this.euler.set(pose.slopeRad + pitchAir, pose.headingRad + (car.oncoming ? Math.PI : 0) + wobbleYaw, pose.bankRad);
      car.group.rotation.copy(this.euler);

      if (isPlaying && !car.wrecked && playerAirborneY < 1.35 && car.airborneY < 1.35 && car.hitCooldownSec <= 0) {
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

    if (!isPlaying) return { enemyHits, trafficHits, guardrailKos, trafficCrashes, hazardCrashes };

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
      ent.oilWobbleTimer = Math.max(0, ent.oilWobbleTimer - dt);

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

      // Lateral flank steering + knockback decay + traffic/barrier avoidance when un-staggered
      const flankGap = d.kind === 'boss' ? 2.05 : 1.95;
      const maxLat = GUARDRAIL_OFFSET_X - 1.1;
      let desiredLatX = Math.max(-maxLat, Math.min(maxLat, playerLatX + ent.preferredSide * flankGap));
      if (Math.abs(d.lateralKnockVel) <= 1.2 && d.staggerTimer <= 0) {
        desiredLatX = resolveEnemyTrafficAvoidanceLatX(d.s, desiredLatX, this.traffic, maxLat);
        desiredLatX = resolveHazardAvoidanceLatX(d.s, desiredLatX, 0.65, false, hazards, maxLat);
      }
      if (Math.abs(d.lateralKnockVel) > 0.25) {
        d.lateralX += d.lateralKnockVel * dt;
        d.lateralKnockVel *= Math.exp(-5.0 * dt);
        if (Math.abs(d.lateralX) > GUARDRAIL_OFFSET_X - 1.0) {
          d.lateralX = Math.sign(d.lateralX) * (GUARDRAIL_OFFSET_X - 1.0);
          if (Math.abs(d.lateralKnockVel) > 5.2) {
            d.hp = Math.max(0, d.hp - 26);
            d.hitFlashTimer = 0.25;
            if (d.hp <= 0) {
              d.knockedOut = true;
              ent.knockoutY = ent.airborneY;
              ent.knockoutVy = 5.5;
              guardrailKos.push({ id: d.id, kind: d.kind, name: d.name });
            }
          }
          d.lateralKnockVel *= -0.4;
        }
      } else {
        const wobble = ent.oilWobbleTimer > 0 ? Math.sin(timeSec * 24 + i) * 4.4 * (ent.oilWobbleTimer / 0.85) : 0;
        const move = (desiredLatX - d.lateralX) * Math.min(1, dt * 2.4) + wobble * dt;
        d.lateralX = Math.max(-maxLat, Math.min(maxLat, d.lateralX + move));
        ent.leanRad += (Math.max(-0.38, Math.min(0.38, -move * 6.0)) - ent.leanRad) * Math.min(1, dt * 8);
      }

      // Enemy bike ramp, barrier, and oil-slick interactions
      if (!d.knockedOut && hazards.length > 0) {
        const hz = resolveVehicleHazardHit(
          {
            s: d.s,
            lateralX: d.lateralX,
            halfWidth: 0.65,
            airborneY: ent.airborneY,
            speedMps: ent.speedMps,
            oncoming: false,
            kind: 'bike',
            lastHazardId: ent.lastHazardId,
          },
          hazards,
        );
        if (hz.kind === 'ramp') {
          ent.lastHazardId = hz.hazardId;
          ent.verticalVel = hz.launchVy;
          ent.airborneY = 0.06;
        } else if (hz.kind === 'barrier') {
          ent.lastHazardId = hz.hazardId;
          const playerAssisted = ent.lastHitByPlayerTimer > 0 || Math.abs(d.lateralKnockVel) > 3.5;
          const dmg = d.kind === 'boss' ? 75 : playerAssisted || d.staggerTimer > 0 ? d.hp : 75;
          d.hp = Math.max(0, d.hp - dmg);
          d.hitFlashTimer = 0.28;
          d.staggerTimer = Math.max(d.staggerTimer, 0.75);
          if (d.hp <= 0) {
            d.knockedOut = true;
            ent.knockoutY = ent.airborneY;
            ent.knockoutVy = hz.launchVy;
          }
          hazardCrashes.push({
            id: d.id,
            kind: d.kind,
            name: d.name,
            hazard: 'barrier',
            playerAssisted,
            knockedOut: d.knockedOut,
            isCruiser: false,
          });
        } else if (hz.kind === 'oil_slick') {
          ent.lastHazardId = hz.hazardId;
          ent.oilWobbleTimer = 0.85;
        }
      }

      // Airborne stunt-ramp gravity for enemy bikes
      if (ent.airborneY > 0 || ent.verticalVel > 0) {
        ent.verticalVel -= 26.0 * dt;
        ent.airborneY += ent.verticalVel * dt;
        if (ent.airborneY <= 0) {
          ent.airborneY = 0;
          ent.verticalVel = 0;
        }
      }

      if (d.weaponId === null) ent.rig.setWeapon(null);

      let telegraph01 = 0;
      if (d.staggerTimer <= 0 && ent.airborneY < 0.8 && Math.abs(d.s - playerS) < 3.4 && Math.abs(d.lateralX - playerLatX) < 3.4) {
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
      const pose = roadToWorld(d.s, d.lateralX, ent.airborneY);
      ent.rig.root.position.set(pose.x, pose.y, pose.z);
      const pitchAir = ent.airborneY > 0.05 ? Math.max(-0.18, Math.min(0.32, ent.verticalVel * 0.025)) : 0;
      this.euler.set(pose.slopeRad + pitchAir, pose.headingRad, pose.bankRad + ent.leanRad);
      ent.rig.root.rotation.copy(this.euler);

      // Rival-vs-traffic collisions (skipped if either bike or car is jumping cleanly over the other)
      if (!d.knockedOut && ent.airborneY < 1.35) {
        for (const car of this.traffic) {
          if (car.airborneY >= 1.35) continue;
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
            ent.knockoutY = ent.airborneY;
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
        playerAirborneY < 1.25 &&
        ent.airborneY <= 0.05 &&
        Math.abs(d.s - playerS) <= 3.6 &&
        Math.abs(d.lateralX - playerLatX) <= playerReachM + 1.05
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
        ent.airborneY,
        phaseProg,
        d.attackTotalDuration,
        d.swingSeq,
        inRangeLock01,
      );
    }

    return { enemyHits, trafficHits, guardrailKos, trafficCrashes, hazardCrashes };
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
      car.airborneY = 0;
      car.verticalVel = 0;
      car.lastHazardId = '';
      car.shadowMesh.visible = true;
      car.active = !car.isPatrol;
      car.wrecked = false;
      car.wreckRespawnTimer = 0;
      car.wreckSpin = 0;
      car.lastHitByPlayerTimer = 0;
      car.s = playerS + 160 + i * 95;
      car.laneIdx = car.oncoming ? 0 : i === 1 ? 2 : 3;
      car.lateralX = LANE_CENTERS[car.laneIdx];
      car.targetLateralX = car.lateralX;
      if (car.isPatrol) {
        this.resetPatrolCarState(car, playerS - 28, LANE_CENTERS[2]);
        car.active = false;
        car.group.visible = false;
      }
    });
  }

  dispose(): void {
    for (const ent of this.enemies) {
      this.group.remove(ent.rig.root);
      ent.rig.dispose();
    }
    this.enemies.length = 0;
    for (const car of this.traffic) {
      if (car.hitEmissiveRestore) {
        for (const rec of car.hitEmissiveRestore) rec.mat.dispose();
      }
    }
    this.beaconGeom.dispose();
    this.carShadowGeom.dispose();
    this.carShadowMat.dispose();
    this.redBeaconMat.dispose();
    this.blueBeaconMat.dispose();
  }
}
