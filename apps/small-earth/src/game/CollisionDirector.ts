import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { SceneRenderer } from '../render/SceneRenderer';
import type { ParticleSystem } from '@sorry-truck/shared/render/ParticleSystem';
import type { SkidMarkRibbon } from '../render/SkidMarkRibbon';
import type { ChaseCamera } from '../render/ChaseCamera';
import type { DuskLightPools } from '../render/DuskLightPools';
import type { JuiceOverlay } from '../render/JuiceOverlay';
import type { WorldUpdateHandle } from '../world/DistrictSpawner';
import type { PropHitEvent, PropPhysicsPool } from '../world/PropPhysicsPool';
import type { PowerupSystem } from '../world/PowerupSystem';
import type { HighwayGuardrails } from '../world/HighwayGuardrails';
import type { BreakableDebrisPool } from '../world/BreakableDebrisPool';
import type { BuildingCollider, BuildingDestructionEvent } from '../world/BuildingArchitect';
import { sampleRoadAtUnit } from '../world/RoadNetwork';
import { evaluateDirectionalRamp } from '../world/RampPhysics';
import {
  evaluateAirSlam,
  evaluateChopperSwat,
  evaluateRooftopShear,
} from '../world/MidairCollisionSystem';
import type { BystanderCrowd } from '../entities/BystanderCrowd';
import type { SorryTruck } from '../entities/SorryTruck';
import type { PoliceDirector, CruiserWreckCause } from '../entities/PoliceDirector';
import { LOG_HIT_RADIUS_M, type RollingLogPool } from '../entities/RollingLogPool';
import type { LoggingTrailer } from '../entities/LoggingTrailer';
import type { CivilianTraffic } from '../entities/CivilianTraffic';
import type { NewsChopper } from '../entities/NewsChopper';
import type { GameState } from '../core/GameState';
import { computePoliceHeat, type PoliceHeatTier, type PoliceUnitType } from '../core/PoliceEscalation';
import type { JobFormManager } from '../core/JobFormManager';
import type { HighlightRecorder } from '../core/HighlightRecorder';
import type { TruckDamageModel } from '../core/TruckDamageModel';
import type { InputManager } from '@sorry-truck/shared/input/InputManager';
import type { MissionDirector, MissionEventType } from '../core/MissionDirector';
import type { PowerupManager, PowerupType } from '../core/PowerupManager';
import { triggerHaptic, type StuntTracker } from '../core/StuntTracker';
import { getRigFlavor, getStuntTrickLabel } from '@sorry-truck/shared/flavor/VariantFlavor';
import type { WeatherDirector } from '../core/WeatherDirector';
import type { AudioEngine } from '@sorry-truck/shared/audio/AudioEngine';
import type { HudOverlay } from '../ui/HudOverlay';
import type { NewsTicker } from '../ui/NewsTicker';
import type { LeaderboardModal } from '../ui/LeaderboardModal';
import type { PhotoMode } from '../ui/PhotoMode';
import type { SetpieceController } from './SetpieceController';

function getSpinTierColor(tier: number): string {
  if (tier === 1) return '#38bdf8';
  if (tier === 2) return '#39ff14';
  if (tier === 3) return '#a3e635';
  if (tier === 4) return '#facc15';
  return '#ff2bd6';
}

export interface CollisionDirectorDeps {
  world: RAPIER.World;
  renderer: SceneRenderer;
  particles: ParticleSystem;
  skidMarks: SkidMarkRibbon;
  chaseCam: ChaseCamera;
  duskPools: DuskLightPools;
  juice: JuiceOverlay;
  newsTicker: NewsTicker;
  worldHandle: WorldUpdateHandle;
  buildings: BuildingCollider[];
  props: PropPhysicsPool;
  powerupSystem: PowerupSystem;
  guardrails: HighwayGuardrails;
  breakableDebris: BreakableDebrisPool;
  bystanders: BystanderCrowd;
  truck: SorryTruck;
  police: PoliceDirector;
  traffic: CivilianTraffic;
  chopper: NewsChopper;
  rollingLogs: RollingLogPool;
  loggingTrailer: LoggingTrailer;
  truckDamage: TruckDamageModel;
  jobForms: JobFormManager;
  highlightRecorder: HighlightRecorder;
  missions: MissionDirector;
  powerupManager: PowerupManager;
  stuntTracker: StuntTracker;
  weatherDirector: WeatherDirector;
  state: GameState;
  input: InputManager;
  audio: AudioEngine;
  hud: HudOverlay;
  modal: LeaderboardModal;
  photoMode: PhotoMode;
  onTriggerBusted: () => void;
  onStartNewRun: () => Promise<void>;
  onToggleMute: () => boolean;
}

/**
 * Orchestrates fixed-step gameplay collisions, damage, demolition, utility-pole
 * chain arcs, midair stunts, trailer physics, police pursuit, and highlight recording.
 */
export class CollisionDirector {
  private readonly deps: CollisionDirectorDeps;
  private setpieces: SetpieceController | null = null;

  private impactFlash = 0;
  private bustedBlend = 0;
  private hitStopTimer = 0;
  private skidTimer = 0;
  private prevBareRims = false;
  private prevWantedStars = 0;
  private prevPoliceHeatTier: PoliceHeatTier = 0;
  private priorityHeadlineHoldTimer = 0;
  private initialBestScore = Number(localStorage.getItem('sorry_truck_pb') || '0') || 0;
  private newRecordAnnounced = false;
  private hornCooldown = 0;
  private airborneTimer = 0;
  private peakAirAlt = 0;
  private recentApologyBurstTimer = 0;
  private readonly recentShearIds = new Set<number>();
  private lastJawOpen = 0;
  private lastNearbyPoliceCount = 0;
  private activeSlowMoScale = 1.0;
  private lastDriftRoll = 0;
  private gasPumpsExploded = 0;
  private manualDamageOverride = false;
  private trailerSmokeTimer = 0;
  private lastTrailerWhip01 = 0;
  private lastOnGrass = false;
  private recentClibbinsSec = 0;
  private lastDamagingUnitType: PoliceUnitType | null = null;

  private readonly zeroVel = new THREE.Vector3();
  private readonly tmpUpNow = new THREE.Vector3();
  private readonly tmpRightNow = new THREE.Vector3();
  private readonly tmpSkidPos = new THREE.Vector3();
  private readonly tmpChopperPos = new THREE.Vector3();
  private readonly tmpWheelPos = new THREE.Vector3();
  private readonly tmpNegFwd = new THREE.Vector3();
  private readonly tmpTrailerCenter = new THREE.Vector3();
  private readonly tmpTrailerTail = new THREE.Vector3();
  private readonly tmpTrailerFwd = new THREE.Vector3();
  private readonly noopTreeHit = () => {};

  constructor(deps: CollisionDirectorDeps) {
    this.deps = deps;
  }

  setSetpieces(setpieces: SetpieceController): void {
    this.setpieces = setpieces;
  }

  getImpactFlash(): number {
    return this.impactFlash;
  }

  setImpactFlash(val: number): void {
    this.impactFlash = Math.max(this.impactFlash, val);
  }

  getBustedBlend(): number {
    return this.bustedBlend;
  }

  getHitStopTimer(): number {
    return this.hitStopTimer;
  }

  setHitStopTimer(val: number): void {
    this.hitStopTimer = Math.max(this.hitStopTimer, val);
  }

  tickHitStop(dt: number): void {
    this.hitStopTimer = Math.max(0, this.hitStopTimer - dt);
  }

  holdPriorityHeadline(sec: number): void {
    this.priorityHeadlineHoldTimer = Math.max(this.priorityHeadlineHoldTimer, sec);
  }

  getPrevWantedStars(): number {
    return this.prevWantedStars;
  }

  setPrevWantedStars(val: number): void {
    this.prevWantedStars = val;
  }

  getPeakAirAlt(): number {
    return this.peakAirAlt;
  }

  setPeakAirAlt(val: number): void {
    this.peakAirAlt = val;
  }

  setManualDamageOverride(val: boolean): void {
    this.manualDamageOverride = val;
  }

  setLastJawOpen(val: number): void {
    this.lastJawOpen = val;
  }

  getLastDriftRoll(): number {
    return this.lastDriftRoll;
  }

  setLastDriftRoll(val: number): void {
    this.lastDriftRoll = val;
  }

  getActiveSlowMoScale(): number {
    return this.activeSlowMoScale;
  }

  getBustTelemetry(): {
    onGrass: boolean;
    recentClibbinsSec: number;
    lastDamagingUnitType: PoliceUnitType | null;
  } {
    return {
      onGrass: this.lastOnGrass,
      recentClibbinsSec: this.recentClibbinsSec,
      lastDamagingUnitType: this.lastDamagingUnitType,
    };
  }

  setActiveSlowMoScale(val: number): void {
    this.activeSlowMoScale = val;
  }

  resetPerRun(): void {
    this.bustedBlend = 0;
    this.impactFlash = 0;
    this.hitStopTimer = 0;
    this.skidTimer = 0;
    this.prevBareRims = false;
    this.prevWantedStars = 0;
    this.prevPoliceHeatTier = 0;
    this.priorityHeadlineHoldTimer = 0;
    this.initialBestScore = Number(localStorage.getItem('sorry_truck_pb') || '0') || 0;
    this.newRecordAnnounced = false;
    this.hornCooldown = 0;
    this.airborneTimer = 0;
    this.peakAirAlt = 0;
    this.recentApologyBurstTimer = 0;
    this.recentShearIds.clear();
    this.lastJawOpen = 0;
    this.lastNearbyPoliceCount = 0;
    this.activeSlowMoScale = 1.0;
    this.lastDriftRoll = 0;
    this.gasPumpsExploded = 0;
    this.manualDamageOverride = false;
    this.trailerSmokeTimer = 0;
    this.lastTrailerWhip01 = 0;
    this.lastOnGrass = false;
    this.recentClibbinsSec = 0;
    this.lastDamagingUnitType = null;
  }

