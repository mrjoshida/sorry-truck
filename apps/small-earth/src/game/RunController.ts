import type * as THREE from 'three';
import type { GraphicsQuality } from '@sorry-truck/shared/core/GraphicsQuality';
import { loadSavedGraphicsQuality, saveGraphicsQuality } from '@sorry-truck/shared/core/GraphicsQuality';
import type { WeatherDirector } from '../core/WeatherDirector';
import type { GameState } from '../core/GameState';
import type { JobFormManager } from '../core/JobFormManager';
import type { HighlightRecorder } from '../core/HighlightRecorder';
import type { TruckDamageModel } from '../core/TruckDamageModel';
import type { VersionWatcher } from '@sorry-truck/shared/assets/BuildVersion';
import type { InputManager } from '@sorry-truck/shared/input/InputManager';
import type { MissionDirector } from '../core/MissionDirector';
import type { PowerupManager } from '../core/PowerupManager';
import type { StuntTracker } from '../core/StuntTracker';
import { buildBustedCopy, type BustedContext } from '../core/BustedAlibis';
import type { AudioEngine } from '@sorry-truck/shared/audio/AudioEngine';
import type { HudOverlay } from '../ui/HudOverlay';
import type { NewsTicker } from '../ui/NewsTicker';
import type { LeaderboardModal } from '../ui/LeaderboardModal';
import type { TouchControls } from '../ui/TouchControls';
import {
  filterToIndex,
  getBroadcastLookLabel,
  loadSavedBroadcastLook,
  nextBroadcastLook,
  saveBroadcastLook,
  type PhotoFilter,
  type PhotoMode,
} from '../ui/PhotoMode';
import type { SceneRenderer } from '../render/SceneRenderer';
import type { PlanarRoadReflector } from '../render/PlanarRoadReflector';
import type { FacecamRenderer } from '../render/FacecamRenderer';
import type { ParticleSystem } from '@sorry-truck/shared/render/ParticleSystem';
import type { SkidMarkRibbon } from '../render/SkidMarkRibbon';
import type { ChaseCamera } from '../render/ChaseCamera';
import type { DuskLightPools } from '../render/DuskLightPools';
import { exportHighlightGifAsync } from '../render/HighlightGifExporter';
import type { WorldUpdateHandle } from '../world/DistrictSpawner';
import type { PropPhysicsPool } from '../world/PropPhysicsPool';
import type { PowerupSystem } from '../world/PowerupSystem';
import type { HighwayGuardrails } from '../world/HighwayGuardrails';
import type { BreakableDebrisPool } from '../world/BreakableDebrisPool';
import { applyPlanetGraphicsQuality } from '../world/PlanetBuilder';
import type { HarborWater } from '../world/HarborWater';
import type { BystanderCrowd } from '../entities/BystanderCrowd';
import type { SorryTruck } from '../entities/SorryTruck';
import type { PoliceDirector } from '../entities/PoliceDirector';
import type { RollingLogPool } from '../entities/RollingLogPool';
import type { LoggingTrailer } from '../entities/LoggingTrailer';
import {
  applyVehicleKitGraphicsQuality,
  type SharedVehicleKit,
} from '../entities/CivilianTraffic';
import type { CivilianTraffic } from '../entities/CivilianTraffic';
import type { NewsChopper } from '../entities/NewsChopper';
import type { SetpieceController } from './SetpieceController';

export interface RunControllerDeps {
  renderer: SceneRenderer;
  roadReflector: PlanarRoadReflector;
  facecam: FacecamRenderer;
  particles: ParticleSystem;
  skidMarks: SkidMarkRibbon;
  chaseCam: ChaseCamera;
  duskPools: DuskLightPools;
  worldHandle: WorldUpdateHandle;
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
  versionWatcher: VersionWatcher;
  input: InputManager;
  audio: AudioEngine;
  hud: HudOverlay;
  newsTicker: NewsTicker;
  modal: LeaderboardModal;
  photoMode: PhotoMode;
  touchControls: TouchControls;
  planetMesh: THREE.Mesh;
  harborWater: HarborWater;
  sharedVehicleKit: SharedVehicleKit;
  maxAnisotropy: number;
  isTouchDevice: boolean;
  clearJuice: () => void;
  getSetpieces: () => SetpieceController | null;
  onResetCollisionState: () => void;
  onClearDriftRoll: () => void;
  getBustContext?: () => BustedContext;
}

