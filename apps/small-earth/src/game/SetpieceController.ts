import * as THREE from 'three';
import type { WorldUpdateHandle } from '../world/DistrictSpawner';
import { CanopyCollapse } from '../world/CanopyCollapse';
import {
  WATER_TOWER_FLOOD_PUSH_RADIUS_M,
  WATER_TOWER_FLOOD_WRECK_RADIUS_M,
  WaterTowerCollapse,
} from '../world/WaterTowerCollapse';
import {
  BILLBOARD_CRUSH_OFFSET_M,
  BILLBOARD_CRUSH_RADIUS_M,
  BRIDGE_CRUSH_RADIUS_M,
  BRIDGE_HAZARD_RADIUS_M,
  BillboardDrop,
  BridgeGantryCollapse,
  CONTAINER_STACK_CRUSH_RADIUS_M,
  ContainerStackRamp,
  LIGHTHOUSE_CHOPPER_DAZZLE_S,
  LIGHTHOUSE_FLASH_BLIND_RADIUS_M,
  LIGHTHOUSE_FLASH_WRECK_RADIUS_M,
  LighthouseCollapse,
  SILO_DUST_RADIUS_M,
  SILO_STUN_DURATION_S,
  SiloDustBurst,
} from '../world/WorldSetpieces';
import { evaluateDirectionalRamp, getCanopyRampDirection } from '../world/RampPhysics';
import { surfaceTransformMatrix } from '../world/PlanetMath';
import type { GameState } from '../core/GameState';
import type { HighlightRecorder } from '../core/HighlightRecorder';
import type { PowerupManager } from '../core/PowerupManager';
import type { AudioEngine } from '@sorry-truck/shared/audio/AudioEngine';
import type { NewsTicker } from '../ui/NewsTicker';
import type { JuiceOverlay } from '../render/JuiceOverlay';
import type { ParticleSystem } from '@sorry-truck/shared/render/ParticleSystem';
import type { ChaseCamera } from '../render/ChaseCamera';
import type { SorryTruck } from '../entities/SorryTruck';
import type { PoliceDirector, CruiserWreckCause } from '../entities/PoliceDirector';
import type { NewsChopper } from '../entities/NewsChopper';
import type { BystanderCrowd } from '../entities/BystanderCrowd';
import type { CivilianTraffic } from '../entities/CivilianTraffic';
import { triggerHaptic } from '../core/StuntTracker';

export interface SetpieceControllerDeps {
  worldHandle: WorldUpdateHandle;
  state: GameState;
  powerupManager: PowerupManager;
  highlightRecorder: HighlightRecorder;
  audio: AudioEngine;
  newsTicker: NewsTicker;
  juice: JuiceOverlay;
  particles: ParticleSystem;
  chaseCam: ChaseCamera;
  truck: SorryTruck;
  police: PoliceDirector;
  chopper: NewsChopper;
  bystanders?: BystanderCrowd;
  traffic?: CivilianTraffic;
  handleCruiserWreck: (
    wreck: { pos: THREE.Vector3; up: THREE.Vector3; label: string; dollars: number; cause: CruiserWreckCause },
    scoreMult: number,
  ) => void;
  handleRampBackHit: (launchDir: THREE.Vector3, speed: number, upVec: THREE.Vector3) => void;
  setImpactFlash: (val: number) => void;
  setHitStop: (val: number) => void;
  holdPriorityHeadline: (sec: number) => void;
}

/**
 * Owns all 7 destructible Small Earth landmark setpieces (Gas Canopy, Water Tower,
 * Big Ope Bridge Gantry, Coastal Lighthouse, Grain Silos, Highway Billboards, and
 * Harbor Container Stacks), including state machines, resets, impact triggers,
 * directional post-collapse launch ramps, and per-frame animations.
 */
export class SetpieceController {
  readonly canopyCollapse = new CanopyCollapse(4);
  readonly waterTowerCollapse = new WaterTowerCollapse();
  readonly bridgeGantryCollapse = new BridgeGantryCollapse();
  readonly lighthouseCollapse = new LighthouseCollapse();
  readonly siloBursts: SiloDustBurst[];
  readonly billboardDrops: BillboardDrop[];
  readonly containerRamps: ContainerStackRamp[];

  private readonly deps: SetpieceControllerDeps;
  private readonly containerDirtyLast: boolean[];
  private rubbleTrapTimer = 0;
  private readonly tmpTrapPos = new THREE.Vector3();
  private readonly tmpMatA = new THREE.Matrix4();
  private readonly tmpMatB = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpScale = new THREE.Vector3(1, 1, 1);

  constructor(deps: SetpieceControllerDeps) {
    this.deps = deps;
    this.siloBursts = deps.worldHandle.getSiloRigs().map(() => new SiloDustBurst());
    this.billboardDrops = deps.worldHandle.getBillboardRigs().map(() => new BillboardDrop());
    this.containerRamps = deps.worldHandle.getContainerStackRigs().map(() => new ContainerStackRamp());
    this.containerDirtyLast = this.containerRamps.map(() => false);
  }