  recordMissionEvent = (eventType: MissionEventType, amount = 1): void => {
    const { missions, state, truck, audio, newsTicker, juice } = this.deps;
    const mc = missions.recordEvent(eventType, amount);
    if (!mc) return;
    const bonus = state.registerMissionComplete(mc.rewardDollars);
    const pPos = truck.getPosition();
    const pUp = pPos.clone().normalize();
    audio.playMissionComplete();
    triggerHaptic([30, 20, 45, 20, 70]);
    newsTicker.pushEvent('powerup', missions.getCompletedCount(), mc.headline);
    this.priorityHeadlineHoldTimer = 3.0;
    juice.spawnPopup(
      pPos.clone().addScaledVector(pUp, 5.2),
      `+$${bonus.toLocaleString()} ${mc.completedTitle}`,
      '#facc15',
    );
  };

  triggerTrailerShatter = (upVec: THREE.Vector3): void => {
    const {
      loggingTrailer,
      truck,
      particles,
      rollingLogs,
      breakableDebris,
      audio,
      chaseCam,
      jobForms,
      state,
      hud,
      highlightRecorder,
      newsTicker,
    } = this.deps;
    const shatterCenter = loggingTrailer.getCenterPosition(new THREE.Vector3());
    const shatterTail = loggingTrailer.getTailPosition(new THREE.Vector3());
    const shatterFwd = loggingTrailer.getForward(new THREE.Vector3());
    const trRight = new THREE.Vector3().crossVectors(shatterFwd, upVec);
    if (trRight.lengthSq() < 1e-4) trRight.set(1, 0, 0);
    else trRight.normalize();
    const truckVelNow = truck.getVelocity();

    particles.emitExplosion(shatterCenter.clone().addScaledVector(upVec, 1.0), upVec);
    particles.emitSparks(
      shatterTail.clone().addScaledVector(upVec, 1.0),
      shatterFwd.clone().negate(),
      upVec,
      22,
    );
    // Shed 3 heavy timber logs fanning outward across the highway
    rollingLogs.dropLogFromPoint(shatterTail, shatterFwd, truckVelNow, true, 1.25);
    rollingLogs.dropLogFromPoint(
      shatterCenter.clone().addScaledVector(trRight, -1.6),
      shatterFwd,
      truckVelNow,
      true,
      1.25,
    );
    rollingLogs.dropLogFromPoint(
      shatterCenter.clone().addScaledVector(trRight, 1.6),
      shatterFwd,
      truckVelNow,
      true,
      1.25,
    );

    breakableDebris.burst(shatterCenter.clone().addScaledVector(upVec, 1.1), upVec, 18, {
      palette: [0x20242c, 0x5c381e, 0xb9884e, 0xcf1e24, 0xfacc15],
      speedMin: 8,
      speedMax: 21,
      scaleMin: 0.25,
      scaleMax: 0.65,
      inheritVel: truckVelNow.clone().multiplyScalar(0.5),
    });

    audio.playBuildingCollapse();
    audio.playLogDrop();
    this.hitStopTimer = Math.max(this.hitStopTimer, 0.055);
    chaseCam.addShake(0.95);
    this.impactFlash = Math.max(this.impactFlash, 0.8);

    const treesNow = state.getSnapshot().treesFelled;
    const resetJf = jobForms.onTrailerDestroyed(treesNow);
    loggingTrailer.triggerDetachWreck(truckVelNow);
    this.lastTrailerWhip01 = 0;
    truck.setJobForm(resetJf.activeForm, resetJf.activeTier);
    state.setComboWindowMultiplier(jobForms.getComboWindowMultiplier());
    hud.setJobForm(
      resetJf.def,
      resetJf.activeTier,
      resetJf.progressHint,
      resetJf.unlockedForms.length,
    );
    highlightRecorder.recordEvent('trailer_shatter', 'TRAILER SHATTER!!');
    state.showBanner('HITCH SNAPPED! FELL 10 TREES FOR NEW TRAILER!');
    newsTicker.pushEvent('tree', treesNow, 'TIMBER BOSS HITCH SNAPPED! TRAILER TUMBLES FREE!');
    this.priorityHeadlineHoldTimer = 3.2;
  };

  handleTrailerDamage = (
    amount: number,
  ): { shattered: boolean; hp: number; maxHp: number; attached: boolean } => {
    const { loggingTrailer, truck, jobForms, hud } = this.deps;
    if (!loggingTrailer.isAttached()) {
      return {
        shattered: false,
        hp: loggingTrailer.getHealth(),
        maxHp: loggingTrailer.getState().maxHp,
        attached: false,
      };
    }
    const shattered = loggingTrailer.applyDamage(amount, true);
    if (shattered) {
      this.triggerTrailerShatter(truck.getPosition().clone().normalize());
    } else {
      const jfState = jobForms.getState();
      const hintText =
        jobForms.isTimberBossActive() && loggingTrailer.isAttached()
          ? `TRAILER ${Math.round(loggingTrailer.getHealth())}% · WHIP`
          : jfState.progressHint;
      hud.setJobForm(jfState.def, jfState.activeTier, hintText, jfState.unlockedForms.length);
    }
    const trSt = loggingTrailer.getState();
    return { shattered, hp: trSt.hp, maxHp: trSt.maxHp, attached: trSt.attached };
  };

  activatePowerup = (type: PowerupType): void => {
    const { powerupManager, truck, audio, state, truckDamage, loggingTrailer, particles, juice, newsTicker } =
      this.deps;
    const def = powerupManager.activate(type);
    const pPos = truck.getPosition();
    const pUp = pPos.clone().normalize();
    audio.playPowerupPickup(type);
    triggerHaptic(type === 'instant_repair' ? [25, 20, 45] : [35, 20, 50]);
    if (type === 'instant_repair') {
      state.repairRig(def.instantHealPct > 0 ? def.instantHealPct : 15);
      truckDamage.startPitStopRepair(false);
      if (loggingTrailer.isAttached()) loggingTrailer.repairFull();
      audio.playPitStopWrench();
      particles.emitRepairBurst(pPos, pUp);
    }
    juice.spawnPopup(
      pPos.clone().addScaledVector(pUp, 4.6),
      powerupManager.getPickupPopup(type),
      def.color,
    );
    newsTicker.pushEvent('powerup', undefined, powerupManager.getPickupHeadline(type));
    this.recordMissionEvent('powerup_grab', 1);
  };

  handleBuildingDestruction = (
    ev: BuildingDestructionEvent,
    impactSpeed: number,
    scoreMult: number,
  ): void => {
    const { state, audio, particles, bystanders, juice, newsTicker, highlightRecorder, chaseCam, truck } =
      this.deps;
    const { awarded, combo } = state.registerSmash(ev.dollars, ev.label, scoreMult);
    state.registerBuildingSmashed();
    const isCollapse = ev.demolished || ev.stage === 3;
    if (isCollapse) {
      audio.playBuildingCollapse();
      audio.notifyMusicCollision('demolition', combo);
      triggerHaptic([95, 40, 120, 40, 95]);
      // Massive multi-burst concrete dust plume + fireball embers + sparks
      particles.emitExplosion(ev.pos, ev.up);
      const refRight = new THREE.Vector3(0, 1, 0).cross(ev.up);
      if (refRight.lengthSq() < 0.01) refRight.set(1, 0, 0).cross(ev.up);
      refRight.normalize();
      const refFwd = ev.up.clone().cross(refRight).normalize();
      for (let bi = 0; bi < 6; bi++) {
        const ang = (bi / 6) * Math.PI * 2;
        const plumePos = ev.pos
          .clone()
          .addScaledVector(refRight, Math.cos(ang) * 3.8)
          .addScaledVector(refFwd, Math.sin(ang) * 3.8)
          .addScaledVector(ev.up, 1.2 + (bi % 2) * 1.4);
        particles.emitExhaustSmoke(plumePos, ev.up, false);
        particles.emitExhaustSmoke(plumePos, ev.up, true);
      }
      particles.emitExplosion(ev.pos.clone().addScaledVector(ev.up, 2.8), ev.up);
      particles.emitSparks(ev.pos, ev.up, ev.up, 18);
      bystanders.scatterFrom(ev.pos, 42);
      juice.spawnPopup(
        ev.pos.clone().addScaledVector(ev.up, 6.2),
        `+$${awarded.toLocaleString()} ${ev.label}`,
        '#ff5a12',
      );
      newsTicker.pushEvent('building', state.getSnapshot().buildingsSmashed, ev.headline);
      this.priorityHeadlineHoldTimer = 3.0;
      if (state.getSnapshot().buildingsSmashed >= 3 && state.getSnapshot().buildingsSmashed % 3 === 0) {
        state.showBanner('DEMOLITION STREAK!');
      }
      this.recordMissionEvent('demolish_buildings', 1);
      highlightRecorder.recordEvent('demolition', ev.label);
      chaseCam.addShake(1.75);
      this.impactFlash = 1.0;
      this.hitStopTimer = Math.max(this.hitStopTimer, 0.18);
      truck.triggerWince(1.0);
    } else {
      audio.playSmashSfx('building_smash');
      audio.notifyMusicCollision('heavy', combo);
      triggerHaptic([45, 25, 45]);
      particles.emitExhaustSmoke(ev.pos, ev.up, false);
      particles.emitSparks(ev.pos, ev.up, ev.up, 10);
      juice.spawnPopup(
        ev.pos.clone().addScaledVector(ev.up, 3.8),
        `+$${awarded.toLocaleString()} ${ev.label}`,
        '#facc15',
      );
      newsTicker.pushEvent('building', state.getSnapshot().buildingsSmashed, ev.headline);
      chaseCam.addShake(Math.min(1.15, 0.55 + impactSpeed / 26));
      this.impactFlash = Math.max(this.impactFlash, Math.min(1.0, 0.55 + impactSpeed / 28));
      this.hitStopTimer = Math.max(this.hitStopTimer, 0.032);
      truck.triggerWince(Math.min(1.0, 0.6 + impactSpeed / 22));
    }
  };

