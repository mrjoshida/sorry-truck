import * as THREE from 'three';
import type { GraphicsQuality } from '@sorry-truck/shared/core/GraphicsQuality';
import type { WeatherSnapshot, WeatherZoneId } from '../core/WeatherDirector';
import type { GameState } from '../core/GameState';
import type { JobFormManager, JobFormId, JobFormTier } from '../core/JobFormManager';
import type { HighlightRecorder } from '../core/HighlightRecorder';
import type { HeadlightState, TruckDamageModel, WheelId } from '../core/TruckDamageModel';
import type { MissionDirector } from '../core/MissionDirector';
import type { PowerupManager, PowerupType } from '../core/PowerupManager';
import type { StuntTracker } from '../core/StuntTracker';
import type { VersionWatcher } from '@sorry-truck/shared/assets/BuildVersion';
import { BUILD_ID } from '@sorry-truck/shared/assets/BuildVersion';
import type { InputManager } from '@sorry-truck/shared/input/InputManager';
import type { AudioEngine } from '@sorry-truck/shared/audio/AudioEngine';
import type { HudOverlay } from '../ui/HudOverlay';
import type { LeaderboardModal } from '../ui/LeaderboardModal';
import { isValidPhotoFilter, type PhotoFilter, type PhotoMode } from '../ui/PhotoMode';
import type { SceneRenderer } from '../render/SceneRenderer';
import type { PlanarRoadReflector } from '../render/PlanarRoadReflector';
import type { ChaseCamera } from '../render/ChaseCamera';
import type { DuskLightPools } from '../render/DuskLightPools';
import { exportHighlightGif } from '../render/HighlightGifExporter';
import type { WorldUpdateHandle } from '../world/DistrictSpawner';
import type { PropPhysicsPool } from '../world/PropPhysicsPool';
import type { HighwayGuardrails } from '../world/HighwayGuardrails';
import { evaluateChopperSwat } from '../world/MidairCollisionSystem';
import type { BuildingDestructionEvent } from '../world/BuildingArchitect';
import type { BystanderCrowd } from '../entities/BystanderCrowd';
import type { SorryTruck } from '../entities/SorryTruck';
import type { PoliceDirector } from '../entities/PoliceDirector';
import type { NewsChopper } from '../entities/NewsChopper';
import type { RollingLogPool } from '../entities/RollingLogPool';
import type { LoggingTrailer } from '../entities/LoggingTrailer';
import type { SetpieceController } from './SetpieceController';

export interface DebugBridgeDeps {
  state: GameState;
  renderer: SceneRenderer;
  roadReflector: PlanarRoadReflector;
  chaseCam: ChaseCamera;
  duskPools: DuskLightPools;
  worldHandle: WorldUpdateHandle;
  props: PropPhysicsPool;
  guardrails: HighwayGuardrails;
  bystanders: BystanderCrowd;
  truck: SorryTruck;
  police: PoliceDirector;
  chopper: NewsChopper;
  rollingLogs: RollingLogPool;
  loggingTrailer: LoggingTrailer;
  truckDamage: TruckDamageModel;
  jobForms: JobFormManager;
  highlightRecorder: HighlightRecorder;
  missions: MissionDirector;
  powerupManager: PowerupManager;
  stuntTracker: StuntTracker;
  versionWatcher: VersionWatcher;
  input: InputManager;
  audio: AudioEngine;
  hud: HudOverlay;
  modal: LeaderboardModal;
  photoMode: PhotoMode;
  setpieces: SetpieceController;
  getGraphicsQuality: () => GraphicsQuality;
  applyGraphicsQuality: (q: GraphicsQuality) => void;
  getWeatherState: () => WeatherSnapshot;
  setWeatherOverride: (zone: WeatherZoneId | null, instant?: boolean) => WeatherSnapshot;
  getBroadcastLook: () => PhotoFilter;
  applyBroadcastLook: (look: PhotoFilter, announce: boolean) => void;
  setManualDamageOverride: (val: boolean) => void;
  getPrevWantedStars: () => number;
  setPrevWantedStars: (val: number) => void;
  getPeakAirAlt: () => number;
  setPeakAirAlt: (val: number) => void;
  getLastReplayGifBytes: () => number;
  setLastReplayGifBytes: (val: number) => void;
  getReplayState: () => string;
  isReplayEncoding: () => boolean;
  setImpactFlash: (val: number) => void;
  triggerBusted: () => void;
  startNewRun: () => Promise<void>;
  activatePowerup: (type: PowerupType) => void;
  handleToggleMute: () => boolean;
  handleChopperSwat: (label: string, headline: string, dollars: number, scoreMult: number) => void;
  handleBuildingDestruction: (ev: BuildingDestructionEvent, impactSpeed: number, scoreMult: number) => void;
  handleTrailerDamage: (amount: number) => { shattered: boolean; hp: number; maxHp: number; attached: boolean };
  getPerfSnapshot: () => {
    fps: number;
    frameMsAvg: number;
    frameMsP95: number;
    drawCalls: number;
    mainDrawCalls: number;
    facecamDrawCalls: number;
    triangles: number;
    geometries: number;
    textures: number;
    policeCount: number;
    duskPoolDrawCalls: number;
    perfTier: string;
  };
}