  reset(): void {
    const { worldHandle } = this.deps;
    this.canopyCollapse.reset();
    this.waterTowerCollapse.reset();
    this.bridgeGantryCollapse.reset();
    this.lighthouseCollapse.reset();
    for (const s of this.siloBursts) s.reset();
    for (const b of this.billboardDrops) b.reset();
    for (const c of this.containerRamps) c.reset();
    this.containerDirtyLast.fill(false);
    this.rubbleTrapTimer = 0;

    const canopyRig = worldHandle.getCanopyRig();
    if (canopyRig) {
      canopyRig.roofPivot.position.y = canopyRig.restRoofY;
      canopyRig.roofPivot.rotation.z = 0;
      canopyRig.rampCooldown = 0;
    }
    const wtRig = worldHandle.getWaterTowerRig();
    if (wtRig) {
      wtRig.pivot.rotation.x = 0;
      wtRig.fallAxisGroup.rotation.y = 0;
      wtRig.floodRing.visible = false;
      wtRig.puddleMesh.visible = false;
      wtRig.collider.demolished = false;
      wtRig.rapierCollider.setEnabled(true);
      wtRig.fallDir.copy(wtRig.forward);
      wtRig.rampCooldown = 0;
    }
    const brRig = worldHandle.getBridgeGantryRig();
    if (brRig) {
      brRig.gantryPivot.position.y = brRig.restY;
      brRig.gantryPivot.rotation.x = 0;
      brRig.tiltSign = 1;
      brRig.rampDir.copy(brRig.forward);
      brRig.rampCooldown = 0;
      brRig.hazardCooldown = 0;
    }
    const lhRig = worldHandle.getLighthouseRig();
    if (lhRig) {
      lhRig.pivot.rotation.x = 0;
      lhRig.fallAxisGroup.rotation.y = 0;
      lhRig.flashRing.visible = false;
      lhRig.collider.demolished = false;
      lhRig.rapierCollider.setEnabled(true);
      lhRig.fallDir.copy(lhRig.forward);
      lhRig.rampCooldown = 0;
    }
    for (const sr of worldHandle.getSiloRigs()) {
      sr.pivot.rotation.x = 0;
      sr.fallAxisGroup.rotation.y = 0;
      sr.chaffDome.visible = false;
      sr.collider.demolished = false;
      sr.rapierCollider.setEnabled(true);
      sr.fallDir.copy(sr.forward);
      sr.dustCooldown = 0;
    }
    for (const bb of worldHandle.getBillboardRigs()) {
      bb.pivot.rotation.x = 0;
      bb.fallSign = 1;
      bb.collider.demolished = false;
      bb.rapierCollider.setEnabled(true);
      bb.fallDir.copy(bb.forward);
      bb.rampCooldown = 0;
    }
    for (const cr of worldHandle.getContainerStackRigs()) {
      cr.mesh.setMatrixAt(cr.bottomIdx, cr.bottomRestMatrix);
      cr.mesh.setMatrixAt(cr.topIdx, cr.topRestMatrix);
      cr.mesh.instanceMatrix.needsUpdate = true;
      cr.tiltSign = 1;
      cr.rampDir.copy(cr.right);
      cr.collider.demolished = false;
      cr.rapierCollider.setEnabled(true);
      cr.rampCooldown = 0;
    }
  }

  notifyCanopyPumpExploded(pumpPos: THREE.Vector3, combo: number, scoreMult: number): void {
    const canopyRig = this.deps.worldHandle.getCanopyRig();
    if (!canopyRig) return;
    for (let pi = 0; pi < canopyRig.pumpPositions.length; pi++) {
      if (pumpPos.distanceToSquared(canopyRig.pumpPositions[pi]) >= 1.0) continue;
      const cEv = this.canopyCollapse.notifyPumpExploded(pi);
      if (cEv?.type === 'sag') {
        this.deps.newsTicker.pushEvent('canopy', undefined, cEv.headline);
        triggerHaptic([35, 25, 35]);
      } else if (cEv?.type === 'collapse') {
        this.deps.audio.notifyMusicCollision('demolition', combo);
        const lvlBonus = this.deps.state.registerBonus(cEv.dollars * scoreMult, cEv.label);
        const cPos = canopyRig.root.getWorldPosition(new THREE.Vector3());
        const cUp = cPos.clone().normalize();
        this.deps.bystanders?.scatterFrom(cPos, 40, true);
        this.deps.traffic?.panicSwerveFrom(cPos, 34);
        this.deps.highlightRecorder.recordEvent('landmark', cEv.label);
        this.deps.juice.spawnPopup(
          cPos.addScaledVector(cUp, 7.2),
          `+$${lvlBonus.toLocaleString()} ${cEv.label}`,
          '#ff5a12',
        );
        this.deps.newsTicker.pushEvent('canopy', undefined, cEv.headline);
        this.deps.state.showBanner('GAS STATION LEVELED!');
        this.deps.holdPriorityHeadline(3.0);
        this.deps.chaseCam.addShake(1.6);
        this.deps.setImpactFlash(1.0);
        triggerHaptic([90, 40, 120, 40, 90]);
      }
      break;
    }
  }

  triggerWaterTowerImpact(
    impactSpeed: number,
    fallDirHint: THREE.Vector3,
    scoreMult: number,
    forceOneShot = false,
  ): boolean {
    const wtRig = this.deps.worldHandle.getWaterTowerRig();
    if (!wtRig) return false;
    const ev = this.waterTowerCollapse.registerHit(impactSpeed, forceOneShot);
    if (!ev) return false;

    const wtUp = wtRig.pos.clone().normalize();
    if (ev.type === 'buckle') {
      const awarded = this.deps.state.registerBonus(ev.dollars * scoreMult, ev.label);
      this.deps.particles.emitWaterGeyser(wtRig.pos.clone().addScaledVector(wtUp, 1.5), wtUp);
      this.deps.particles.emitSparks(wtRig.pos.clone().addScaledVector(wtUp, 1.2), wtUp, wtUp, 10);
      this.deps.juice.spawnPopup(
        wtRig.pos.clone().addScaledVector(wtUp, 4.4),
        `+$${awarded.toLocaleString()} ${ev.label}`,
        '#38bdf8',
      );
      this.deps.newsTicker.pushEvent('building', undefined, ev.headline);
      this.deps.holdPriorityHeadline(2.2);
      this.deps.chaseCam.addShake(0.55);
      this.deps.truck.triggerWince(0.55);
      this.deps.audio.playSmashSfx('building');
      triggerHaptic(35);
      return false;
    }

    const dir = fallDirHint.clone().addScaledVector(wtUp, -fallDirHint.dot(wtUp));
    if (dir.lengthSq() < 1e-4) dir.copy(wtRig.forward);
    else dir.normalize();
    wtRig.fallDir.copy(dir);
    wtRig.fallAxisGroup.rotation.y = Math.atan2(dir.dot(wtRig.right), -dir.dot(wtRig.forward));
    wtRig.collider.demolished = true;
    wtRig.rapierCollider.setEnabled(false);

    const { awarded, combo } = this.deps.state.registerSmash(ev.dollars, ev.label, scoreMult);
    this.deps.audio.playBuildingCollapse();
    this.deps.audio.notifyMusicCollision('heavy', combo);
    this.deps.bystanders?.scatterFrom(wtRig.pos, 38, true);
    this.deps.traffic?.panicSwerveFrom(wtRig.pos, 32);
    this.deps.highlightRecorder.recordEvent('landmark', ev.label);
    this.deps.juice.spawnPopup(
      wtRig.pos.clone().addScaledVector(wtUp, 5.2),
      `+$${awarded.toLocaleString()} ${ev.label}`,
      '#38bdf8',
    );
    this.deps.state.showBanner('WATER TOWER TOPPLED!');
    this.deps.newsTicker.pushEvent('building', undefined, ev.headline);
    this.deps.holdPriorityHeadline(3.0);
    this.deps.chaseCam.addShake(1.0);
    this.deps.setImpactFlash(0.8);
    this.deps.setHitStop(0.08);
    this.deps.truck.triggerWince(0.9);
    triggerHaptic([60, 30, 80]);
    return true;
  }