  handleCruiserWreck = (
    wreck: { pos: THREE.Vector3; up: THREE.Vector3; label: string; dollars: number; cause: CruiserWreckCause },
    scoreMult: number,
  ): void => {
    const { state, audio, juice, newsTicker, highlightRecorder, chaseCam, truck } = this.deps;
    state.registerCopWrecked();
    const { awarded, combo } = state.registerSmash(wreck.dollars, wreck.label, scoreMult);
    audio.playSmashSfx('gas_pump');
    audio.notifyMusicCollision('heavy', combo);
    triggerHaptic(55);
    audio.playApology(state.getVocalTier(), false);
    const accentColor =
      wreck.cause === 'flood'
        ? '#38bdf8'
        : wreck.cause === 'beacon'
          ? '#fef08a'
          : wreck.cause === 'gantry' || wreck.cause === 'billboard'
            ? '#4ade80'
            : wreck.cause === 'airslam'
              ? '#facc15'
              : '#fb923c';
    juice.spawnPopup(
      wreck.pos.clone().addScaledVector(wreck.up, 3.4),
      `+$${awarded.toLocaleString()} ${wreck.label}`,
      accentColor,
    );
    const headline =
      wreck.cause === 'spike'
        ? 'DEPUTY RUNS OVER OWN SPIKE STRIP!'
        : wreck.cause === 'building'
          ? 'CRUISER WRAPPED AROUND BUILDING!'
          : wreck.cause === 'flood'
            ? 'SHERIFF FLEET WASHED DOWNTOWN!'
            : wreck.cause === 'gantry'
              ? 'CRUISER CRUSHED BY BIG OPE BRIDGE SIGN!'
              : wreck.cause === 'billboard'
                ? 'HIGHWAY BILLBOARD FLATTENS PURSUER!'
                : wreck.cause === 'beacon'
                  ? 'LIGHTHOUSE FRESNEL BLINDS SQUAD CAR!'
                  : wreck.cause === 'container'
                    ? 'WHARF CONTAINER DROPS ON CRUISER!'
                    : wreck.cause === 'log'
                      ? 'TIMBER HAULER LOGS SPIN OUT DEPUTY!'
                      : wreck.cause === 'airslam'
                        ? 'AIRBORNE SEMI SLAMS PURSUIT SQUAD!'
                        : 'SHERIFF CRUISER COMPLETELY TOTALED!';
    newsTicker.pushEvent('cruiser', undefined, headline);
    highlightRecorder.recordEvent('cop_wreck', wreck.label);
    this.priorityHeadlineHoldTimer = Math.max(this.priorityHeadlineHoldTimer, 2.6);
    chaseCam.addShake(0.95);
    this.impactFlash = Math.max(this.impactFlash, 0.75);
    this.hitStopTimer = Math.max(this.hitStopTimer, 0.045);
    truck.triggerWince(0.85);
  };

  handleRampBackHit = (launchDir: THREE.Vector3, speed: number, upVec: THREE.Vector3): void => {
    const { truck, particles, audio, chaseCam } = this.deps;
    truck.applyExternalShove(
      launchDir.clone().multiplyScalar(-Math.min(16, speed * 0.55)),
      speed,
    );
    particles.emitSparks(
      truck.getPosition().clone().addScaledVector(upVec, 0.9),
      launchDir.clone().negate(),
      upVec,
      8,
    );
    audio.playSmashSfx('traffic');
    truck.triggerWince(0.45);
    chaseCam.addShake(0.35);
  };

  handleChopperSwat = (label: string, headline: string, dollars: number, scoreMult: number): void => {
    const { chopper, state, audio, particles, breakableDebris, highlightRecorder, newsTicker, juice, chaseCam, truck } =
      this.deps;
    const chPos = chopper.getWorldPosition(new THREE.Vector3());
    const chUp = chPos.clone().normalize();
    chopper.swat(8.5);
    const { awarded, combo } = state.registerSmash(dollars, label, scoreMult);
    audio.playBuildingCollapse();
    audio.notifyMusicCollision('demolition', combo);
    audio.notifyChopperSwat();
    particles.emitExplosion(chPos, chUp);
    particles.emitSparks(chPos, chUp, chUp, 20);
    breakableDebris.burst(chPos, chUp, 26, {
      palette: [0xf4f1e8, 0xd91e26, 0x1e2530, 0xfacc15],
      speedMin: 9,
      speedMax: 24,
      scaleMin: 0.35,
      scaleMax: 0.95,
    });
    highlightRecorder.recordEvent('chopper_swat', label);
    state.showBanner('CHOPPER SWATTED!');
    newsTicker.pushEvent('powerup', undefined, headline);
    this.priorityHeadlineHoldTimer = 3.2;
    juice.spawnPopup(
      chPos.clone().addScaledVector(chUp, 3.0),
      `+$${awarded.toLocaleString()} ${label}`,
      '#facc15',
    );
    chaseCam.addShake(1.65);
    this.impactFlash = 1.0;
    this.hitStopTimer = Math.max(this.hitStopTimer, 0.08);
    truck.triggerWince(1.0);
    triggerHaptic([85, 35, 110]);
  };

  handleUtilityPoleSnap = (
    ev: { pos: THREE.Vector3; up: THREE.Vector3; dollars: number; label: string },
    scoreMult: number,
  ): void => {
    const { state, audio, particles, truck, duskPools, breakableDebris, highlightRecorder, bystanders, traffic, props, juice, chaseCam } =
      this.deps;
    const { awarded, combo } = state.registerSmash(ev.dollars, ev.label, scoreMult);
    audio.playGuardrailSplinter();
    audio.notifyMusicCollision('medium', combo);
    const arcOrigin = ev.pos.clone().addScaledVector(ev.up, 2.2);
    particles.emitSparks(arcOrigin, truck.getForward().negate(), ev.up, 12);
    particles.emitElectricArc(arcOrigin, ev.up, 16);
    duskPools.triggerLocalBlackout(ev.pos, 34, 3.8);
    breakableDebris.burst(ev.pos.clone().addScaledVector(ev.up, 2.6), ev.up, 12, {
      palette: [0x5f422b, 0x4f3623, 0x38bdf8, 0xfef08a],
      inheritVel: truck.getVelocity(),
    });
    highlightRecorder.recordEvent('pole_snap', ev.label);
    bystanders.scatterFrom(ev.pos, 26, true);
    traffic.panicSwerveFrom(ev.pos, 24);
    props.triggerBlast(
      ev.pos,
      9.5,
      16,
      (pEv) => this.handlePropSmashEvent(pEv, scoreMult),
      'POLE ARC CHAIN!',
      1,
    );
    juice.spawnPopup(
      ev.pos.clone().addScaledVector(ev.up, 3.8),
      `+$${awarded.toLocaleString()} ${ev.label}`,
      '#38bdf8',
    );
    chaseCam.addShake(0.45);
    this.impactFlash = Math.max(this.impactFlash, 0.35);
    triggerHaptic(28);
  };

  handlePropSmashEvent = (ev: PropHitEvent, scoreMult: number): void => {
    const { state, audio, breakableDebris, highlightRecorder, juice, truck, particles, newsTicker, chaseCam, bystanders, traffic } =
      this.deps;
    const { awarded, combo } = state.registerSmash(ev.dollars, ev.label, scoreMult);
    audio.playSmashSfx(ev.kind);
    if (ev.dominoChain) {
      breakableDebris.burst(ev.position, ev.up, 6, {
        palette: [0xfacc15, 0xfb923c, 0x94a3b8],
        speedMin: 6,
        speedMax: 15,
      });
      highlightRecorder.recordEvent('domino', 'DOMINO CHAIN!');
      juice.spawnPopup(
        ev.position.clone().addScaledVector(ev.up, 3.0),
        `DOMINO! +$${awarded.toLocaleString()}`,
        '#facc15',
      );
      return;
    }
    if (ev.kind === 'sign' || ev.kind === 'bench' || ev.kind === 'stall' || ev.kind === 'mailbox') {
      breakableDebris.burst(ev.position, ev.up, ev.kind === 'sign' ? 10 : 5, {
        palette: ev.kind === 'sign' ? [0xfacc15, 0xd91e26, 0x64748b] : [0x7c5332, 0xf1ece1, 0x475569],
        inheritVel: truck.getVelocity(),
      });
    }
    if (ev.kind === 'gaspump') {
      this.gasPumpsExploded += 1;
      audio.notifyMusicCollision('heavy', combo);
      particles.emitExplosion(ev.position, ev.up);
      breakableDebris.burst(ev.position, ev.up, 14, {
        palette: [0xd92525, 0xfacc15, 0x1e293b],
      });
      highlightRecorder.recordEvent('gas_pump', 'GAS STATION BOOM!');
      juice.spawnPopup(
        ev.position.clone().addScaledVector(ev.up, 3.8),
        `BOOM! +$${awarded.toLocaleString()}`,
        '#ff5a12',
      );
      newsTicker.pushEvent('gaspump');
      chaseCam.addShake(1.25);
      this.impactFlash = 1.0;
      this.hitStopTimer = Math.max(this.hitStopTimer, 0.05);
      truck.triggerWince(1.0);
      triggerHaptic([70, 30, 70]);
      bystanders.scatterFrom(ev.position, 34, true);
      traffic.panicSwerveFrom(ev.position, 30);
      audio.playApology(state.getVocalTier(), false);

      this.setpieces?.notifyCanopyPumpExploded(ev.position, combo, scoreMult);
    } else if (ev.kind === 'hydrant') {
      audio.notifyMusicCollision('light', combo);
      particles.emitWaterGeyser(ev.position, ev.up);
      juice.spawnPopup(
        ev.position.clone().addScaledVector(ev.up, 2.8),
        `+$${awarded.toLocaleString()}`,
        '#38bdf8',
      );
      chaseCam.addShake(0.35);
      truck.triggerWince(0.45);
    } else {
      audio.notifyMusicCollision('light', combo);
      particles.emitSparks(ev.position, truck.getForward().negate(), ev.up, 5);
      juice.spawnPopup(
        ev.position.clone().addScaledVector(ev.up, 2.4),
        `+$${awarded.toLocaleString()}`,
        '#facc15',
      );
      chaseCam.addShake(0.2);
      this.impactFlash = Math.max(this.impactFlash, 0.22);
    }
  };