/**
 * Registers the `window.__sorryTruck` QA, automated screenshot, and perf-soak
 * telemetry bridge cleanly outside `src/main.ts`.
 */
export function registerDebugBridge(deps: DebugBridgeDeps): void {
  (window as unknown as Record<string, unknown>).__sorryTruck = {
    getState: () => deps.state.getSnapshot(),
    getGraphicsQuality: () => deps.getGraphicsQuality(),
    setGraphicsQuality: (q: GraphicsQuality) => {
      if (q === 'classic' || q === 'ultra') deps.applyGraphicsQuality(q);
      return deps.getGraphicsQuality();
    },
    getWeatherState: () => deps.getWeatherState(),
    setWeatherOverride: (zone: WeatherZoneId | null, instant = false) =>
      deps.setWeatherOverride(zone, instant),
    getBroadcastLook: () => deps.getBroadcastLook(),
    setBroadcastLook: (look: string) => {
      if (isValidPhotoFilter(look)) deps.applyBroadcastLook(look, false);
      return deps.getBroadcastLook();
    },
    getBystanderStats: () => deps.bystanders.getStats(),
    getTruckDamage: () => deps.truckDamage.getSnapshot(),
    setTruckDamageState: (opts: {
      blownWheels?: WheelId[];
      headlightL?: HeadlightState;
      headlightR?: HeadlightState;
      bumperCrooked01?: number;
      stackRightBent01?: number;
      rightLensMissing?: boolean;
      radiatorSteam?: boolean;
      health?: number;
    }) => {
      deps.setManualDamageOverride(true);
      deps.truckDamage.forceState(opts);
      const dmg = deps.truckDamage.getSnapshot();
      deps.hud.setTruckDamage(dmg);
      return dmg;
    },
    triggerPitStopRepair: (full = true) => {
      deps.setManualDamageOverride(false);
      deps.truckDamage.startPitStopRepair(full);
      if (deps.loggingTrailer.isAttached()) deps.loggingTrailer.repairFull();
      deps.audio.playPitStopWrench();
      return deps.truckDamage.getSnapshot();
    },
    getJobFormState: () => deps.jobForms.getState(),
    setJobForm: (id: JobFormId, tier?: JobFormTier) => {
      const targetTier: JobFormTier = tier === 2 ? 2 : 1;
      if (deps.jobForms.setActiveForm(id, true, targetTier === 2)) {
        const st = deps.jobForms.getState();
        deps.truck.setJobForm(st.activeForm, st.activeTier);
        deps.state.setComboWindowMultiplier(deps.jobForms.getComboWindowMultiplier());
        deps.loggingTrailer.setAttached(
          deps.jobForms.hasLoggingTrailer(),
          deps.truck.getPosition(),
          deps.truck.getForward(),
          deps.truck.getAltitude(),
        );
        const hintText =
          deps.jobForms.isTimberBossActive() && deps.loggingTrailer.isAttached()
            ? `TRAILER ${Math.round(deps.loggingTrailer.getHealth())}% · WHIP`
            : st.progressHint;
        deps.hud.setJobForm(st.def, st.activeTier, hintText, st.unlockedForms.length);
      }
      return deps.jobForms.getState();
    },
    addTestTreesFelled: (count: number) => {
      const n = Math.max(0, Math.floor(count));
      for (let i = 0; i < n; i++) deps.state.registerTreeFelled();
      return deps.state.getSnapshot().treesFelled;
    },
    getTrailerState: () => deps.loggingTrailer.getState(),
    getApologyDebugState: () => {
      const st = deps.state.getSnapshot();
      const tPos = deps.truck.getPosition();
      const poses = deps.police.sampleNearestPoses(tPos, 10);
      let minPoliceDist = Infinity;
      for (const p of poses) {
        const d = Math.hypot(p.pos[0] - tPos.x, p.pos[1] - tPos.y, p.pos[2] - tPos.z);
        if (d < minPoliceDist) minPoliceDist = d;
      }
      return {
        shockwaveActive: deps.truck.isShockwaveActive(),
        shockwaveCooldown: st.shockwaveCooldown,
        policeCount: poses.length,
        minPoliceDist: Number.isFinite(minPoliceDist) ? Number(minPoliceDist.toFixed(2)) : null,
      };
    },
    damageTrailer: (amount: number) => deps.handleTrailerDamage(amount),
    dropTestLog: () => {
      const ok = deps.rollingLogs.dropLog(
        deps.truck.getPosition(),
        deps.truck.getForward(),
        deps.truck.getVelocity(),
        true,
      );
      if (ok) deps.audio.playLogDrop();
      return ok;
    },
    triggerTestChopperSwat: () => {
      for (let i = 0; i < 12; i++) deps.state.registerSmash(25000, 'SOAK');
      deps.setPrevWantedStars(Math.max(deps.getPrevWantedStars(), 4));
      deps.chopper.positionLowAheadForTest(deps.truck.getPosition(), deps.truck.getForward(), 4.2, 1.5);
      deps.truck.launchJump(14);
      const res = evaluateChopperSwat({
        truckPos: deps.truck.getPosition().clone().addScaledVector(deps.truck.getPosition().normalize(), 4.0),
        truckAlt: 4.0,
        chopperPos: deps.chopper.getWorldPosition(new THREE.Vector3()),
        chopperActive: true,
        chopperSwatted: false,
        apologyBurstActive: true,
      });
      if (res.swatted) {
        deps.handleChopperSwat(res.label, res.headline, res.dollars, deps.powerupManager.getScoreMultiplier());
      }
      return {
        swatted: deps.chopper.isSwatted(),
        jobForm: deps.jobForms.getActiveForm(),
      };
    },
    triggerTestAirSlam: () => {
      deps.truck.launchJump(17.5);
      deps.setPeakAirAlt(Math.max(deps.getPeakAirAlt(), 6.2));
      return { launched: true, peakAirAlt: deps.getPeakAirAlt() };
    },
    getStuntState: () => deps.stuntTracker.getState(),
    triggerTestSpinJump: (upSpeed = 16.5) => {
      const safeUp = Number.isFinite(upSpeed) ? Math.max(0, Math.min(35, upSpeed)) : 16.5;
      deps.truck.launchJump(safeUp);
      return { launched: true, upSpeed: safeUp };
    },
    getNearestUtilityPole: () => {
      const p = deps.worldHandle.utilityPoles.getNearestIntactPosition(deps.truck.getPosition());
      if (!p) return null;
      const n = p.clone().normalize();
      return {
        lat: Math.asin(Math.max(-1, Math.min(1, n.y))),
        lon: Math.atan2(n.x, n.z),
        x: p.x,
        y: p.y,
        z: p.z,
      };
    },
    getHighlightSummary: () => ({
      ...deps.highlightRecorder.getSummary(),
      hasReplayGif: deps.getLastReplayGifBytes() > 0,
      replayGifBytes: deps.getLastReplayGifBytes(),
      replayState: deps.getReplayState(),
      isReplayEncoding: deps.isReplayEncoding(),
    }),
    exportHighlightGifNow: () => {
      const clip = deps.highlightRecorder.getBestClip();
      if (clip.frames.length === 0) {
        return { ok: false, bytes: 0, frameCount: 0, label: clip.label, base64: '' };
      }
      const res = exportHighlightGif({
        clip,
        renderer: deps.renderer.renderer,
        scene: deps.renderer.scene,
        truck: deps.truck,
        police: deps.police,
        chopper: deps.chopper,
        trailer: deps.loggingTrailer,
        rollingLogs: deps.rollingLogs,
        updateVisibility: (pos) => {
          deps.worldHandle.updateVisibility(pos);
          deps.props.updateVisibilityOnly(pos);
        },
        focusShadowsOn: (pos, refresh) => deps.renderer.focusShadowsOn(pos, refresh),
        setReflectorVisible: (vis) => deps.roadReflector.setVisible(vis),
        getLiveReflectorVisible: () => deps.roadReflector.isVisible(),
      });
      if (!res) {
        return { ok: false, bytes: 0, frameCount: 0, label: clip.label, base64: '' };
      }
      deps.setLastReplayGifBytes(res.bytes.byteLength);
      let bin = '';
      for (let i = 0; i < res.bytes.length; i += 8192) {
        bin += String.fromCharCode(...res.bytes.subarray(i, i + 8192));
      }
      return {
        ok: true,
        bytes: res.bytes.byteLength,
        frameCount: res.frameCount,
        label: res.label,
        base64: btoa(bin),
      };
    },
    teleportTo: (lat: number, lon: number, headingRad = 0) => {
      deps.truck.teleportTo(lat, lon, headingRad);
      deps.chaseCam.snapNextFrame();
      const p = deps.truck.getPosition();
      deps.worldHandle.updateVisibility(p);
      deps.props.updateVisibilityOnly(p);
    },
    teleportFacing: (lat: number, lon: number, targetLat: number, targetLon: number) => {
      deps.truck.teleportFacing(lat, lon, targetLat, targetLon);
      deps.chaseCam.snapNextFrame();
      const p = deps.truck.getPosition();
      deps.worldHandle.updateVisibility(p);
      deps.props.updateVisibilityOnly(p);
    },
    getBuildInfo: () => ({ buildId: BUILD_ID, updateAvailable: deps.versionWatcher.isUpdateAvailable() }),
    toggleInfoModal: () => deps.modal.toggleInfo(),
    isInfoOpen: () => deps.modal.isInfoOpen(),
    forceBusted: () => {
      if (deps.state.getSnapshot().phase === 'playing') {
        deps.state.forceBusted();
        deps.triggerBusted();
      }
    },
    triggerApology: () => deps.input.queueApologize(),
    triggerHorn: () => deps.input.queueHorn(),
    boostToFiveStars: () => {
      for (let i = 0; i < 12; i++) deps.state.registerSmash(25000, 'SOAK');
    },
    applyDamage: (amount: number) => {
      const busted = deps.state.applyDamage(amount);
      deps.truck.triggerWince(Math.min(1, amount / 25));
      deps.setImpactFlash(0.75);
      if (busted) deps.triggerBusted();
    },
    startRun: () => deps.startNewRun(),
    grantPowerup: (type: PowerupType) => {
      if (deps.state.getSnapshot().phase === 'playing') deps.activatePowerup(type);
    },
    getActivePowerups: () => deps.powerupManager.getActivePowerups(),
    getCanopyState: () => deps.setpieces.canopyCollapse.getState(),
    getWaterTowerState: () => deps.setpieces.waterTowerCollapse.getState(),
    getSetpiecesState: () => deps.setpieces.getSetpiecesState(),
    triggerSetpiece: (
      kind: 'bridge' | 'lighthouse' | 'silo' | 'billboard' | 'container',
      index = 0,
    ) => {
      const m = deps.powerupManager.getScoreMultiplier();
      const fwd = deps.truck.getForward();
      if (kind === 'bridge') deps.setpieces.triggerBridgeGantryImpact(index, 30, fwd, m, true);
      else if (kind === 'lighthouse') deps.setpieces.triggerLighthouseImpact(30, fwd, m, true);
      else if (kind === 'silo') deps.setpieces.triggerSiloImpact(index, 30, fwd, m, true);
      else if (kind === 'billboard') deps.setpieces.triggerBillboardImpact(index, 30, fwd, m, true);
      else if (kind === 'container') deps.setpieces.triggerContainerStackImpact(index, 30, fwd, m, true);
    },
    triggerWaterTowerHit: (forceOneShot = false) => {
      const wtRig = deps.worldHandle.getWaterTowerRig();
      if (!wtRig) return null;
      deps.setpieces.triggerWaterTowerImpact(
        forceOneShot ? 32 : 18,
        deps.truck.getForward(),
        deps.powerupManager.getScoreMultiplier(),
        forceOneShot,
      );
      return deps.setpieces.waterTowerCollapse.getState();
    },
    getMissionState: () => deps.missions.getCurrentMission(),
    getPhotoModeState: () => deps.photoMode.getState(),
    getAudioState: () => deps.audio.getMusicTelemetry(),
    toggleMute: () => deps.handleToggleMute(),
    togglePhotoMode: (on?: boolean, filter?: PhotoFilter) => {
      const next = typeof on === 'boolean' ? on : !deps.photoMode.isActive();
      deps.photoMode.setActive(next, filter);
      return deps.photoMode.getState();
    },
    demolishNearestBuilding: (demolishableOnly = true) => {
      const pos = deps.truck.getPosition();
      const id =
        deps.worldHandle.buildingArchitect.getNearestBuildingId(pos, {
          demolishableOnly,
          intactOnly: true,
        }) ?? deps.worldHandle.buildingArchitect.getNearestBuildingId(pos, { intactOnly: true });
      if (id === null) return null;
      const ev = deps.worldHandle.buildingArchitect.forceDemolishBuilding(id);
      if (!ev) return null;
      deps.handleBuildingDestruction(ev, 24, deps.powerupManager.getScoreMultiplier());
      return {
        buildingId: id,
        stage: ev.stage,
        demolished: ev.demolished,
        label: ev.label,
        headline: ev.headline,
        dollars: ev.dollars,
        pos: { x: ev.pos.x, y: ev.pos.y, z: ev.pos.z },
      };
    },
    getGuardrailCounts: () => ({
      intact: deps.guardrails.getIntactCount(),
      total: deps.guardrails.getTotalCount(),
      drawCalls: deps.guardrails.getDrawCallCount(),
    }),
    getPerfStats: () => deps.getPerfSnapshot(),
    isRigGlbLoaded: (variant: 'skull' | 'pit-viper' | 'the-pack') =>
      deps.truck.isVariantGlbLoaded(variant),
  };
}