  triggerBridgeGantryImpact(
    pierId: number,
    impactSpeed: number,
    hitDirHint: THREE.Vector3,
    scoreMult: number,
    forceOneShot = false,
  ): boolean {
    const rig = this.deps.worldHandle.getBridgeGantryRig();
    if (!rig) return false;
    const pierSide: -1 | 1 = pierId === 0 ? -1 : 1;
    const ev = this.bridgeGantryCollapse.registerPierHit(pierSide, impactSpeed, forceOneShot);
    if (!ev) return false;
    const brUp = rig.pos.clone().normalize();
    if (ev.type === 'buckle') {
      const awarded = this.deps.state.registerBonus(ev.dollars * scoreMult, ev.label);
      this.deps.particles.emitSparks(rig.pos.clone().addScaledVector(brUp, 2.0), brUp, brUp, 12);
      this.deps.juice.spawnPopup(
        rig.pos.clone().addScaledVector(brUp, 5.2),
        `+$${awarded.toLocaleString()} ${ev.label}`,
        '#4ade80',
      );
      this.deps.newsTicker.pushEvent('building', undefined, ev.headline);
      this.deps.holdPriorityHeadline(2.2);
      this.deps.chaseCam.addShake(0.6);
      this.deps.truck.triggerWince(0.55);
      this.deps.audio.playSmashSfx('building');
      triggerHaptic(38);
      return false;
    }
    const dir = hitDirHint.clone().addScaledVector(brUp, -hitDirHint.dot(brUp));
    rig.tiltSign = dir.dot(rig.forward) >= 0 ? 1 : -1;
    rig.rampDir.copy(rig.forward).multiplyScalar(rig.tiltSign);
    const { awarded, combo } = this.deps.state.registerSmash(ev.dollars, ev.label, scoreMult);
    this.deps.audio.playBuildingCollapse();
    this.deps.audio.notifyMusicCollision('demolition', combo);
    this.deps.bystanders?.scatterFrom(rig.pos, 40, true);
    this.deps.traffic?.panicSwerveFrom(rig.pos, 34);
    this.deps.highlightRecorder.recordEvent('landmark', ev.label);
    this.deps.juice.spawnPopup(
      rig.pos.clone().addScaledVector(brUp, 6.2),
      `+$${awarded.toLocaleString()} ${ev.label}`,
      '#4ade80',
    );
    this.deps.state.showBanner('BRIDGE GANTRY DOWN!');
    this.deps.newsTicker.pushEvent('building', undefined, ev.headline);
    this.deps.holdPriorityHeadline(3.0);
    this.deps.chaseCam.addShake(1.2);
    this.deps.setImpactFlash(0.85);
    this.deps.setHitStop(0.08);
    this.deps.truck.triggerWince(0.95);
    triggerHaptic([70, 30, 90]);
    return true;
  }

  triggerLighthouseImpact(
    impactSpeed: number,
    fallDirHint: THREE.Vector3,
    scoreMult: number,
    forceOneShot = false,
  ): boolean {
    const rig = this.deps.worldHandle.getLighthouseRig();
    if (!rig) return false;
    const ev = this.lighthouseCollapse.registerHit(impactSpeed, forceOneShot);
    if (!ev) return false;
    const lhUp = rig.pos.clone().normalize();
    if (ev.type === 'buckle') {
      const awarded = this.deps.state.registerBonus(ev.dollars * scoreMult, ev.label);
      this.deps.particles.emitSparks(rig.pos.clone().addScaledVector(lhUp, 2.2), lhUp, lhUp, 12);
      this.deps.juice.spawnPopup(
        rig.pos.clone().addScaledVector(lhUp, 5.0),
        `+$${awarded.toLocaleString()} ${ev.label}`,
        '#fef08a',
      );
      this.deps.newsTicker.pushEvent('building', undefined, ev.headline);
      this.deps.holdPriorityHeadline(2.2);
      this.deps.chaseCam.addShake(0.6);
      this.deps.truck.triggerWince(0.55);
      this.deps.audio.playSmashSfx('building');
      triggerHaptic(35);
      return false;
    }
    const dir = fallDirHint.clone().addScaledVector(lhUp, -fallDirHint.dot(lhUp));
    if (dir.lengthSq() < 1e-4) dir.copy(rig.forward);
    else dir.normalize();
    rig.fallDir.copy(dir);
    rig.fallAxisGroup.rotation.y = Math.atan2(dir.dot(rig.right), -dir.dot(rig.forward));
    rig.collider.demolished = true;
    rig.rapierCollider.setEnabled(false);

    const { awarded, combo } = this.deps.state.registerSmash(ev.dollars, ev.label, scoreMult);
    this.deps.audio.playBuildingCollapse();
    this.deps.audio.notifyMusicCollision('demolition', combo);
    this.deps.bystanders?.scatterFrom(rig.pos, 40, true);
    this.deps.traffic?.panicSwerveFrom(rig.pos, 34);
    this.deps.highlightRecorder.recordEvent('landmark', ev.label);
    this.deps.juice.spawnPopup(
      rig.pos.clone().addScaledVector(lhUp, 6.2),
      `+$${awarded.toLocaleString()} ${ev.label}`,
      '#fef08a',
    );
    this.deps.state.showBanner('LIGHTHOUSE TOPPLED!');
    this.deps.newsTicker.pushEvent('building', undefined, ev.headline);
    this.deps.holdPriorityHeadline(3.0);
    this.deps.chaseCam.addShake(1.1);
    this.deps.setImpactFlash(0.9);
    this.deps.setHitStop(0.08);
    this.deps.truck.triggerWince(0.9);
    triggerHaptic([65, 30, 85]);
    return true;
  }