/**
 * Owns run lifecycle (`startNewRun`, `triggerBusted`), async chunked replay GIF
 * generation with cancellation, rig/graphics/look preferences, and frame-time telemetry.
 */
export class RunController {
  private readonly deps: RunControllerDeps;
  private bustedReceiptTimeout: number | null = null;
  private runGeneration = 0;
  private isReplayEncoding = false;
  private lastReplayGifBytes = 0;
  private activeBroadcastLook: PhotoFilter = loadSavedBroadcastLook();
  private activeGraphicsQuality: GraphicsQuality = loadSavedGraphicsQuality();
  private appliedGraphicsQuality: GraphicsQuality = 'classic';
  private readonly frameSamples = new Float32Array(120);
  private frameSampleIdx = 0;
  private frameSampleCount = 0;
  private frameIndex = 0;
  private qualityGraceFrames = 0;
  private prevPhaseForFacecam = 'title';
  private lastMainDrawCalls = 0;
  private lastFacecamDrawCalls = 0;
  private lastTotalDrawCalls = 0;
  private lastTriangles = 0;

  constructor(deps: RunControllerDeps) {
    this.deps = deps;
  }

  getBroadcastLook(): PhotoFilter {
    return this.activeBroadcastLook;
  }

  getGraphicsQuality(): GraphicsQuality {
    return this.activeGraphicsQuality;
  }

  getLastReplayGifBytes(): number {
    return this.lastReplayGifBytes;
  }

  setLastReplayGifBytes(val: number): void {
    this.lastReplayGifBytes = val;
  }

  isReplayEncodingNow(): boolean {
    return this.isReplayEncoding;
  }

  getFrameIndex(): number {
    return this.frameIndex;
  }

  applyBroadcastLook(look: PhotoFilter, announce = false): void {
    this.activeBroadcastLook = look;
    saveBroadcastLook(look);
    this.deps.hud.setBroadcastLook(look);
    this.deps.renderer.setFilterMode(filterToIndex(look));
    if (announce && this.deps.state.getSnapshot().phase === 'playing') {
      this.deps.state.showBanner(`LOOK: ${getBroadcastLookLabel(look)}`);
    }
  }

  applyGraphicsQuality(quality: GraphicsQuality): void {
    this.activeGraphicsQuality = quality;
    saveGraphicsQuality(quality);
    this.deps.hud.setGraphicsQuality(quality);
    if (quality === this.appliedGraphicsQuality) return;
    this.appliedGraphicsQuality = quality;
    this.frameSampleIdx = 0;
    this.frameSampleCount = 0;
    this.qualityGraceFrames = 12;
    this.deps.renderer.setPerformanceTier('high');
    this.deps.renderer.setGraphicsQuality(quality);
    this.deps.roadReflector.setGraphicsQuality(quality);
    this.deps.duskPools.setGraphicsQuality(quality);
    this.deps.truck.setGraphicsQuality(quality);
    this.deps.police.setGraphicsQuality(quality);
    applyVehicleKitGraphicsQuality(this.deps.sharedVehicleKit, quality);
    this.deps.worldHandle.treeForest.setGraphicsQuality(quality);
    this.deps.worldHandle.buildingArchitect.setGraphicsQuality(quality, this.deps.maxAnisotropy);
    this.deps.worldHandle.setGraphicsQuality(quality);
    applyPlanetGraphicsQuality(this.deps.planetMesh, quality, this.deps.maxAnisotropy);
    this.deps.harborWater.setGraphicsQuality(quality);
  }

  handleToggleMute(): boolean {
    const muted = this.deps.audio.toggleMute();
    this.deps.hud.setMuted(muted);
    return muted;
  }