  stepFixed = (dt: number, elapsedSec: number): void => {
    const {
      world,
      renderer,
      particles,
      skidMarks,
      chaseCam,
      juice,
      newsTicker,
      worldHandle,
      buildings,
      props,
      powerupSystem,
      guardrails,
      breakableDebris,
      bystanders,
      truck,
      police,
      traffic,
      chopper,
      rollingLogs,
      loggingTrailer,
      truckDamage,
      jobForms,
      highlightRecorder,
      missions,
      powerupManager,
      stuntTracker,
      weatherDirector,
      state,
      input,
      audio,
      hud,
      modal,
      photoMode,
      onTriggerBusted,
      onStartNewRun,
      onToggleMute,
    } = this.deps;

    const snap = state.getSnapshot();

    if (input.consumePhotoToggle() && !modal.isAnyOpen() && snap.phase !== 'title') {
      photoMode.toggle();
    }
    if (photoMode.isActive()) {
      input.consumeApologize();
      input.consumeHorn();
      input.consumeCameraCycle();
      input.consumeRestart();
      input.consumeStartKey();
      return;
    }

    if (input.consumeCameraCycle()) {
      hud.setCameraLabel(chaseCam.cycleMode());
    }
    if (input.consumeMute()) {
      onToggleMute();
    }
    if (input.consumeRestart() && snap.phase !== 'title' && !modal.isAnyOpen()) {
      void onStartNewRun();
      return;
    }

    if (snap.phase === 'title') {
      if (input.consumeStartKey() && !modal.isAnyOpen()) {
        input.consumeApologize();
        input.consumeHorn();
        void onStartNewRun();
        return;
      }
      input.consumeApologize();
      input.consumeHorn();
      newsTicker.setVisible(false);
      // Gently cruise the hero skull truck around the glowing Small Earth with 2 sheriff SUVs trailing behind!
      truck.update(dt, { throttle: 0.52, steer: 0.08, drift: false }, buildings, particles, 1.0);
      const titlePos = truck.getPosition();
      police.updateTitleDemo(dt, titlePos, truck.getForward());
      chopper.update(dt, titlePos, truck.getForward(), 0, false, elapsedSec);
      bystanders.update(dt, titlePos, elapsedSec);
      worldHandle.treeForest.update(dt, titlePos, this.zeroVel, truck.getAltitude(), this.noopTreeHit);
      worldHandle.buildingArchitect.update(dt, titlePos);
      props.updateVisibilityOnly(titlePos);
      worldHandle.updateAnimatedProps(elapsedSec);
      powerupSystem.update(dt, titlePos, 0);
      world.step();
      this.tmpUpNow.copy(titlePos).normalize();
      particles.updateSleet(dt, titlePos, this.tmpUpNow, truck.getForward());
      particles.update(dt, window.innerHeight * renderer.renderer.getPixelRatio());
      return;
    }

    const isBusted = snap.phase === 'busted';
    const drive = isBusted ? { throttle: 0, steer: 0, drift: false } : input.sampleDrive();
    if (this.hornCooldown > 0) this.hornCooldown = Math.max(0, this.hornCooldown - dt);
    if (!isBusted) {
      powerupManager.update(dt);
      missions.update(dt);
    }
    const scoreMult = powerupManager.getScoreMultiplier() * jobForms.getScoreMultiplier();
    const isInvincible = powerupManager.isInvincible();
    const apologyRadiusScale =
      powerupManager.getApologyRadiusScale() * jobForms.getApologyRadiusMultiplier();
    const fuelRunnerActive = jobForms.hasFuelFlameBoost();

    // Auto-pulse shockwave while MEGA APOLOGY!! is active
    if (!isBusted && powerupManager.consumeAutoPulse()) {
      const apPos = truck.getPosition();
      const apUp = apPos.clone().normalize();
      const blueAfterburner = jobForms.hasBlueAfterburner();
      const blastColor = blueAfterburner
        ? 0x38bdf8
        : fuelRunnerActive
          ? 0xff7a12
          : getRigFlavor(truck.getVariant()).shockwaveHex;
      const blastRadius = 26 * apologyRadiusScale;
      truck.triggerApologyVisual(apologyRadiusScale, blastColor);
      particles.emitApologyWave(apPos, apUp, blastRadius, blastColor);
      audio.playShockwaveSfx();
      bystanders.scatterFrom(apPos, 32 * apologyRadiusScale);
      const secondaryOrigin = loggingTrailer.isAttached()
        ? loggingTrailer.getCenterPosition(this.tmpTrailerCenter)
        : undefined;
      const { pushed, spikeDisarmed } = police.applyApologyShockwave(
        apPos,
        blastRadius,
        fuelRunnerActive,
        secondaryOrigin,
        particles,
      );
      if (pushed > 0) {
        chaseCam.addShake(0.38);
        this.recordMissionEvent('apology_blast', pushed);
        highlightRecorder.recordEvent('apology_blast', 'SORRY BLAST!');
      }
      this.recentApologyBurstTimer = 0.45;
      for (let s = 0; s < spikeDisarmed; s++) {
        state.registerSpikeDisarmed(scoreMult);
      }
      juice.spawnPopup(apPos.clone().addScaledVector(apUp, 4.3), 'AUTO SORRY PULSE!', '#39ff14');
    }

    // Handle KeyH Air Horn / Chopper Rev + Wolf Howl
    if (!isBusted && input.consumeHorn() && this.hornCooldown <= 0) {
      this.hornCooldown = 0.55;
      const hornPos = truck.getPosition();
      const hornUp = hornPos.clone().normalize();
      const isPack = truck.getVariant() === 'the-pack';
      state.registerHorn();
      if (isPack) {
        audio.playChopperRevHowl();
        truck.triggerBackfire(particles);
      } else {
        audio.playAirHorn();
      }
      triggerHaptic(22);
      truck.triggerHornBounce();
      bystanders.scatterFrom(hornPos, 38);
      traffic.panicSwerveFrom(hornPos, 28);
      police.applyHornStartle(hornPos, 11);
      newsTicker.pushEvent(
        'horn',
        state.getSnapshot().hornHonks,
        isPack ? getRigFlavor('the-pack').headlineHorn : undefined,
        false,
      );
      juice.spawnPopup(
        hornPos.clone().addScaledVector(hornUp, 4.0),
        isPack ? 'AROOOOO!!' : 'HONK!!',
        isPack ? '#ff8800' : '#facc15',
      );
    }

    // Handle KeyJ cycle unlocked Job Form rig kits
    if (!isBusted && input.consumeJobFormCycle()) {
      const prevForm = jobForms.getActiveForm();
      const nextSt = jobForms.cycleUnlockedForm();
      if (nextSt.activeForm !== prevForm) {
        truck.setJobForm(nextSt.activeForm, nextSt.activeTier);
        state.setComboWindowMultiplier(jobForms.getComboWindowMultiplier());
        loggingTrailer.setAttached(
          jobForms.hasLoggingTrailer(),
          truck.getPosition(),
          truck.getForward(),
          truck.getAltitude(),
        );
        const hintText =
          jobForms.isTimberBossActive() && loggingTrailer.isAttached()
            ? `TRAILER ${Math.round(loggingTrailer.getHealth())}% · WHIP`
            : nextSt.progressHint;
        hud.setJobForm(nextSt.def, nextSt.activeTier, hintText, nextSt.unlockedForms.length);
        audio.playModShopTransform();
        const fPos = truck.getPosition();
        const fUp = fPos.clone().normalize();
        particles.emitSparks(fPos.clone().addScaledVector(fUp, 1.8), fUp, fUp, 14);
        state.showBanner(`${nextSt.def.name}`);
      }
    }

    // Handle SPACE / Touch "I'M SORRRY!" button
    if (!isBusted && input.consumeApologize()) {
      const res = state.triggerApology(powerupManager.getApologyCooldownScale());
      const apPos = truck.getPosition();
      const apUp = apPos.clone().normalize();
      const blueAfterburner = jobForms.hasBlueAfterburner();
      const rigFlavor = getRigFlavor(truck.getVariant());
      const isPack = truck.getVariant() === 'the-pack';
      audio.playApology(res.tier, true);

      if (res.shockwaveFired) {
        const blastColor = blueAfterburner
          ? 0x38bdf8
          : fuelRunnerActive
            ? 0xff7a12
            : rigFlavor.shockwaveHex;
        const blastRadius = 26 * apologyRadiusScale;
        truck.triggerApologyVisual(apologyRadiusScale, blastColor);
        truck.triggerBackfire(particles, fuelRunnerActive, blueAfterburner);
        particles.emitApologyWave(apPos, apUp, blastRadius, blastColor);
        juice.triggerBoostLines(1.0);
        audio.playShockwaveSfx();
        this.recentApologyBurstTimer = 0.45;
        if (blueAfterburner) {
          particles.emitElectricArc(apPos.clone().addScaledVector(apUp, 1.8), apUp, 24);
        }
        const witnesses = bystanders.reactToApology(apPos, 32 * apologyRadiusScale);
        if (witnesses > 0) {
          const witnessBonus = state.registerBonus(witnesses * 500, 'POLITE WITNESS');
          juice.spawnPopup(
            apPos.clone().addScaledVector(apUp, 5.4),
            `+$${witnessBonus.toLocaleString()} POLITE WITNESS!`,
            '#a3e635',
          );
        } else {
          bystanders.scatterFrom(apPos, 32 * apologyRadiusScale);
        }
        const secondaryOrigin = loggingTrailer.isAttached()
          ? loggingTrailer.getCenterPosition(this.tmpTrailerCenter)
          : undefined;
        const { pushed, spikeDisarmed } = police.applyApologyShockwave(
          apPos,
          blastRadius,
          fuelRunnerActive,
          secondaryOrigin,
          particles,
        );
        if (res.politeBonus > 0) {
          juice.spawnPopup(
            apPos.clone().addScaledVector(apUp, 4.4),
            `+$${res.politeBonus.toLocaleString()} POLITE!`,
            '#4ade80',
          );
        } else if (pushed > 0) {
          juice.spawnPopup(
            apPos.clone().addScaledVector(apUp, 4.2),
            isPack ? `AROOO BLAST! x${pushed}` : `SORRY BLAST! x${pushed}`,
            blueAfterburner ? '#7dd3fc' : fuelRunnerActive ? '#fb923c' : isPack ? '#ff9900' : '#f7f3e3',
          );
        } else {
          const pool = rigFlavor.sorryPopupPool;
          const text = pool[Math.floor(Math.random() * pool.length)] ?? "I'M SORRRY!";
          juice.spawnPopup(
            apPos.clone().addScaledVector(apUp, 4.2),
            text,
            isPack ? '#ff9900' : '#f7f3e3',
          );
        }
        if (pushed > 0) {
          chaseCam.addShake(0.48);
          this.impactFlash = Math.max(this.impactFlash, 0.55);
          this.recordMissionEvent('apology_blast', pushed);
        }
        for (let s = 0; s < spikeDisarmed; s++) {
          state.registerSpikeDisarmed(scoreMult);
        }
      } else {
        truck.triggerHornBounce();
        if (res.politeBonus > 0) {
          juice.spawnPopup(
            apPos.clone().addScaledVector(apUp, 4.4),
            `+$${res.politeBonus.toLocaleString()} POLITE!`,
            '#4ade80',
          );
        } else {
          juice.spawnPopup(
            apPos.clone().addScaledVector(apUp, 4.0),
            isPack ? 'AROOO! (RECHARGING)' : 'SORRY! (RECHARGING)',
            '#cbd5e1',
          );
        }
      }
    }

    if (this.recentApologyBurstTimer > 0) {
      this.recentApologyBurstTimer = Math.max(0, this.recentApologyBurstTimer - dt);
    }
    const prevAlt = truck.getAltitude();

    const repairEvents = truckDamage.update(dt);
    if (repairEvents.poppedWheels.length > 0) {
      const wp = new THREE.Vector3();
      const curPos = truck.getPosition();
      const curUp = curPos.clone().normalize();
      for (const wid of repairEvents.poppedWheels) {
        if (truck.getWheelWorldPosition(wid, wp)) {
          particles.emitExhaustSmoke(wp, curUp, false);
        }
      }
    }
    if (repairEvents.snappedLens) {
      state.showBanner('FRESH RUBBER & SHADES!');
    }
    if (!this.manualDamageOverride) {
      truckDamage.syncFromHealth(snap.health / 100, isBusted);
    }
    const dmgSnapNow = truckDamage.getSnapshot();

    let onGrass = false;
    if (!isBusted) {
      const p = this.tmpUpNow.copy(truck.getPosition()).normalize();
      onGrass = !sampleRoadAtUnit(p.x, p.y, p.z).onRoad;
    }
    this.lastOnGrass = onGrass;
    const packOnGrass = truck.getVariant() === 'the-pack' ? onGrass : false;
    const { isDrifting, bareRims, landedBigAir, wheelieCallout, clibbinsTriggered } = truck.update(
      dt,
      drive,
      buildings,
      particles,
      snap.health / 100,
      ({ collider, buildingId, hitPos, tangentPush, impactSpeed }) => {
        let destroyed = false;
        const boostedImpactSpeed = impactSpeed * jobForms.getBuildingImpactBoost();
        const hitDir = truck.getVelocity().lengthSq() > 4 ? truck.getVelocity() : tangentPush.clone().negate();
        const tPosNow = truck.getPosition();
        const tUpNow = tPosNow.clone().normalize();
        const tFwdNow = truck.getForward();
        const tRightNow = new THREE.Vector3().crossVectors(tFwdNow, tUpNow).normalize();
        const hitRel = hitPos.clone().sub(tPosNow);
        const dirRes = truckDamage.applyDirectionalImpact(
          hitRel.dot(tRightNow),
          hitRel.dot(tFwdNow),
          Math.min(1, impactSpeed / 22),
          state.getSnapshot().health / 100,
        );
        if (dirRes.newlyBlownWheels.length > 0) {
          audio.playTireBlowout();
          const wp = new THREE.Vector3();
          for (const wid of dirRes.newlyBlownWheels) {
            if (truck.getWheelWorldPosition(wid, wp)) {
              particles.emitSparks(wp, tFwdNow.clone().negate(), tUpNow, 10);
            }
          }
        }
        if (dirRes.callout) {
          state.showBanner(dirRes.callout);
        }
        if (collider.landmarkKind === 'water_tower') {
          destroyed = this.setpieces?.triggerWaterTowerImpact(boostedImpactSpeed, hitDir, scoreMult, isInvincible) ?? false;
        } else if (collider.landmarkKind === 'bridge_pier') {
          destroyed =
            this.setpieces?.triggerBridgeGantryImpact(
              collider.landmarkId ?? 0,
              boostedImpactSpeed,
              hitDir,
              scoreMult,
              isInvincible,
            ) ?? false;
        } else if (collider.landmarkKind === 'lighthouse') {
          destroyed = this.setpieces?.triggerLighthouseImpact(boostedImpactSpeed, hitDir, scoreMult, isInvincible) ?? false;
        } else if (collider.landmarkKind === 'silo') {
          destroyed =
            this.setpieces?.triggerSiloImpact(
              collider.landmarkId ?? 0,
              boostedImpactSpeed,
              hitDir,
              scoreMult,
              isInvincible,
            ) ?? false;
        } else if (collider.landmarkKind === 'billboard') {
          destroyed =
            this.setpieces?.triggerBillboardImpact(
              collider.landmarkId ?? 0,
              boostedImpactSpeed,
              hitDir,
              scoreMult,
              isInvincible,
            ) ?? false;
        } else if (collider.landmarkKind === 'container_stack') {
          destroyed =
            this.setpieces?.triggerContainerStackImpact(
              collider.landmarkId ?? 0,
              boostedImpactSpeed,
              hitDir,
              scoreMult,
              isInvincible,
            ) ?? false;
        } else if (buildingId !== undefined) {
          const ev = worldHandle.buildingArchitect.registerImpact(
            buildingId,
            hitPos,
            tangentPush,
            boostedImpactSpeed,
          );
          if (ev) {
            destroyed = true;
            this.handleBuildingDestruction(ev, boostedImpactSpeed, scoreMult);
          }
        }
        if (!destroyed) {
          chaseCam.addShake(Math.min(1.0, impactSpeed / 22) * jobForms.getBuildingRecoilScale());
          this.impactFlash = Math.max(this.impactFlash, Math.min(1.0, impactSpeed / 24));
          truck.triggerWince(Math.min(1.0, impactSpeed / 18));
          audio.playSmashSfx('building');
          triggerHaptic(28);
        }
        if (!isInvincible) {
          this.lastDamagingUnitType = null;
          const bustedNow = state.applyDamage(
            impactSpeed * 0.45 * jobForms.getBuildingDamageTakenScale(),
            'BUILDING WALL',
          );
          if (bustedNow) onTriggerBusted();
        }
      },
      undefined,
      {
        speedMultiplier: powerupManager.getSpeedMultiplier(),
        turboEspresso: powerupManager.hasTurboEspresso(),
        chromeInvincible: isInvincible,
        damageState: dmgSnapNow,
      },
      packOnGrass,
    );

    const truckPos = truck.getPosition();
    const truckFwd = truck.getForward();
    const truckVel = truck.getVelocity();
    const truckAlt = truck.getAltitude();
    const upNow = this.tmpUpNow.copy(truckPos).normalize();
    const bustedNow = state.getSnapshot().phase === 'busted';

    if (truckAlt > 0 && !bustedNow) {
      this.airborneTimer += dt;
      this.peakAirAlt = Math.max(this.peakAirAlt, truckAlt);
    } else if (truckAlt <= 0) {
      this.airborneTimer = 0;
    }
    const stuntRes = bustedNow
      ? {
          visualSpinYawRad: 0,
          landingTrick: null,
          milestoneTrick: null,
          spinRateRad: 0,
          airDegrees: 0,
        }
      : stuntTracker.update(dt, {
          airborne: truckAlt > 0,
          steer: drive.steer,
          drift: drive.drift,
          airTime: this.airborneTimer,
        });
    truck.setExtraSpinYaw(stuntRes.visualSpinYawRad);

    if (!isBusted && wheelieCallout) {
      const flavor = getRigFlavor(truck.getVariant());
      juice.spawnPopup(truckPos.clone().addScaledVector(upNow, 4.4), flavor.wheeliePopup, '#ff9900');
    }
    if (!isBusted && clibbinsTriggered) {
      this.recentClibbinsSec = 3.5;
      const flavor = getRigFlavor(truck.getVariant());
      const clibText =
        flavor.clibbinsPopupPool[Math.floor(Math.random() * flavor.clibbinsPopupPool.length)] ??
        'GRASS CLIBBINS!!';
      juice.spawnPopup(truckPos.clone().addScaledVector(upNow, 4.2), clibText, '#84cc16');
    } else if (!isBusted && this.recentClibbinsSec > 0) {
      this.recentClibbinsSec = Math.max(0, this.recentClibbinsSec - dt);
    }

    if (!isBusted && bareRims && !this.prevBareRims) {
      audio.playTireBlowout();
      audio.playVoiceStinger('barerims');
      audio.notifyMusicCollision('heavy', state.getSnapshot().combo);
      highlightRecorder.recordEvent('blowout', 'TIRE BLOWOUT!');
      juice.spawnPopup(truckPos.clone().addScaledVector(upNow, 3.8), 'BLOWOUT!!', '#ef4444');
    }
    this.prevBareRims = bareRims;

    if (!isBusted) {
      // Midair chopper low swoop, direct/shockwave swat, and rooftop shearing
      if (truckAlt >= 1.5) {
        chopper.notifyPlayerAirborne(truckAlt);
        const swatRes = evaluateChopperSwat({
          truckPos,
          truckAlt,
          chopperPos: chopper.getWorldPosition(this.tmpChopperPos),
          chopperActive: chopper.isActive(),
          chopperSwatted: chopper.isSwatted(),
          apologyBurstActive: this.recentApologyBurstTimer > 0,
        });
        if (swatRes.swatted) {
          this.handleChopperSwat(swatRes.label, swatRes.headline, swatRes.dollars, scoreMult);
        }
      }
      if (truckAlt >= 2.2) {
        const shearHit = evaluateRooftopShear({
          truckPos,
          truckForward: truckFwd,
          truckAlt,
          buildings,
          recentShearIds: this.recentShearIds,
        });
        if (shearHit) {
          this.recentShearIds.add(shearHit.buildingId);
          const ev = worldHandle.buildingArchitect.registerImpact(
            shearHit.buildingId,
            shearHit.hitPos,
            shearHit.tangentPush,
            26,
          );
          if (ev) {
            this.handleBuildingDestruction(ev, 26, scoreMult);
          }
          const bonus = state.registerBonus(shearHit.dollars * scoreMult, shearHit.label);
          breakableDebris.burst(shearHit.hitPos, upNow, 10, {
            palette: [0x94a3b8, 0xb8c4d0, 0x64748b, 0x334155],
            speedMin: 7,
            speedMax: 16,
            scaleMin: 0.38,
            scaleMax: 0.88,
            lifeMin: 1.7,
            lifeMax: 2.6,
            inheritVel: truckVel,
          });
          breakableDebris.burst(shearHit.hitPos, upNow, 10, {
            palette: [0xe2e8f0, 0xc87533, 0xd97706, 0xfacc15],
            speedMin: 12,
            speedMax: 25,
            scaleMin: 0.2,
            scaleMax: 0.54,
            lifeMin: 1.4,
            lifeMax: 2.2,
            inheritVel: truckVel,
          });
          particles.emitSparks(shearHit.hitPos, truckFwd.clone().negate(), upNow, 16);
          this.impactFlash = Math.max(this.impactFlash, 0.58);
          highlightRecorder.recordEvent('rooftop_shear', shearHit.label);
          juice.spawnPopup(
            shearHit.hitPos.clone().addScaledVector(upNow, 2.5),
            `+$${bonus.toLocaleString()} ${shearHit.label}`,
            '#facc15',
          );
          chaseCam.addShake(0.65);
        }
      }
      // Drift rear tire wear + TIMBER HAULER rolling log drops
      const driftBlown = truckDamage.updateDriftWear(
        dt,
        isDrifting,
        truck.getSpeed(),
        state.getSnapshot().health / 100,
      );
      if (driftBlown.length > 0) {
        audio.playTireBlowout();
        this.tmpNegFwd.copy(truckFwd).negate();
        for (const wid of driftBlown) {
          if (truck.getWheelWorldPosition(wid, this.tmpWheelPos)) {
            particles.emitSparks(this.tmpWheelPos, this.tmpNegFwd, upNow, 12);
          }
        }
        state.showBanner('REAR TIRE SHREDDED!');
      }
      if (
        isDrifting &&
        jobForms.hasLogDropPerk() &&
        !loggingTrailer.isAttached() &&
        truck.getSpeed() > 11.0 &&
        truckAlt < 0.8
      ) {
        if (rollingLogs.dropLog(truckPos, truckFwd, truckVel)) {
          audio.playLogDrop();
          juice.spawnPopup(truckPos.clone().addScaledVector(upNow, 3.6), 'LOG OUT!!', '#4ade80');
        }
      }

      // Roadside glowing 3D powerups
      const pickedPowerups = powerupSystem.update(
        dt,
        truckPos,
        3.2 * powerupManager.getPickupRadiusMultiplier(),
      );
      for (const pType of pickedPowerups) {
        this.activatePowerup(pType);
      }

      if (!bustedNow && stuntRes.milestoneTrick) {
        const ms = stuntRes.milestoneTrick;
        const msLabel =
          ms.nominalDegrees > 1080
            ? `${ms.nominalDegrees}° MEGA SPIN!!!`
            : ms.nominalDegrees >= 720
              ? `${ms.nominalDegrees}° SPIN!!!`
              : ms.nominalDegrees >= 360
                ? `${ms.nominalDegrees}° SPIN!!`
                : `${ms.nominalDegrees}° SPIN!`;
        juice.spawnPopup(
          truckPos.clone().addScaledVector(upNow, 4.4),
          msLabel,
          getSpinTierColor(ms.tier),
        );
        audio.playSpinMilestone(ms.tier);
        juice.triggerBoostLines(Math.min(1.0, 0.32 + ms.tier * 0.14));
        triggerHaptic(14);
      }

      let airStuntRecorded = false;
      let landingSpin: { label: string; tier: number; awarded: number } | null = null;
      if (!bustedNow && stuntRes.landingTrick) {
        const tr = stuntRes.landingTrick;
        const stuntLabel = getStuntTrickLabel(getRigFlavor(truck.getVariant()), tr);
        const { awarded, combo } = state.registerMidairSpin(tr.dollars, tr.comboBoost, scoreMult);
        audio.notifyComboMilestone(combo);
        audio.playSpinLanding(tr.tier);
        audio.notifyMusicCollision('landing', combo);
        highlightRecorder.recordEvent('stunt', stuntLabel);
        this.recordMissionEvent('air_stunt', 1);
        newsTicker.pushEvent('stunt', undefined, `${stuntLabel} LANDED!`);
        chaseCam.addShake(Math.min(0.95, 0.24 + tr.tier * 0.14));
        triggerHaptic(
          tr.tier >= 5
            ? [55, 25, 85, 25, 95]
            : tr.tier >= 4
              ? [45, 25, 75]
              : tr.tier >= 2
                ? [35, 20, 55]
                : 28,
        );
        airStuntRecorded = true;
        landingSpin = { label: stuntLabel, tier: tr.tier, awarded };
      }
      if (!bustedNow && (landedBigAir || (prevAlt > 0.25 && truckAlt <= 0.05 && this.peakAirAlt >= 2.8))) {
        const slamRes = evaluateAirSlam({ landedBigAir, peakAirAlt: this.peakAirAlt });
        if (slamRes.triggered) {
          const slamPolice = police.applyAirSlam(
            truckPos,
            slamRes.radiusM * 0.72,
            slamRes.radiusM,
            particles,
          );
          for (const wreck of slamPolice.wrecked) {
            this.handleCruiserWreck(wreck, scoreMult);
          }
          for (let s = 0; s < slamPolice.spikeDisarmed; s++) {
            state.registerSpikeDisarmed(scoreMult);
          }
          props.triggerBlast(truckPos, slamRes.radiusM, 24, (ev) =>
            this.handlePropSmashEvent(ev, scoreMult),
          );
          worldHandle.utilityPoles.triggerBlast(truckPos, slamRes.radiusM, (ev) =>
            this.handleUtilityPoleSnap(ev, scoreMult),
          );
          breakableDebris.burst(truckPos, upNow, 18, {
            palette: [0x94a3b8, 0xfacc15, 0xd9d2c5, 0x334155],
            speedMin: 10,
            speedMax: 24,
          });
          highlightRecorder.recordEvent('air_slam', slamRes.label);
          juice.spawnPopup(
            truckPos.clone().addScaledVector(upNow, 5.2),
            slamRes.label,
            '#fb923c',
          );
          chaseCam.addShake(1.25);
          this.impactFlash = Math.max(this.impactFlash, 0.75);
        }
        this.peakAirAlt = 0;
      }
      let airBonus = 0;
      if (!bustedNow && landedBigAir) {
        airBonus = state.registerBigAir(scoreMult);
        audio.playSmashSfx('traffic');
        audio.playVoiceStinger(truck.getVariant() === 'the-pack' ? 'bigair_pack' : 'bigair_skull');
        particles.emitSparks(truckPos.clone(), truckFwd.clone().negate(), upNow, 10);
        if (!airStuntRecorded) {
          chaseCam.addShake(0.5);
          audio.notifyMusicCollision('landing', state.getSnapshot().combo);
          highlightRecorder.recordEvent('big_air', 'BIG AIR!!');
          triggerHaptic(30);
          juice.spawnPopup(
            truckPos.clone().addScaledVector(upNow, 3.8),
            `BIG AIR! +$${airBonus.toLocaleString()}`,
            '#facc15',
          );
          newsTicker.pushEvent('bigair', state.getSnapshot().bigAirCount);
          this.recordMissionEvent('air_stunt', 1);
        }
      }
      if (landingSpin) {
        const totalAwarded = landingSpin.awarded + airBonus;
        juice.spawnPopup(
          truckPos.clone().addScaledVector(upNow, 4.7),
          `${landingSpin.label} +$${totalAwarded.toLocaleString()}`,
          getSpinTierColor(landingSpin.tier),
        );
        if (landingSpin.tier >= 2) {
          state.showBanner(landingSpin.label);
        }
      }

      // Stamp dual rubber/ember skid marks while drifting or riding bare steel rims
      if (truckAlt < 0.25 && (isDrifting || bareRims) && truck.getSpeed() > 8.0) {
        this.skidTimer += dt;
        if (this.skidTimer >= 0.045) {
          this.skidTimer = 0;
          this.tmpRightNow.crossVectors(truckFwd, upNow).normalize();
          this.tmpSkidPos.copy(truckPos).addScaledVector(this.tmpRightNow, -1.05);
          skidMarks.stamp(this.tmpSkidPos, truckFwd, bareRims);
          this.tmpSkidPos.copy(truckPos).addScaledVector(this.tmpRightNow, 1.05);
          skidMarks.stamp(this.tmpSkidPos, truckFwd, bareRims);
        }
      }

      // Drive-thru Tire Swap / Repair Bays
      for (const bay of worldHandle.repairBays) {
        if (bay.cooldown > 0) {
          bay.cooldown = Math.max(0, bay.cooldown - dt);
        } else if (truckAlt < 2.2 && bay.pos.distanceToSquared(truckPos) < 5.0 * 5.0) {
          bay.cooldown = 55.0;
          this.manualDamageOverride = false;
          state.repairRig(20);
          truckDamage.startPitStopRepair(true);
          if (loggingTrailer.isAttached()) loggingTrailer.repairFull();
          particles.emitRepairBurst(bay.pos, bay.pos.clone().normalize());
          audio.playPitStopWrench();
          audio.playRepairChime();
          juice.spawnPopup(
            bay.pos.clone().addScaledVector(bay.pos.clone().normalize(), 3.4),
            'FRESH RUBBER!',
            '#2dd4bf',
          );
          newsTicker.pushEvent('repair');
        }
      }

      // Directional one-way Stunt Jump Ramps
      for (const ramp of worldHandle.ramps) {
        if (ramp.cooldown > 0) {
          ramp.cooldown = Math.max(0, ramp.cooldown - dt);
          continue;
        }
        const evalRes = evaluateDirectionalRamp({
          truckPos,
          truckVel,
          truckAlt,
          rampPos: ramp.pos,
          rampForward: ramp.forward,
          rampRight: ramp.right,
          halfWidth: 2.8,
          halfLength: 4.1,
          minSpeed: 13.0,
          maxAlt: 1.3,
        });
        if (evalRes.kind === 'launch') {
          ramp.cooldown = 2.0;
          truck.launchJump(Math.min(16, evalRes.speed * 0.48));
          audio.playShockwaveSfx();
          juice.triggerBoostLines(0.75);
        } else if (evalRes.kind === 'back_hit') {
          ramp.cooldown = 0.6;
          this.handleRampBackHit(ramp.forward, evalRes.speed, upNow);
        }
      }

      this.setpieces?.updateRamps(dt, truckPos, truckVel, truckAlt, upNow, scoreMult);

      // Destructible props (with domino chains) + smashable wooden utility poles
      props.update(dt, truckPos, truckVel, 2.75 * powerupManager.getPickupRadiusMultiplier(), (ev) =>
        this.handlePropSmashEvent(ev, scoreMult),
      );
      worldHandle.utilityPoles.update(dt, truckPos, truckVel, truckAlt, (ev) =>
        this.handleUtilityPoleSnap(ev, scoreMult),
      );

      // Civilian traffic collisions
      const trafficHits = traffic.update(dt, truckPos, truckVel, particles);
      for (const th of trafficHits) {
        const { awarded, combo } = state.registerSmash(th.dollars, th.label, scoreMult);
        audio.playSmashSfx('traffic');
        audio.notifyMusicCollision('medium', combo);
        audio.playApology(state.getVocalTier(), false);
        juice.spawnPopup(
          th.pos.clone().addScaledVector(th.up, 2.8),
          `+$${awarded.toLocaleString()}`,
          '#facc15',
        );
        chaseCam.addShake(0.65);
        this.impactFlash = Math.max(this.impactFlash, 0.55);
        truck.triggerWince(0.65);
        this.recordMissionEvent('smash_cars', 1);
      }

      // Splintering wooden/steel highway guardrails
      const guardrailHits = guardrails.update(dt, truckPos, truck.getSpeed());
      for (const gh of guardrailHits) {
        const { awarded, combo } = state.registerSmash(gh.dollars, gh.label, scoreMult);
        audio.playGuardrailSplinter();
        audio.notifyMusicCollision('light', combo);
        particles.emitSparks(gh.pos, truckFwd.clone().negate(), gh.up, 6);
        particles.emitExhaustSmoke(gh.pos, gh.up, false);
        juice.spawnPopup(
          gh.pos.clone().addScaledVector(gh.up, 2.5),
          `+$${awarded.toLocaleString()} ${gh.label}`,
          '#facc15',
        );
        chaseCam.addShake(0.24);
        triggerHaptic(18);
        this.recordMissionEvent('shred_guardrails', 1);
      }

      // Smashable 3-species Tree Forest
      const treeRes = worldHandle.treeForest.update(dt, truckPos, truckVel, truckAlt, (ev) => {
        if (ev.felled) {
          const { awarded, combo } = state.registerSmash(ev.dollars, ev.label, scoreMult);
          state.registerTreeFelled();
          audio.playSmashSfx('tree');
          audio.notifyMusicCollision('medium', combo);
          triggerHaptic(20);
          juice.spawnPopup(
            ev.pos.clone().addScaledVector(ev.up, 3.2),
            `TIMBER!! +$${awarded.toLocaleString()}`,
            '#4ade80',
          );
          newsTicker.pushEvent('tree', state.getSnapshot().treesFelled);
          this.recordMissionEvent('fell_trees', 1);
          truck.triggerWince(0.62);
          chaseCam.addShake(0.45);
          this.impactFlash = Math.max(this.impactFlash, 0.35);
        } else {
          truck.triggerWince(0.35);
          chaseCam.addShake(0.18);
        }
      });
      if (treeRes.pushOut) {
        truck.applyTreePush(treeRes.pushOut, treeRes.slowImpactSpeed);
      }
    } else {
      guardrails.update(dt, truckPos, 0);
      worldHandle.treeForest.update(dt, truckPos, this.zeroVel, truckAlt, this.noopTreeHit);
    }

    worldHandle.buildingArchitect.update(dt, truckPos);

    // Score-scaled Police Director + Spike Strips + Near-Miss + CH.04 News Chopper
    const policeHeat = computePoliceHeat(snap.apologiesOwed, state.getWantedStars());
    const policeRes = police.update(
      dt,
      truckPos,
      truckFwd,
      truckVel,
      state.getWantedStars(),
      isBusted,
      particles,
      truckAlt,
      isInvincible,
      buildings,
      snap.apologiesOwed,
    );

    if (!isBusted) {
      if (policeRes.spikeStripHit) {
        const spRes = truckDamage.applySpikeStripHit(state.getSnapshot().health / 100);
        audio.playTireBlowout();
        const wp = new THREE.Vector3();
        for (const wid of spRes.newlyBlownWheels) {
          if (truck.getWheelWorldPosition(wid, wp)) {
            particles.emitSparks(wp, truckFwd.clone().negate(), upNow, 14);
          }
        }
        if (spRes.callout) state.showBanner(spRes.callout);
        truck.triggerWince(1.0);
        chaseCam.addShake(0.95);
        this.impactFlash = 0.9;
        audio.playSmashSfx('building');
      }
      for (let sc = 0; sc < policeRes.spikeStripsCrushed; sc++) {
        const crushedBonus = state.registerBonus(2500 * scoreMult, 'SPIKE CRUSHED!');
        chaseCam.addShake(0.4);
        audio.playSmashSfx('traffic');
        triggerHaptic(32);
        juice.spawnPopup(
          truckPos.clone().addScaledVector(upNow, 3.6),
          `+$${crushedBonus.toLocaleString()} SPIKE CRUSHED!`,
          '#facc15',
        );
      }
      for (let m = 0; m < policeRes.nearMissCount; m++) {
        const nmBonus = state.registerNearMiss(scoreMult);
        audio.playNearMissWhoosh();
        juice.spawnPopup(
          truckPos.clone().addScaledVector(upNow, 3.2),
          `NEAR MISS! +$${nmBonus.toLocaleString()}`,
          '#38bdf8',
        );
      }
      for (const hit of policeRes.cruisersSmashed) {
        const { awarded, combo } = state.registerSmash(hit.dollars, hit.label, scoreMult);
        audio.playSmashSfx('cruiser');
        audio.notifyMusicCollision('medium', combo);
        triggerHaptic(40);
        audio.playApology(state.getVocalTier(), false);
        juice.spawnPopup(
          hit.pos.clone().addScaledVector(hit.up, 3.0),
          `+$${awarded.toLocaleString()}`,
          '#38bdf8',
        );
        newsTicker.pushEvent('cruiser');
        chaseCam.addShake(0.8);
        this.impactFlash = Math.max(this.impactFlash, 0.7);
        this.hitStopTimer = Math.max(this.hitStopTimer, 0.038);
        truck.triggerWince(0.8);
      }
      for (const wreck of policeRes.cruisersDestroyed) {
        this.handleCruiserWreck(wreck, scoreMult);
      }
      if (policeRes.shoveToPlayer.lengthSq() > 0.01) {
        truck.applyExternalShove(policeRes.shoveToPlayer, policeRes.shoveToPlayer.length());
      }
      if (!isInvincible && Math.abs(policeRes.pitYawKickRad) > 0.001) {
        truck.applyPitYawKick(policeRes.pitYawKickRad);
        chaseCam.addShake(0.35);
      }
      let bustedNow = false;
      if (!isInvincible && policeRes.damageToPlayer > 0) {
        truck.triggerWince(Math.min(1, policeRes.damageToPlayer / 8));
        this.lastDamagingUnitType = policeRes.spikeStripHit ? null : policeRes.lastDamagingUnitType;
        const policeDamageSource = policeRes.spikeStripHit
          ? 'SPIKE STRIP'
          : policeRes.lastDamagingUnitType === 'enforcer'
            ? 'HEAVY ENFORCER'
            : policeRes.lastDamagingUnitType === 'swat'
              ? 'SWAT RAM'
              : policeRes.lastDamagingUnitType === 'interceptor'
                ? 'INTERCEPTOR PIT'
                : 'POLICE RAM';
        bustedNow = state.applyDamage(policeRes.damageToPlayer, policeDamageSource);
      }
      if (!bustedNow) {
        bustedNow = state.update(
          dt,
          truck.getSpeed(),
          policeRes.nearbyWithin11m,
          policeHeat.boxedInFillRate,
        );
      }
      if (bustedNow) {
        onTriggerBusted();
      }
    }

    if (this.priorityHeadlineHoldTimer > 0) {
      this.priorityHeadlineHoldTimer = Math.max(0, this.priorityHeadlineHoldTimer - dt);
    }
    const starsNow = state.getWantedStars();
    if (!isBusted && starsNow > this.prevWantedStars) {
      audio.playRadioSquelch();
      if (starsNow === 5) {
        state.showBanner('5-STAR PURSUIT!');
      }
      if (this.priorityHeadlineHoldTimer <= 0) {
        newsTicker.pushEvent('star', starsNow);
      }
      juice.spawnPopup(
        truckPos.clone().addScaledVector(upNow, 4.9),
        `${'★'.repeat(starsNow)} WANTED!`,
        '#ff2d43',
      );
    }
    this.prevWantedStars = starsNow;

    if (!isBusted && policeHeat.tier > this.prevPoliceHeatTier && policeHeat.tierLabel) {
      audio.playRadioSquelch();
      state.showBanner(policeHeat.tierLabel);
      juice.spawnPopup(
        truckPos.clone().addScaledVector(upNow, 5.2),
        policeHeat.tierLabel,
        '#facc15',
      );
    }
    this.prevPoliceHeatTier = policeHeat.tier;

    if (!isBusted && !this.newRecordAnnounced && this.initialBestScore > 0) {
      if (state.getSnapshot().apologiesOwed > this.initialBestScore) {
        this.newRecordAnnounced = true;
        state.showBanner('NEW RECORD!');
        audio.playMissionComplete();
      }
    }

    chopper.update(
      dt,
      truckPos,
      truckFwd,
      starsNow,
      isBusted,
      elapsedSec,
      policeHeat.chopperSwoopCooldownSec,
    );

    // Step articulated TIMBER BOSS logging trailer
    if (loggingTrailer.isAttached() && !isBusted) {
      const trState = loggingTrailer.update(
        dt,
        truckPos,
        truckFwd,
        truckVel,
        truckAlt,
        isDrifting,
        drive.steer,
      );
      this.lastTrailerWhip01 = trState.whipIntensity01;
      loggingTrailer.getCenterPosition(this.tmpTrailerCenter);
      loggingTrailer.getTailPosition(this.tmpTrailerTail);
      const { wrecked: whipWrecks, trailerDamage } = police.resolveTrailerContact(
        this.tmpTrailerCenter,
        this.tmpTrailerTail,
        trState.whipIntensity01,
        isInvincible,
        particles,
      );
      for (const wreck of whipWrecks) {
        highlightRecorder.recordEvent('trailer_whip', wreck.label);
        this.handleCruiserWreck(wreck, scoreMult);
      }
      if (trailerDamage > 0) {
        const shattered = loggingTrailer.applyDamage(trailerDamage);
        if (shattered) {
          this.triggerTrailerShatter(upNow);
        } else {
          this.impactFlash = Math.max(this.impactFlash, 0.28);
          highlightRecorder.recordEvent('combo', undefined, 18);
          chaseCam.addShake(0.18);
        }
      }
      if (loggingTrailer.isAttached() && loggingTrailer.getHealth01() < 0.5) {
        this.trailerSmokeTimer += dt;
        if (this.trailerSmokeTimer >= 0.35) {
          this.trailerSmokeTimer = 0;
          particles.emitExhaustSmoke(
            this.tmpTrailerCenter.clone().addScaledVector(upNow, 1.4),
            upNow,
            true,
          );
        }
      } else {
        this.trailerSmokeTimer = 0;
      }
      if (
        loggingTrailer.isAttached() &&
        trState.whipIntensity01 >= 0.18 &&
        isDrifting &&
        truck.getSpeed() > 12.0 &&
        truckAlt < 0.8
      ) {
        loggingTrailer.getForward(this.tmpTrailerFwd);
        if (rollingLogs.dropLogFromPoint(this.tmpTrailerTail, this.tmpTrailerFwd, truckVel, false, 1.22)) {
          audio.playLogDrop();
          highlightRecorder.recordEvent('timber_log_drop', 'TIMBER WHIP!!');
          juice.spawnPopup(
            this.tmpTrailerTail.clone().addScaledVector(upNow, 3.2),
            'TIMBER WHIP!!',
            '#ef4444',
          );
        }
      }
    } else {
      this.lastTrailerWhip01 = 0;
      if (loggingTrailer.isWreckAnimating()) {
        loggingTrailer.updateWreck(dt, particles);
      }
    }

    // Step rolling timber logs dropped by TIMBER HAULER / TIMBER BOSS
    rollingLogs.update(dt, (logPos) => {
      const logWrecks = police.applyLogImpact(logPos, LOG_HIT_RADIUS_M, particles);
      for (const wreck of logWrecks) {
        this.handleCruiserWreck(wreck, scoreMult);
      }
      return logWrecks.length > 0;
    });

    // Evaluate activity-driven mid-run Job Form unlocks & Tier-2 evolutions
    if (!isBusted) {
      const snapCheck = state.getSnapshot();
      const canopyCollapsedNow = Boolean(this.setpieces?.canopyCollapse.getState().phase === 'collapsed');
      const unlockEv = jobForms.evaluateUnlocks({
        treesFelled: snapCheck.treesFelled,
        buildingsSmashed: snapCheck.buildingsSmashed,
        canopyCollapsed: canopyCollapsedNow,
        canopiesCollapsed: canopyCollapsedNow ? 1 : 0,
        gasPumpsExploded: this.gasPumpsExploded,
        chopperDazzled: chopper.isDazzled() || chopper.isSwatted(),
        chopperSwatted: chopper.isSwatted(),
        wantedStars: snapCheck.wantedStars,
        copsWrecked: snapCheck.copsWrecked,
      });
      if (unlockEv) {
        if (unlockEv.autoEquipped) {
          truck.setJobForm(unlockEv.form, unlockEv.tier);
          state.setComboWindowMultiplier(jobForms.getComboWindowMultiplier());
          loggingTrailer.setAttached(
            jobForms.hasLoggingTrailer(),
            truckPos,
            truckFwd,
            truckAlt,
          );
          const jfState = jobForms.getState();
          const hintText =
            jobForms.isTimberBossActive() && loggingTrailer.isAttached()
              ? `TRAILER ${Math.round(loggingTrailer.getHealth())}% · WHIP`
              : jfState.progressHint;
          hud.setJobForm(jfState.def, jfState.activeTier, hintText, jfState.unlockedForms.length);
          audio.playModShopTransform();
          if (unlockEv.tier === 2) {
            audio.playVoiceStinger('tier2');
          }
          particles.emitSparks(truckPos.clone().addScaledVector(upNow, 2.0), upNow, upNow, 20);
          particles.emitExhaustSmoke(truckPos.clone().addScaledVector(upNow, 1.5), upNow, false);
          highlightRecorder.recordEvent(
            'job_form',
            unlockEv.def.name,
            unlockEv.tier === 2 ? 115 : undefined,
          );
          state.showBanner(unlockEv.def.banner);
          newsTicker.pushEvent('powerup', undefined, unlockEv.def.banner);
          this.priorityHeadlineHoldTimer = 3.0;
          juice.spawnPopup(
            truckPos.clone().addScaledVector(upNow, 5.2),
            unlockEv.isTrailerRehitch
              ? 'TRAILER RE-HITCHED!'
              : unlockEv.tier === 2
                ? `TIER 2: ${unlockEv.def.name}!`
                : `MOD SHOP: ${unlockEv.def.name}!`,
            unlockEv.def.color,
          );
        } else {
          audio.playModShopTransform();
          if (unlockEv.tier === 2) {
            audio.playVoiceStinger('tier2');
          }
          juice.spawnPopup(
            truckPos.clone().addScaledVector(upNow, 5.2),
            `KIT UNLOCKED: ${unlockEv.def.shortBadge} [J]`,
            unlockEv.def.color,
          );
        }
      } else {
        const jfState = jobForms.getState();
        const hintText =
          jobForms.isTimberBossActive() && loggingTrailer.isAttached()
            ? `TRAILER ${Math.round(loggingTrailer.getHealth())}% · WHIP`
            : jfState.progressHint;
        hud.setJobForm(jfState.def, jfState.activeTier, hintText, jfState.unlockedForms.length);
      }
    }

    // Step Rapier3D dynamic flying debris world, breakable chunks & lively crowd
    world.step();
    breakableDebris.update(dt);
    particles.updateSleet(dt, truckPos, upNow, truckFwd, weatherDirector.peekState());
    particles.update(dt, window.innerHeight * renderer.renderer.getPixelRatio());
    bystanders.update(dt, truckPos, elapsedSec, truck.getVelocity());
    worldHandle.updateAnimatedProps(elapsedSec);
    this.impactFlash = Math.max(0, this.impactFlash - dt * 2.8);
    this.bustedBlend += ((isBusted ? 1 : 0) - this.bustedBlend) * (1 - Math.exp(-3.0 * dt));

    this.lastNearbyPoliceCount = policeRes.nearbyWithin11m;
    if (!isBusted) {
      highlightRecorder.sampleLazy(dt, this.impactFlash, () => {
        const snapForRec = state.getSnapshot();
        return {
          timeSec: elapsedSec,
          combo: snapForRec.combo,
          dollarsOwed: snapForRec.apologiesOwed,
          nearbyPoliceCount: this.lastNearbyPoliceCount,
          impactFlash: this.impactFlash,
          trailerWhip01: this.lastTrailerWhip01,
          truck: truck.captureReplayPose(this.lastJawOpen, truckDamage.getSnapshot()),
          police: police.sampleNearestPoses(truckPos, 6),
          chopper: chopper.captureReplayPose(),
          trailer:
            loggingTrailer.isAttached() || loggingTrailer.isWreckAnimating()
              ? loggingTrailer.captureReplayPose()
              : undefined,
        };
      });
    }

    // Update continuous reactive music / engine / rim-scrape / siren audio
    const snapNow = state.getSnapshot();
    if (snapNow.phase === 'playing') {
      audio.updateMusicState(dt, {
        combo: snapNow.combo,
        wantedStars: snapNow.wantedStars,
        airborne: truck.getAltitude() > 0.25,
        bareRims: bareRims || snapNow.bareRims,
        health01: Math.max(0, Math.min(1, snapNow.health / 100)),
        turboActive: powerupManager.hasTurboEspresso(),
        chromeActive: isInvincible,
        jobForm: jobForms.getActiveForm(),
      });
      audio.notifyComboMilestone(snapNow.combo);
    }
    this.lastDriftRoll = !isBusted && isDrifting ? drive.steer : 0;
    audio.updateDriving(
      Math.min(1, truck.getSpeed() / 34),
      isDrifting || bareRims,
      state.getWantedStars(),
      isBusted,
    );
  };
}