  triggerSiloImpact(
    siloId: number,
    impactSpeed: number,
    fallDirHint: THREE.Vector3,
    scoreMult: number,
    forceOneShot = false,
  ): boolean {
    const rig = this.deps.worldHandle.getSiloRigs()[siloId];
    const sm = this.siloBursts[siloId];
    if (!rig || !sm) return false;
    const ev = sm.registerHit(impactSpeed, forceOneShot);
    if (!ev) return false;
    const sUp = rig.pos.clone().normalize();
    const dir = fallDirHint.clone().addScaledVector(sUp, -fallDirHint.dot(sUp));
    if (dir.lengthSq() < 1e-4) dir.copy(rig.forward);
    else dir.normalize();
    rig.fallDir.copy(dir);
    rig.fallAxisGroup.rotation.y = Math.atan2(dir.dot(rig.right), -dir.dot(rig.forward));
    rig.collider.demolished = true;
    rig.rapierCollider.setEnabled(false);

    const { awarded, combo } = this.deps.state.registerSmash(ev.dollars, ev.label, scoreMult);
    this.deps.audio.playBuildingCollapse();
    this.deps.audio.notifyMusicCollision('heavy', combo);
    this.deps.bystanders?.scatterFrom(rig.pos, 38, true);
    this.deps.traffic?.panicSwerveFrom(rig.pos, 32);
    this.deps.highlightRecorder.recordEvent('landmark', ev.label);
    this.deps.particles.emitExplosion(rig.pos.clone().addScaledVector(sUp, 2.2), sUp);
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2;
      const pPos = rig.pos
        .clone()
        .addScaledVector(rig.right, Math.cos(ang) * 4.5)
        .addScaledVector(rig.forward, Math.sin(ang) * 4.5)
        .addScaledVector(sUp, 1.4);
      this.deps.particles.emitExhaustSmoke(pPos, sUp, false);
    }
    const blinded = this.deps.police.applyDustCloud(rig.pos, SILO_DUST_RADIUS_M, SILO_STUN_DURATION_S);
    this.deps.juice.spawnPopup(
      rig.pos.clone().addScaledVector(sUp, 5.2),
      blinded > 0
        ? `+$${awarded.toLocaleString()} ${ev.label} (${blinded} BLINDED!)`
        : `+$${awarded.toLocaleString()} ${ev.label}`,
      '#fbbf24',
    );
    this.deps.newsTicker.pushEvent('building', undefined, ev.headline);
    this.deps.holdPriorityHeadline(2.8);
    this.deps.chaseCam.addShake(0.95);
    this.deps.setImpactFlash(0.75);
    this.deps.truck.triggerWince(0.75);
    triggerHaptic([55, 25, 65]);
    return true;
  }

  triggerBillboardImpact(
    bbId: number,
    impactSpeed: number,
    fallDirHint: THREE.Vector3,
    scoreMult: number,
    forceOneShot = false,
  ): boolean {
    const rig = this.deps.worldHandle.getBillboardRigs()[bbId];
    const sm = this.billboardDrops[bbId];
    if (!rig || !sm) return false;
    const ev = sm.registerHit(impactSpeed, forceOneShot);
    if (!ev) return false;
    const bUp = rig.pos.clone().normalize();
    const dir = fallDirHint.clone().addScaledVector(bUp, -fallDirHint.dot(bUp));
    rig.fallSign = dir.dot(rig.forward) >= 0 ? 1 : -1;
    rig.fallDir.copy(rig.forward).multiplyScalar(rig.fallSign);
    rig.collider.demolished = true;
    rig.rapierCollider.setEnabled(false);

    const { awarded, combo } = this.deps.state.registerSmash(ev.dollars, ev.label, scoreMult);
    this.deps.audio.playSmashSfx('building_smash');
    this.deps.audio.notifyMusicCollision('heavy', combo);
    this.deps.bystanders?.scatterFrom(rig.pos, 32, true);
    this.deps.traffic?.panicSwerveFrom(rig.pos, 28);
    this.deps.highlightRecorder.recordEvent('landmark', ev.label);
    this.deps.particles.emitSparks(rig.pos.clone().addScaledVector(bUp, 1.5), rig.fallDir, bUp, 14);
    this.deps.juice.spawnPopup(
      rig.pos.clone().addScaledVector(bUp, 5.2),
      `+$${awarded.toLocaleString()} ${ev.label}`,
      '#4ade80',
    );
    this.deps.newsTicker.pushEvent('building', undefined, ev.headline);
    this.deps.holdPriorityHeadline(2.4);
    this.deps.chaseCam.addShake(0.75);
    this.deps.setImpactFlash(0.55);
    this.deps.truck.triggerWince(0.6);
    triggerHaptic([45, 25, 45]);
    return true;
  }

  triggerContainerStackImpact(
    stackId: number,
    impactSpeed: number,
    hitDirHint: THREE.Vector3,
    scoreMult: number,
    forceOneShot = false,
  ): boolean {
    const rig = this.deps.worldHandle.getContainerStackRigs()[stackId];
    const sm = this.containerRamps[stackId];
    if (!rig || !sm) return false;
    const ev = sm.registerHit(impactSpeed, forceOneShot);
    if (!ev) return false;
    const cUp = rig.pos.clone().normalize();
    const dir = hitDirHint.clone().addScaledVector(cUp, -hitDirHint.dot(cUp));
    rig.tiltSign = dir.dot(rig.right) >= 0 ? 1 : -1;
    rig.rampDir.copy(rig.right).multiplyScalar(rig.tiltSign);
    rig.collider.demolished = true;
    rig.rapierCollider.setEnabled(false);

    const { awarded, combo } = this.deps.state.registerSmash(ev.dollars, ev.label, scoreMult);
    this.deps.audio.playSmashSfx('building_smash');
    this.deps.audio.notifyMusicCollision('heavy', combo);
    this.deps.bystanders?.scatterFrom(rig.pos, 32, true);
    this.deps.traffic?.panicSwerveFrom(rig.pos, 28);
    this.deps.highlightRecorder.recordEvent('landmark', ev.label);
    this.deps.particles.emitSparks(rig.pos.clone().addScaledVector(cUp, 1.8), rig.rampDir, cUp, 16);
    this.deps.juice.spawnPopup(
      rig.pos.clone().addScaledVector(cUp, 4.8),
      `+$${awarded.toLocaleString()} ${ev.label}`,
      '#fb923c',
    );
    this.deps.newsTicker.pushEvent('building', undefined, ev.headline);
    this.deps.holdPriorityHeadline(2.4);
    this.deps.chaseCam.addShake(0.8);
    this.deps.setImpactFlash(0.6);
    this.deps.truck.triggerWince(0.65);
    triggerHaptic([50, 25, 50]);
    return true;
  }

  updateRamps(
    dt: number,
    truckPos: THREE.Vector3,
    truckVel: THREE.Vector3,
    truckAlt: number,
    upNow: THREE.Vector3,
    scoreMult: number,
  ): void {
    const { worldHandle, truck, state, audio, juice, particles, newsTicker, handleRampBackHit } = this.deps;

    const canopyRigPlay = worldHandle.getCanopyRig();
    const canopySnap = this.canopyCollapse.getState();
    if (canopyRigPlay) {
      if (canopyRigPlay.rampCooldown > 0) {
        canopyRigPlay.rampCooldown = Math.max(0, canopyRigPlay.rampCooldown - dt);
      } else if (canopySnap.collapseProgress01 >= 0.85) {
        const launchDir = getCanopyRampDirection(canopyRigPlay.right, canopySnap.tiltRad);
        const evalRes = evaluateDirectionalRamp({
          truckPos,
          truckVel,
          truckAlt,
          rampPos: canopyRigPlay.pos,
          rampForward: launchDir,
          rampRight: canopyRigPlay.forward,
          halfWidth: 5.2,
          halfLength: 7.8,
          minSpeed: 12.0,
          maxAlt: 1.5,
        });
        if (evalRes.kind === 'launch') {
          canopyRigPlay.rampCooldown = 2.2;
          truck.launchJump(Math.min(19.5, evalRes.speed * 0.56));
          const bonus = state.registerBonus(12000 * scoreMult, 'CANOPY LAUNCH!!');
          audio.playShockwaveSfx();
          juice.triggerBoostLines(0.95);
          juice.spawnPopup(
            truckPos.clone().addScaledVector(upNow, 4.4),
            `+$${bonus.toLocaleString()} CANOPY LAUNCH!!`,
            '#facc15',
          );
          newsTicker.pushEvent('bigair', undefined, 'SEMI USES COLLAPSED GAS ROOF AS RAMP!');
          this.deps.holdPriorityHeadline(2.2);
        } else if (evalRes.kind === 'back_hit') {
          canopyRigPlay.rampCooldown = 0.6;
          handleRampBackHit(launchDir, evalRes.speed, upNow);
        }
      }
    }

    const wtRigPlay = worldHandle.getWaterTowerRig();
    const wtSnapPlay = this.waterTowerCollapse.getState();
    if (wtRigPlay) {
      if (wtRigPlay.rampCooldown > 0) {
        wtRigPlay.rampCooldown = Math.max(0, wtRigPlay.rampCooldown - dt);
      } else if (wtSnapPlay.phase === 'fallen') {
        const wtSide = new THREE.Vector3().crossVectors(wtRigPlay.fallDir, wtRigPlay.pos.clone().normalize()).normalize();
        const wtRampPos = wtRigPlay.pos.clone().addScaledVector(wtRigPlay.fallDir, 6.0);
        const evalRes = evaluateDirectionalRamp({
          truckPos,
          truckVel,
          truckAlt,
          rampPos: wtRampPos,
          rampForward: wtRigPlay.fallDir,
          rampRight: wtSide,
          halfWidth: 5.5,
          halfLength: 7.5,
          minSpeed: 12.0,
          maxAlt: 1.4,
        });
        if (evalRes.kind === 'launch') {
          wtRigPlay.rampCooldown = 2.5;
          truck.launchJump(Math.min(16.5, evalRes.speed * 0.5));
          particles.emitWaterGeyser(truckPos.clone().addScaledVector(upNow, 0.8), upNow);
          const bonus = state.registerBonus(6000 * scoreMult, 'HYDRO LAUNCH!!');
          audio.playShockwaveSfx();
          juice.triggerBoostLines(0.8);
          juice.spawnPopup(
            truckPos.clone().addScaledVector(upNow, 4.2),
            `+$${bonus.toLocaleString()} HYDRO LAUNCH!!`,
            '#38bdf8',
          );
        } else if (evalRes.kind === 'back_hit') {
          wtRigPlay.rampCooldown = 0.6;
          handleRampBackHit(wtRigPlay.fallDir, evalRes.speed, upNow);
        }
      }
    }

    const brRigPlay = worldHandle.getBridgeGantryRig();
    const brSnapPlay = this.bridgeGantryCollapse.getState();
    if (brRigPlay) {
      if (brRigPlay.rampCooldown > 0) {
        brRigPlay.rampCooldown = Math.max(0, brRigPlay.rampCooldown - dt);
      } else if (brSnapPlay.phase === 'fallen') {
        const evalRes = evaluateDirectionalRamp({
          truckPos,
          truckVel,
          truckAlt,
          rampPos: brRigPlay.pos,
          rampForward: brRigPlay.rampDir,
          rampRight: brRigPlay.right,
          halfWidth: 11.5,
          halfLength: 5.2,
          minSpeed: 12.0,
          maxAlt: 1.5,
        });
        if (evalRes.kind === 'launch') {
          brRigPlay.rampCooldown = 2.2;
          truck.launchJump(Math.min(18.5, evalRes.speed * 0.54));
          const bonus = state.registerBonus(10000 * scoreMult, 'BRIDGE LAUNCH!!');
          audio.playShockwaveSfx();
          juice.triggerBoostLines(0.95);
          juice.spawnPopup(
            truckPos.clone().addScaledVector(upNow, 4.4),
            `+$${bonus.toLocaleString()} BRIDGE LAUNCH!!`,
            '#4ade80',
          );
        } else if (evalRes.kind === 'back_hit') {
          brRigPlay.rampCooldown = 0.6;
          handleRampBackHit(brRigPlay.rampDir, evalRes.speed, upNow);
        }
      }
    }

    const lhRigPlay = worldHandle.getLighthouseRig();
    const lhSnapPlay = this.lighthouseCollapse.getState();
    if (lhRigPlay) {
      if (lhRigPlay.rampCooldown > 0) {
        lhRigPlay.rampCooldown = Math.max(0, lhRigPlay.rampCooldown - dt);
      } else if (lhSnapPlay.phase === 'fallen') {
        const lhSide = new THREE.Vector3().crossVectors(lhRigPlay.fallDir, lhRigPlay.pos.clone().normalize()).normalize();
        const lhRampPos = lhRigPlay.pos.clone().addScaledVector(lhRigPlay.fallDir, 6.0);
        const evalRes = evaluateDirectionalRamp({
          truckPos,
          truckVel,
          truckAlt,
          rampPos: lhRampPos,
          rampForward: lhRigPlay.fallDir,
          rampRight: lhSide,
          halfWidth: 4.5,
          halfLength: 7.5,
          minSpeed: 12.0,
          maxAlt: 1.4,
        });
        if (evalRes.kind === 'launch') {
          lhRigPlay.rampCooldown = 2.4;
          truck.launchJump(Math.min(17.5, evalRes.speed * 0.52));
          const bonus = state.registerBonus(10000 * scoreMult, 'LIGHTHOUSE LAUNCH!!');
          audio.playShockwaveSfx();
          juice.triggerBoostLines(0.9);
          juice.spawnPopup(
            truckPos.clone().addScaledVector(upNow, 4.4),
            `+$${bonus.toLocaleString()} LIGHTHOUSE LAUNCH!!`,
            '#fef08a',
          );
        } else if (evalRes.kind === 'back_hit') {
          lhRigPlay.rampCooldown = 0.6;
          handleRampBackHit(lhRigPlay.fallDir, evalRes.speed, upNow);
        }
      }
    }

    const bbRigsPlay = worldHandle.getBillboardRigs();
    for (let i = 0; i < bbRigsPlay.length; i++) {
      const bb = bbRigsPlay[i];
      if (bb.rampCooldown > 0) {
        bb.rampCooldown = Math.max(0, bb.rampCooldown - dt);
        continue;
      }
      if (this.billboardDrops[i]?.getState().phase !== 'fallen') continue;
      const bbRampPos = bb.pos.clone().addScaledVector(bb.fallDir, 4.8);
      const bbSide = new THREE.Vector3().crossVectors(bb.fallDir, bb.pos.clone().normalize()).normalize();
      const evalRes = evaluateDirectionalRamp({
        truckPos,
        truckVel,
        truckAlt,
        rampPos: bbRampPos,
        rampForward: bb.fallDir,
        rampRight: bbSide,
        halfWidth: 5.0,
        halfLength: 4.8,
        minSpeed: 11.0,
        maxAlt: 1.4,
      });
      if (evalRes.kind === 'launch') {
        bb.rampCooldown = 2.2;
        truck.launchJump(Math.min(16.5, evalRes.speed * 0.5));
        const bonus = state.registerBonus(8000 * scoreMult, 'BILLBOARD LAUNCH!!');
        audio.playShockwaveSfx();
        juice.triggerBoostLines(0.85);
        juice.spawnPopup(
          truckPos.clone().addScaledVector(upNow, 4.2),
          `+$${bonus.toLocaleString()} BILLBOARD LAUNCH!!`,
          '#4ade80',
        );
      } else if (evalRes.kind === 'back_hit') {
        bb.rampCooldown = 0.6;
        handleRampBackHit(bb.fallDir, evalRes.speed, upNow);
      }
    }

    const cRigsPlay = worldHandle.getContainerStackRigs();
    for (let i = 0; i < cRigsPlay.length; i++) {
      const cr = cRigsPlay[i];
      if (cr.rampCooldown > 0) {
        cr.rampCooldown = Math.max(0, cr.rampCooldown - dt);
        continue;
      }
      if (this.containerRamps[i]?.getState().phase !== 'ramp') continue;
      const evalRes = evaluateDirectionalRamp({
        truckPos,
        truckVel,
        truckAlt,
        rampPos: cr.pos,
        rampForward: cr.rampDir,
        rampRight: cr.forward,
        halfWidth: 2.6,
        halfLength: 3.4,
        minSpeed: 11.0,
        maxAlt: 1.4,
      });
      if (evalRes.kind === 'launch') {
        cr.rampCooldown = 2.2;
        truck.launchJump(Math.min(17.0, evalRes.speed * 0.52));
        const bonus = state.registerBonus(8000 * scoreMult, 'WHARF RAMP LAUNCH!!');
        audio.playShockwaveSfx();
        juice.triggerBoostLines(0.9);
        juice.spawnPopup(
          truckPos.clone().addScaledVector(upNow, 4.2),
          `+$${bonus.toLocaleString()} WHARF RAMP LAUNCH!!`,
          '#fb923c',
        );
      } else if (evalRes.kind === 'back_hit') {
        cr.rampCooldown = 0.6;
        handleRampBackHit(cr.rampDir, evalRes.speed, upNow);
      }
    }
  }

  /** Step all setpiece collapse animations and return the current active slow-mo scale. */
  updateAnimations(dt: number): number {
    const {
      worldHandle,
      particles,
      police,
      powerupManager,
      state,
      juice,
      truck,
      chopper,
      chaseCam,
      handleCruiserWreck,
    } = this.deps;

    const canopyState = this.canopyCollapse.update(dt);
    const wtState = this.waterTowerCollapse.update(dt);
    const brState = this.bridgeGantryCollapse.update(dt);
    const lhState = this.lighthouseCollapse.update(dt);
    const slowMoScale = Math.min(
      canopyState.slowMoScale,
      wtState.slowMoScale,
      brState.slowMoScale,
      lhState.slowMoScale,
    );

    const canopyRigNow = worldHandle.getCanopyRig();
    if (canopyRigNow) {
      canopyRigNow.roofPivot.position.y =
        canopyRigNow.restRoofY + canopyState.dropOffsetM + canopyState.collapseProgress01 * 0.9;
      canopyRigNow.roofPivot.rotation.z = canopyState.tiltRad;
      if (canopyState.fireballOffsets.length > 0) {
        const tmpWorld = new THREE.Vector3();
        const tmpUp = new THREE.Vector3();
        for (const off of canopyState.fireballOffsets) {
          tmpWorld.set(off.x * 7.5, canopyRigNow.restRoofY + off.y * 2.5, off.z * 4.5);
          canopyRigNow.root.localToWorld(tmpWorld);
          tmpUp.copy(tmpWorld).normalize();
          particles.emitExplosion(tmpWorld, tmpUp);
        }
        chaseCam.addShake(0.65);
      }
    }

    const wtRigNow = worldHandle.getWaterTowerRig();
    if (wtRigNow) {
      wtRigNow.pivot.rotation.x = wtState.tiltRad;
      if (wtState.floodBurstNow) {
        const wtUp = wtRigNow.pos.clone().normalize();
        const floodRes = police.applyFloodWave(
          wtRigNow.pos,
          WATER_TOWER_FLOOD_WRECK_RADIUS_M,
          WATER_TOWER_FLOOD_PUSH_RADIUS_M,
          particles,
        );
        const curMult = powerupManager.getScoreMultiplier();
        for (const wreck of floodRes.wrecked) handleCruiserWreck(wreck, curMult);
        for (let gIdx = 0; gIdx < 3; gIdx++) {
          const ang = (gIdx / 3) * Math.PI * 2;
          const burstPos = wtRigNow.pos
            .clone()
            .addScaledVector(wtRigNow.right, Math.cos(ang) * 5.0)
            .addScaledVector(wtRigNow.forward, Math.sin(ang) * 5.0);
          particles.emitWaterGeyser(burstPos, wtUp);
        }
        state.repairRig(15);
        juice.spawnPopup(
          truck.getPosition().clone().addScaledVector(truck.getPosition().clone().normalize(), 4.2),
          'WATER COOLED!',
          '#38bdf8',
        );
        wtRigNow.puddleMesh.visible = true;
        chaseCam.addShake(0.95);
      }
      if (wtState.floodActive) {
        wtRigNow.floodRing.visible = true;
        wtRigNow.floodRing.scale.set(wtState.floodRadiusM, wtState.floodRadiusM, 1);
        wtRigNow.floodMat.opacity = Math.max(0, (1 - wtState.floodProgress01) * 0.85);
      } else {
        wtRigNow.floodRing.visible = false;
      }
    }

    const brRigNow = worldHandle.getBridgeGantryRig();
    if (brRigNow) {
      brRigNow.gantryPivot.position.y = brRigNow.restY + brState.dropOffsetM;
      brRigNow.gantryPivot.rotation.x = brRigNow.tiltSign * brState.tiltRad;
      if (brState.impactNow) {
        const brUp = brRigNow.pos.clone().normalize();
        const crushed = police.applyDropCrush(brRigNow.pos, BRIDGE_CRUSH_RADIUS_M, 'gantry', particles);
        const curMult = powerupManager.getScoreMultiplier();
        for (const wreck of crushed) handleCruiserWreck(wreck, curMult);
        particles.emitExplosion(brRigNow.pos.clone().addScaledVector(brUp, 1.5), brUp);
        particles.emitSparks(brRigNow.pos.clone().addScaledVector(brUp, 1.2), brRigNow.right, brUp, 18);
        chaseCam.addShake(1.1);
      }
      if (brState.phase === 'fallen') {
        brRigNow.hazardCooldown = Math.max(0, brRigNow.hazardCooldown - dt);
        if (brRigNow.hazardCooldown <= 0) {
          brRigNow.hazardCooldown = 0.2;
          const hazardWrecks = police.checkGantryHazard(brRigNow.pos, BRIDGE_HAZARD_RADIUS_M, particles);
          const curMult = powerupManager.getScoreMultiplier();
          for (const wreck of hazardWrecks) handleCruiserWreck(wreck, curMult);
        }
      }
    }

    const lhRigNow = worldHandle.getLighthouseRig();
    if (lhRigNow) {
      lhRigNow.pivot.rotation.x = lhState.tiltRad;
      if (lhState.flashBurstNow) {
        const lhUp = lhRigNow.pos.clone().normalize();
        const res = police.applyBlindingFlash(
          lhRigNow.pos,
          LIGHTHOUSE_FLASH_WRECK_RADIUS_M,
          LIGHTHOUSE_FLASH_BLIND_RADIUS_M,
          3.2,
          particles,
        );
        const curMult = powerupManager.getScoreMultiplier();
        for (const wreck of res.wrecked) handleCruiserWreck(wreck, curMult);
        chopper.dazzle(LIGHTHOUSE_CHOPPER_DAZZLE_S);
        particles.emitExplosion(lhRigNow.pos.clone().addScaledVector(lhUp, 2.2), lhUp);
        state.showBanner('BEACON FLASH!');
        this.deps.setImpactFlash(1.0);
        chaseCam.addShake(1.0);
      }
      if (lhState.flashActive) {
        lhRigNow.flashRing.visible = true;
        lhRigNow.flashRing.scale.set(lhState.flashRadiusM, lhState.flashRadiusM, 1);
        lhRigNow.flashMat.opacity = Math.max(0, (1 - lhState.flashProgress01) * 0.9);
      } else {
        lhRigNow.flashRing.visible = false;
      }
    }

    const siloRigsNow = worldHandle.getSiloRigs();
    for (let i = 0; i < siloRigsNow.length; i++) {
      const sr = siloRigsNow[i];
      const sm = this.siloBursts[i];
      if (!sm) continue;
      const sState = sm.update(dt);
      sr.pivot.rotation.x = sState.tiltRad;
      if (sState.dustBurstNow) {
        const sUp = sr.pos.clone().normalize();
        particles.emitSparks(sr.pos.clone().addScaledVector(sUp, 2.0), sr.fallDir, sUp, 14);
        for (let pIdx = 0; pIdx < 6; pIdx++) {
          const ang = (pIdx / 6) * Math.PI * 2;
          const puffPos = sr.pos
            .clone()
            .addScaledVector(sr.right, Math.cos(ang) * 6.5)
            .addScaledVector(sr.forward, Math.sin(ang) * 6.5)
            .addScaledVector(sUp, 1.8);
          particles.emitExhaustSmoke(puffPos, sUp, false);
        }
      }
      if (sState.cloudActive) {
        sr.chaffDome.visible = true;
        sr.chaffDome.scale.set(sState.cloudRadiusM, sState.cloudRadiusM * 0.42, sState.cloudRadiusM);
        sr.chaffMat.opacity = Math.max(0, (1 - sState.cloudProgress01) * 0.46);
        sr.dustCooldown = Math.max(0, sr.dustCooldown - dt);
        if (sr.dustCooldown <= 0) {
          sr.dustCooldown = 0.35;
          police.applyDustCloud(sr.pos, sState.cloudRadiusM, 2.5);
        }
      } else {
        sr.chaffDome.visible = false;
      }
    }

    const bbRigsNow = worldHandle.getBillboardRigs();
    for (let i = 0; i < bbRigsNow.length; i++) {
      const bb = bbRigsNow[i];
      const sm = this.billboardDrops[i];
      if (!sm) continue;
      const bbState = sm.update(dt);
      bb.pivot.rotation.x = -bb.fallSign * bbState.tiltRad;
      if (bbState.crushNow) {
        const dropPos = bb.pos.clone().addScaledVector(bb.fallDir, BILLBOARD_CRUSH_OFFSET_M);
        const dropUp = dropPos.clone().normalize();
        const crushed = police.applyDropCrush(dropPos, BILLBOARD_CRUSH_RADIUS_M, 'billboard', particles);
        const curMult = powerupManager.getScoreMultiplier();
        for (const wreck of crushed) handleCruiserWreck(wreck, curMult);
        particles.emitSparks(dropPos.clone().addScaledVector(dropUp, 1.0), bb.fallDir, dropUp, 16);
        chaseCam.addShake(0.65);
      }
    }

    const cRigsNow = worldHandle.getContainerStackRigs();
    let anyContainerDirty = false;
    for (let i = 0; i < cRigsNow.length; i++) {
      const cr = cRigsNow[i];
      const sm = this.containerRamps[i];
      if (!sm) continue;
      const cState = sm.update(dt);
      if (cState.crushNow) {
        const crushed = police.applyDropCrush(cr.pos, CONTAINER_STACK_CRUSH_RADIUS_M, 'container', particles);
        const curMult = powerupManager.getScoreMultiplier();
        for (const wreck of crushed) handleCruiserWreck(wreck, curMult);
        chaseCam.addShake(0.75);
      }
      const needUpdate = cState.phase === 'dropping' || (cState.phase === 'ramp' && !this.containerDirtyLast[i]);
      if (needUpdate) {
        const p = cState.progress01;
        const ease = p * p;
        const baseM = surfaceTransformMatrix(cr.lat, cr.lon, cr.heading, 0);
        this.tmpPos.set(0, 1.22, 4.8 * p);
        this.tmpEuler.set(1.42 * ease, 0, 0);
        this.tmpQuat.setFromEuler(this.tmpEuler);
        this.tmpMatA.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        this.tmpMatB.multiplyMatrices(baseM, this.tmpMatA);
        cr.mesh.setMatrixAt(cr.bottomIdx, this.tmpMatB);

        this.tmpPos.set(0, 3.68 + (1.42 - 3.68) * ease, 0);
        this.tmpEuler.set(0, 0, cr.tiltSign * 0.28 * ease);
        this.tmpQuat.setFromEuler(this.tmpEuler);
        this.tmpMatA.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        this.tmpMatB.multiplyMatrices(baseM, this.tmpMatA);
        cr.mesh.setMatrixAt(cr.topIdx, this.tmpMatB);

        anyContainerDirty = true;
        if (cState.phase === 'ramp') this.containerDirtyLast[i] = true;
      }
    }
    if (anyContainerDirty && cRigsNow.length > 0) {
      cRigsNow[0].mesh.instanceMatrix.needsUpdate = true;
    }

    // Periodically slow/fishtail pursuing cruisers crossing collapsed landmark rubble zones
    this.rubbleTrapTimer -= dt;
    if (this.rubbleTrapTimer <= 0) {
      this.rubbleTrapTimer = 0.25;
      if (canopyRigNow && canopyState.collapseProgress01 >= 0.85) {
        police.applyRubbleTrap(canopyRigNow.pos, 8.5, 1.35, particles);
      }
      if (wtRigNow && wtState.phase === 'fallen') {
        this.tmpTrapPos.copy(wtRigNow.pos).addScaledVector(wtRigNow.fallDir, 6.0);
        police.applyRubbleTrap(this.tmpTrapPos, 7.5, 1.35, particles);
      }
      if (lhRigNow && lhState.phase === 'fallen') {
        this.tmpTrapPos.copy(lhRigNow.pos).addScaledVector(lhRigNow.fallDir, 6.5);
        police.applyRubbleTrap(this.tmpTrapPos, 7.0, 1.35, particles);
      }
      for (let i = 0; i < bbRigsNow.length; i++) {
        if (this.billboardDrops[i]?.getState().phase !== 'fallen') continue;
        this.tmpTrapPos.copy(bbRigsNow[i].pos).addScaledVector(bbRigsNow[i].fallDir, 4.8);
        police.applyRubbleTrap(this.tmpTrapPos, 6.5, 1.25, particles);
      }
      for (let i = 0; i < cRigsNow.length; i++) {
        if (this.containerRamps[i]?.getState().phase !== 'ramp') continue;
        police.applyRubbleTrap(cRigsNow[i].pos, 5.5, 1.25, particles);
      }
    }

    return slowMoScale;
  }

  getSetpiecesState() {
    return {
      bridge: this.bridgeGantryCollapse.getState(),
      lighthouse: this.lighthouseCollapse.getState(),
      silos: this.siloBursts.map((s) => s.getState()),
      billboards: this.billboardDrops.map((b) => b.getState()),
      containers: this.containerRamps.map((c) => c.getState()),
      chopperDazzled: this.deps.chopper.isDazzled(),
    };
  }
}