  handleFrameInputs(): { isPhoto: boolean; isModalPaused: boolean } {
    const { input, photoMode, modal, state } = this.deps;
    if (input.consumeInfoToggle() && !photoMode.isActive() && state.getSnapshot().phase !== 'busted') {
      modal.toggleInfo();
    }
    if (input.consumeFilterCycle() && !modal.isAnyOpen()) {
      const next = nextBroadcastLook(this.activeBroadcastLook);
      if (photoMode.isActive()) {
        photoMode.setFilter(next);
        this.activeBroadcastLook = next;
        saveBroadcastLook(next);
        this.deps.hud.setBroadcastLook(next);
      } else {
        this.applyBroadcastLook(next, true);
      }
    }
    if (input.consumePhotoToggle() && !modal.isAnyOpen() && state.getSnapshot().phase !== 'title') {
      if (!photoMode.isActive()) {
        photoMode.setActive(true, this.activeBroadcastLook);
      } else {
        photoMode.setActive(false);
      }
    }
    const isPhoto = photoMode.isActive();
    const isModalPaused =
      !isPhoto &&
      state.getSnapshot().phase === 'playing' &&
      (modal.isInfoOpen() || modal.isLeaderboardOpen());
    if (isModalPaused) {
      input.consumeApologize();
      input.consumeHorn();
      input.consumeCameraCycle();
      input.consumeRestart();
      input.consumeStartKey();
    }
    return { isPhoto, isModalPaused };
  }

  recordFrameAndAdaptQuality(rawDtMs: number): void {
    if (this.qualityGraceFrames > 0) {
      this.qualityGraceFrames--;
    } else {
      this.frameSamples[this.frameSampleIdx] = rawDtMs;
      this.frameSampleIdx = (this.frameSampleIdx + 1) % this.frameSamples.length;
      this.frameSampleCount = Math.min(this.frameSamples.length, this.frameSampleCount + 1);
    }
    this.frameIndex++;

    if (this.frameSampleCount >= 30 && this.frameIndex % 30 === 0) {
      let sumMs = 0;
      for (let i = 0; i < this.frameSampleCount; i++) sumMs += this.frameSamples[i];
      const avgMs = sumMs / this.frameSampleCount;
      const curTier = this.deps.renderer.getPerformanceTier();
      if (curTier === 'high' && avgMs > 28) this.deps.renderer.setPerformanceTier('medium');
      else if (curTier === 'medium' && avgMs > 38) this.deps.renderer.setPerformanceTier('low');
      else if (curTier === 'low' && avgMs < 24) this.deps.renderer.setPerformanceTier('medium');
      else if (curTier === 'medium' && avgMs < 18) this.deps.renderer.setPerformanceTier('high');
    }
  }

  syncFacecamPhase(phase: string): void {
    if (phase !== this.prevPhaseForFacecam) {
      this.deps.facecam.invalidateRect();
      this.prevPhaseForFacecam = phase;
    }
  }

  setDrawStats(mainCalls: number, totalCalls: number, triangles: number, withFacecam: boolean): void {
    this.lastMainDrawCalls = mainCalls;
    this.lastTotalDrawCalls = withFacecam ? totalCalls : mainCalls;
    this.lastFacecamDrawCalls = withFacecam ? totalCalls - mainCalls : 0;
    this.lastTriangles = triangles;
  }

  getPerfSnapshot() {
    const n = this.frameSampleCount;
    let sum = 0;
    const sorted: number[] = [];
    for (let k = 0; k < n; k++) {
      const v = this.frameSamples[k];
      sum += v;
      sorted.push(v);
    }
    sorted.sort((a, b) => a - b);
    const avg = n > 0 ? sum / n : 16.6;
    const p95 = n > 0 ? sorted[Math.min(n - 1, Math.floor(n * 0.95))] : 16.6;
    const info = this.deps.renderer.renderer.info;
    return {
      fps: avg > 0 ? Math.round(1000 / avg) : 0,
      frameMsAvg: Number(avg.toFixed(2)),
      frameMsP95: Number(p95.toFixed(2)),
      drawCalls: this.lastTotalDrawCalls,
      mainDrawCalls: this.lastMainDrawCalls,
      facecamDrawCalls: this.lastFacecamDrawCalls,
      triangles: this.lastTriangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      policeCount: this.deps.police.getActiveCount(),
      duskPoolDrawCalls: this.deps.duskPools.getDrawCallCount(),
      perfTier: this.deps.renderer.getPerformanceTier(),
    };
  }

  triggerBusted = (): void => {
    this.deps.onClearDriftRoll();
    this.deps.stuntTracker.reset();
    const bustedGen = this.runGeneration;
    const highlightClip = this.deps.highlightRecorder.getBestClip();
    this.deps.photoMode.setActive(false);
    this.deps.truck.setBustedDitchPose();
    this.deps.police.arrangeBustedCircle(this.deps.truck.getPosition(), this.deps.truck.getForward());
    this.deps.chaseCam.resetBusted();
    this.deps.audio.updateChopperAudio(false, 999);
    this.deps.audio.triggerBustedSequence();
    const bustedSnap = this.deps.state.getSnapshot();
    const bustTelemetry = this.deps.getBustContext?.() ?? {};
    const bustedCopy = buildBustedCopy(this.deps.truck.getVariant(), bustedSnap, {
      ...bustTelemetry,
      activeJobForm: this.deps.jobForms.getActiveForm(),
      weatherZone: this.deps.weatherDirector.getSnapshot().zone,
    });
    this.deps.newsTicker.pushEvent('busted', undefined, bustedCopy.headline);
    this.deps.touchControls.setVisible(false);
    void this.deps.versionWatcher.checkForUpdate(false).then((hasUpdate) => {
      if (hasUpdate) this.deps.modal.setUpdateAvailable(true);
    });

    if (this.bustedReceiptTimeout !== null) window.clearTimeout(this.bustedReceiptTimeout);
    // Let the turntable scratch -> bleak cooling engine silence -> defeated muttering play for 2.6s before stamping BUSTED!
    this.bustedReceiptTimeout = window.setTimeout(() => {
      if (this.runGeneration !== bustedGen) return;
      this.deps.newsTicker.setVisible(false);
      const snap = this.deps.state.getSnapshot();
      const missionsEl = document.getElementById('rcpt-missions');
      if (missionsEl) missionsEl.textContent = String(snap.missionsCompleted);
      this.deps.modal.setReplayLoading();
      this.deps.modal.openBustedReceipt(snap, bustedCopy.subtitle, bustedCopy.ticketAlibi);

      window.requestAnimationFrame(() => {
        if (this.runGeneration !== bustedGen) return;
        if (highlightClip.frames.length === 0) {
          this.lastReplayGifBytes = 0;
          this.deps.modal.setReplayUnavailable();
          return;
        }
        this.isReplayEncoding = true;
        void exportHighlightGifAsync({
          clip: highlightClip,
          renderer: this.deps.renderer.renderer,
          scene: this.deps.renderer.scene,
          truck: this.deps.truck,
          police: this.deps.police,
          chopper: this.deps.chopper,
          trailer: this.deps.loggingTrailer,
          rollingLogs: this.deps.rollingLogs,
          chunkSize: 2,
          shouldCancel: () => this.runGeneration !== bustedGen,
          onProgress: (done, total) => {
            if (this.runGeneration === bustedGen) this.deps.modal.setReplayProgress(done, total);
          },
          updateVisibility: (pos) => {
            this.deps.worldHandle.updateVisibility(pos);
            this.deps.props.updateVisibilityOnly(pos);
          },
          focusShadowsOn: (pos, refresh) => this.deps.renderer.focusShadowsOn(pos, refresh),
          setReflectorVisible: (vis) => this.deps.roadReflector.setVisible(vis),
          getLiveReflectorVisible: () => this.deps.roadReflector.isVisible(),
        })
          .then((result) => {
            if (this.runGeneration !== bustedGen) return;
            if (result) {
              this.lastReplayGifBytes = result.bytes.byteLength;
              this.deps.modal.setReplayGif(result.blob, result.label);
            } else {
              this.lastReplayGifBytes = 0;
              this.deps.modal.setReplayUnavailable();
            }
          })
          .catch((err) => {
            if (this.runGeneration !== bustedGen) return;
            console.warn('HighlightGifExporter failed:', err);
            this.lastReplayGifBytes = 0;
            this.deps.modal.setReplayUnavailable('REPLAY FAILED');
          })
          .finally(() => {
            if (this.runGeneration === bustedGen) {
              this.isReplayEncoding = false;
            }
          });
      });
    }, 2600);
  };

  startNewRun = async (): Promise<void> => {
    if (this.deps.versionWatcher.reloadIfUpdatePending()) {
      return;
    }
    // Bump generation BEFORE any await so in-flight async GIF encoding cancels immediately
    this.runGeneration++;
    this.isReplayEncoding = false;
    if (this.bustedReceiptTimeout !== null) {
      window.clearTimeout(this.bustedReceiptTimeout);
      this.bustedReceiptTimeout = null;
    }
    this.deps.photoMode.setActive(false);
    this.deps.modal.clearReplay();
    this.deps.modal.closeAll();
    await this.deps.audio.unlock();
    this.deps.props.resetAll();
    this.deps.worldHandle.treeForest.resetAll();
    this.deps.worldHandle.buildingArchitect.resetAll();
    this.deps.getSetpieces()?.reset();
    this.deps.particles.clear();
    this.deps.traffic.reset();
    this.deps.bystanders.reset();
    this.deps.stuntTracker.reset();
    this.deps.powerupManager.reset();
    this.deps.powerupSystem.reset();
    this.deps.guardrails.reset();
    this.deps.duskPools.reset();
    this.deps.missions.reset();
    this.deps.skidMarks.clear();
    this.deps.rollingLogs.reset();
    this.deps.loggingTrailer.reset();
    this.deps.breakableDebris.reset();
    this.deps.worldHandle.utilityPoles.reset();
    this.deps.highlightRecorder.reset();
    this.deps.truckDamage.reset();
    this.deps.jobForms.reset();
    this.deps.truck.reset();
    this.deps.state.setComboWindowMultiplier(1.0);
    const resetJobState = this.deps.jobForms.getState();
    this.deps.hud.setJobForm(
      resetJobState.def,
      resetJobState.activeTier,
      resetJobState.progressHint,
      resetJobState.unlockedForms.length,
    );
    this.deps.hud.setTruckDamage(this.deps.truckDamage.getSnapshot());
    this.deps.police.reset();
    this.deps.chopper.reset();
    this.deps.clearJuice();
    this.deps.newsTicker.reset();
    this.deps.newsTicker.setVisible(true);
    for (const bay of this.deps.worldHandle.repairBays) bay.cooldown = 0;
    for (const r of this.deps.worldHandle.ramps) r.cooldown = 0;
    this.deps.chaseCam.resetBusted();
    this.deps.chaseCam.snapNextFrame();
    this.frameSampleIdx = 0;
    this.frameSampleCount = 0;
    this.qualityGraceFrames = 6;
    this.deps.renderer.setPerformanceTier('high');
    this.deps.state.startRun(this.deps.isTouchDevice);
    this.deps.weatherDirector.reset();
    this.deps.renderer.setWeatherAtmosphere(this.deps.weatherDirector.getSnapshot());
    this.deps.hud.setWeather('dusk', '');
    this.deps.hud.setMissionState(this.deps.missions.getCurrentMission());
    this.lastReplayGifBytes = 0;
    this.deps.onResetCollisionState();
    this.deps.touchControls.setVisible(true);
    this.deps.audio.startRunAudio();
    // Kick off the chase with an iconic startled opening "I'm sorry!"
    this.deps.audio.playApology('t1', true);
    this.deps.truck.triggerApologyVisual();
    void this.deps.versionWatcher.checkForUpdate(false);
  };
}
