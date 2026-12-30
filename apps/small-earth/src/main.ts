import './styles.css';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { initSharedAssetLoader } from '@sorry-truck/shared/assets/AssetLoader';
import { SceneRenderer } from './render/SceneRenderer';
import { PlanarRoadReflector } from './render/PlanarRoadReflector';
import { FacecamRenderer } from './render/FacecamRenderer';
import { ParticleSystem } from '@sorry-truck/shared/render/ParticleSystem';
import { SkidMarkRibbon } from './render/SkidMarkRibbon';
import { ChaseCamera } from './render/ChaseCamera';
import { DuskLightPools } from './render/DuskLightPools';
import { JuiceOverlay } from './render/JuiceOverlay';
import { buildSmallEarth } from './world/PlanetBuilder';
import { HarborWater } from './world/HarborWater';
import { WeatherDirector } from './core/WeatherDirector';
import { PropPhysicsPool } from './world/PropPhysicsPool';
import { populateSmallEarth } from './world/DistrictSpawner';
import { PowerupSystem } from './world/PowerupSystem';
import { HighwayGuardrails } from './world/HighwayGuardrails';
import { BreakableDebrisPool } from './world/BreakableDebrisPool';
import { BystanderCrowd } from './entities/BystanderCrowd';
import {
  SorryTruck,
  loadSavedTruckVariant,
  saveTruckVariant,
  type TruckVariant,
} from './entities/SorryTruck';
import { PoliceDirector } from './entities/PoliceDirector';
import { RollingLogPool } from './entities/RollingLogPool';
import { LoggingTrailer } from './entities/LoggingTrailer';
import {
  CivilianTraffic,
  createSharedVehicleKit,
  loadCivilianCarsIntoKit,
} from './entities/CivilianTraffic';
import { NewsChopper } from './entities/NewsChopper';
import { GameState } from './core/GameState';
import { JobFormManager } from './core/JobFormManager';
import { HighlightRecorder } from './core/HighlightRecorder';
import { TruckDamageModel } from './core/TruckDamageModel';
import { BUILD_ID, VersionWatcher } from '@sorry-truck/shared/assets/BuildVersion';
import { InputManager } from '@sorry-truck/shared/input/InputManager';
import { MissionDirector } from './core/MissionDirector';
import { PowerupManager } from './core/PowerupManager';
import { StuntTracker } from './core/StuntTracker';
import { AudioEngine } from '@sorry-truck/shared/audio/AudioEngine';
import { HudOverlay } from './ui/HudOverlay';
import { NewsTicker } from './ui/NewsTicker';
import {
  PhotoMode,
  filterToIndex,
  nextBroadcastLook,
} from './ui/PhotoMode';
import { TouchControls } from './ui/TouchControls';
import { LeaderboardModal } from './ui/LeaderboardModal';
import { saveCitationPostcard } from './ui/TicketPostcard';
import { SetpieceController } from './game/SetpieceController';
import { RunController } from './game/RunController';
import { CollisionDirector } from './game/CollisionDirector';
import { registerDebugBridge } from './game/DebugBridge';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const gameRoot = document.getElementById('game-root')!;
  const hudRoot = document.getElementById('hud-root')!;
  const touchRoot = document.getElementById('touch-root')!;

  let renderer: SceneRenderer;
  try {
    renderer = new SceneRenderer(canvas);
  } catch (err) {
    gameRoot.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:center;width:100%;height:100%;padding:24px;background:#0e1318;color:#f7f3e3;font-family:'Space Mono',monospace;text-align:center;">
        <div style="max-width:440px;border:3px solid #f7f3e3;padding:24px;box-shadow:6px 6px 0 #d91e26;">
          <h1 style="margin:0 0 12px;font-family:'Bungee',Impact,sans-serif;color:#facc15;font-size:1.6rem;">WEBGL UNAVAILABLE</h1>
          <p style="margin:0 0 10px;font-size:0.9rem;line-height:1.5;">This browser blocked or disabled WebGL 3D rendering.</p>
          <p style="margin:0;font-size:0.78rem;color:#9eb0c4;">Enable Graphics / Hardware Acceleration in browser settings, restart the browser, and reload.</p>
        </div>
      </div>
    `;
    console.error('Failed to initialize WebGLRenderer:', err);
    return;
  }

  // Register Draco + KTX2/Basis support on the shared GLTF loader before loading any GLBs
  initSharedAssetLoader(renderer.renderer);

  // Initialize Rapier3D WASM & load civilian car GLB in parallel
  const sharedVehicleKit = createSharedVehicleKit();
  await Promise.all([RAPIER.init(), loadCivilianCarsIntoKit(sharedVehicleKit)]);
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });

  const particles = new ParticleSystem(renderer.scene);
  const skidMarks = new SkidMarkRibbon(renderer.scene);
  const chaseCam = new ChaseCamera();
  const duskPools = new DuskLightPools(renderer.scene);

  // Build 110m Small Earth globe + districts + bystanders + planar wet-road reflector
  const planetMesh = buildSmallEarth(renderer.scene, world, RAPIER);
  const harborWater = new HarborWater(renderer.scene);
  const tmpWaterSunDir = new THREE.Vector3(0.36, 0.42, -0.83).normalize();
  const props = new PropPhysicsPool(world, RAPIER);
  const worldHandle = populateSmallEarth(renderer.scene, world, RAPIER, props, sharedVehicleKit);
  duskPools.setStreetlampPositions(worldHandle.streetlampPositions);
  const buildings = worldHandle.buildings;
  const bystanders = new BystanderCrowd(renderer.scene);
  let truckRef: SorryTruck | null = null;
  const roadReflector = new PlanarRoadReflector(
    renderer.scene,
    renderer.isMobile,
    () => {
      bystanders.group.visible = false;
      skidMarks.mesh.visible = false;
      truckRef?.setShockwaveReflectorHidden(true);
      worldHandle.setReflectorPass(true);
    },
    () => {
      bystanders.group.visible = true;
      skidMarks.mesh.visible = true;
      truckRef?.setShockwaveReflectorHidden(false);
      worldHandle.setReflectorPass(false);
    },
  );
  const facecam = new FacecamRenderer();
  const chopper = new NewsChopper(renderer.scene);
  const breakableDebris = new BreakableDebrisPool(renderer.scene);
  const highlightRecorder = new HighlightRecorder();
  const juice = new JuiceOverlay(gameRoot);
  const newsTicker = new NewsTicker(gameRoot);

  // Load bespoke Blender 5.3.1 hero rigs, police fleet, chopper & world props
  const truck = new SorryTruck(renderer.scene);
  truckRef = truck;
  const rollingLogs = new RollingLogPool(renderer.scene);
  const loggingTrailer = new LoggingTrailer(renderer.scene);
  const truckDamage = new TruckDamageModel();
  const jobForms = new JobFormManager();
  const police = new PoliceDirector(renderer.scene);
  const traffic = new CivilianTraffic(renderer.scene, sharedVehicleKit);
  const stuntTracker = new StuntTracker();
  const powerupManager = new PowerupManager();
  const powerupSystem = new PowerupSystem(renderer.scene);
  const guardrails = new HighwayGuardrails(renderer.scene);
  await Promise.all([
    truck.load(world, RAPIER, loadSavedTruckVariant()),
    police.load(),
    chopper.load(),
    bystanders.load(),
    worldHandle.loadWorldProps(),
  ]);
  const rollingLogTpl = truck.getRollingLogTemplate();
  if (rollingLogTpl) {
    rollingLogs.setTemplate(rollingLogTpl.geometry, rollingLogTpl.material);
  }
  // Cull distant intact props & scenic objects before Frame 0 renders
  props.updateVisibilityOnly(truck.getPosition());
  worldHandle.updateVisibility(truck.getPosition());
  // Pre-compile scene & police shaders during load to prevent mid-chase spawn hitches
  try {
    police.prewarmShaders(renderer.renderer, renderer.scene, renderer.camera);
    renderer.renderer.compile(renderer.scene, renderer.camera);
  } catch {
    // Non-fatal fallback if a driver rejects pre-compile
  }

  const state = new GameState();
  const versionWatcher = new VersionWatcher(BUILD_ID);
  versionWatcher.attachWindowListeners(() => state.getSnapshot().phase === 'title');
  const missions = new MissionDirector();
  const weatherDirector = new WeatherDirector();
  const audio = new AudioEngine();
  const isTouchDevice =
    window.matchMedia('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    window.innerWidth <= 820;

  let runControllerRef: RunController | null = null;
  let setpieces: SetpieceController | null = null;

  const input = new InputManager(() => {
    void audio.unlock();
  });

  const modal = new LeaderboardModal(
    () => {
      void runControllerRef?.startNewRun();
    },
    (snap, truckerName, bestScore, isNewPb, ticketAlibi) =>
      saveCitationPostcard(
        canvas,
        {
          apologiesOwed: snap.apologiesOwed,
          apologiesYelled: snap.apologiesYelled,
          maxStars: snap.maxStars,
          survivalSec: snap.survivalSec,
          bestScore,
          isNewPb,
          propsSmashed: snap.propsSmashed,
          treesFelled: snap.treesFelled,
          buildingsSmashed: snap.buildingsSmashed,
          copsWrecked: snap.copsWrecked,
          distanceMeters: snap.distanceMeters,
          bigAirCount: snap.bigAirCount,
          missionsCompleted: snap.missionsCompleted,
          truckerName,
          ticketAlibi,
        },
        () => renderer.render(),
      ),
    {
      isUpdateAvailable: () => versionWatcher.isUpdateAvailable(),
      reloadNow: () => {
        if (!versionWatcher.reloadIfUpdatePending()) {
          window.location.reload();
        }
      },
    },
  );

  let photoModeRef: PhotoMode | null = null;
  const hud = new HudOverlay(hudRoot, {
    onStart: () => void runControllerRef?.startNewRun(),
    onOpenLeaderboard: () => void modal.openLeaderboard(),
    onApologizeClick: () => input.queueApologize(),
    onCycleCamera: () => {
      const m = chaseCam.cycleMode();
      hud.setCameraLabel(m);
    },
    onToggleMute: () => {
      runControllerRef?.handleToggleMute();
    },
    onTogglePhotoMode: () => input.queuePhotoToggle(),
    onOpenInfo: () => {
      if (state.getSnapshot().phase !== 'busted' && !photoModeRef?.isActive()) {
        modal.toggleInfo();
      }
    },
    onSelectTruck: (variant: TruckVariant) => {
      truck.setVariant(variant);
      saveTruckVariant(variant);
      audio.setRigVariant(variant);
      audio.setEngineProfile(variant === 'the-pack' ? 'vtwin' : 'diesel');
      truck.triggerHornBounce();
      truck.triggerApologyVisual();
    },
    onSelectGraphics: (quality) => {
      runControllerRef?.applyGraphicsQuality(quality);
    },
    onSelectLook: (look) => {
      runControllerRef?.applyBroadcastLook(look, false);
    },
    onCycleLook: () => {
      if (!runControllerRef) return;
      runControllerRef.applyBroadcastLook(nextBroadcastLook(runControllerRef.getBroadcastLook()), true);
    },
    onCycleJobForm: () => {
      input.queueJobFormCycle();
    },
  });

  const touchControls = new TouchControls(touchRoot, input);
  touchControls.setVisible(false);

  const photoMode = new PhotoMode({
    root: gameRoot,
    canvas,
    onActiveChange: (active) => {
      const playing = state.getSnapshot().phase === 'playing';
      hud.setPhotoHidden(active);
      newsTicker.setVisible(!active && playing);
      touchControls.setVisible(!active && playing);
      if (active) {
        juice.clear();
        audio.updateChopperAudio(false, 999);
      } else if (runControllerRef) {
        renderer.setFilterMode(filterToIndex(runControllerRef.getBroadcastLook()));
      }
    },
    onFilterChange: (filter) => {
      renderer.setFilterMode(filterToIndex(filter));
    },
    onSnap: () => {
      audio.playCameraShutter();
    },
    onBeforeCapture: () => {
      renderer.setFilterMode(photoMode.getFilterModeIndex());
      renderer.render();
    },
  });
  photoModeRef = photoMode;

  const maxAnisotropy = Math.min(16, renderer.renderer.capabilities.getMaxAnisotropy());
  let collisionDirectorRef: CollisionDirector | null = null;
  const runController = new RunController({
    renderer,
    roadReflector,
    facecam,
    particles,
    skidMarks,
    chaseCam,
    duskPools,
    worldHandle,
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
    versionWatcher,
    input,
    audio,
    hud,
    newsTicker,
    modal,
    photoMode,
    touchControls,
    planetMesh,
    harborWater,
    sharedVehicleKit,
    maxAnisotropy,
    isTouchDevice,
    clearJuice: () => juice.clear(),
    getSetpieces: () => setpieces,
    onResetCollisionState: () => collisionDirectorRef?.resetPerRun(),
    onClearDriftRoll: () => collisionDirectorRef?.setLastDriftRoll(0),
    getBustContext: () => collisionDirectorRef?.getBustTelemetry() ?? {},
  });
  runControllerRef = runController;

  const collisionDirector = new CollisionDirector({
    world,
    renderer,
    particles,
    skidMarks,
    chaseCam,
    duskPools,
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
    onTriggerBusted: runController.triggerBusted,
    onStartNewRun: runController.startNewRun,
    onToggleMute: () => runController.handleToggleMute(),
  });
  collisionDirectorRef = collisionDirector;

  hud.setSelectedTruck(truck.getVariant());
  hud.setBroadcastLook(runController.getBroadcastLook());
  renderer.setFilterMode(filterToIndex(runController.getBroadcastLook()));
  audio.setRigVariant(truck.getVariant());
  audio.setEngineProfile(truck.getVariant() === 'the-pack' ? 'vtwin' : 'diesel');
  hud.setGraphicsQuality(runController.getGraphicsQuality());
  hud.bindMuteToggle(() => {
    runController.handleToggleMute();
  });
  input.setOnToggleMute(() => {
    runController.handleToggleMute();
  });
  hud.setMuted(audio.isMuted());
  if (runController.getGraphicsQuality() !== 'classic') {
    runController.applyGraphicsQuality(runController.getGraphicsQuality());
  }

  setpieces = new SetpieceController({
    worldHandle,
    state,
    powerupManager,
    highlightRecorder,
    audio,
    newsTicker,
    juice,
    particles,
    chaseCam,
    truck,
    police,
    chopper,
    bystanders,
    traffic,
    handleCruiserWreck: collisionDirector.handleCruiserWreck,
    handleRampBackHit: collisionDirector.handleRampBackHit,
    setImpactFlash: (v) => collisionDirector.setImpactFlash(v),
    setHitStop: (v) => collisionDirector.setHitStopTimer(v),
    holdPriorityHeadline: (sec) => collisionDirector.holdPriorityHeadline(sec),
  });
  collisionDirector.setSetpieces(setpieces);

  registerDebugBridge({
    state,
    renderer,
    roadReflector,
    chaseCam,
    duskPools,
    worldHandle,
    props,
    guardrails,
    bystanders,
    truck,
    police,
    chopper,
    rollingLogs,
    loggingTrailer,
    truckDamage,
    jobForms,
    highlightRecorder,
    missions,
    powerupManager,
    stuntTracker,
    versionWatcher,
    input,
    audio,
    hud,
    modal,
    photoMode,
    setpieces,
    getGraphicsQuality: () => runController.getGraphicsQuality(),
    applyGraphicsQuality: (q) => runController.applyGraphicsQuality(q),
    getWeatherState: () => weatherDirector.getSnapshot(),
    setWeatherOverride: (zone, instant) => {
      const ws = weatherDirector.setOverride(zone, instant);
      renderer.setWeatherAtmosphere(ws);
      hud.setWeather(ws.zone, ws.label);
      return ws;
    },
    getBroadcastLook: () => runController.getBroadcastLook(),
    applyBroadcastLook: (look, announce) => runController.applyBroadcastLook(look, announce),
    setManualDamageOverride: (v) => collisionDirector.setManualDamageOverride(v),
    getPrevWantedStars: () => collisionDirector.getPrevWantedStars(),
    setPrevWantedStars: (v) => collisionDirector.setPrevWantedStars(v),
    getPeakAirAlt: () => collisionDirector.getPeakAirAlt(),
    setPeakAirAlt: (v) => collisionDirector.setPeakAirAlt(v),
    getLastReplayGifBytes: () => runController.getLastReplayGifBytes(),
    setLastReplayGifBytes: (v) => runController.setLastReplayGifBytes(v),
    getReplayState: () => modal.getReplayState(),
    isReplayEncoding: () => runController.isReplayEncodingNow(),
    setImpactFlash: (v) => collisionDirector.setImpactFlash(v),
    triggerBusted: runController.triggerBusted,
    startNewRun: runController.startNewRun,
    activatePowerup: collisionDirector.activatePowerup,
    handleToggleMute: () => runController.handleToggleMute(),
    handleChopperSwat: collisionDirector.handleChopperSwat,
    handleBuildingDestruction: collisionDirector.handleBuildingDestruction,
    handleTrailerDamage: collisionDirector.handleTrailerDamage,
    getPerfSnapshot: () => runController.getPerfSnapshot(),
  });

  // Variable-refresh simulation + render loop
  let prevMs = performance.now();
  let elapsedSec = 0;
  const readyRepairPositions: THREE.Vector3[] = [];

  const frame = (nowMs: number) => {
    const rawDtMs = Math.max(0, nowMs - prevMs);
    const dt = Math.min(0.05, rawDtMs / 1000);
    prevMs = nowMs;
    runController.recordFrameAndAdaptQuality(rawDtMs);
    elapsedSec += dt;

    const { isPhoto, isModalPaused } = runController.handleFrameInputs();
    if (!isPhoto && !isModalPaused) {
      collisionDirector.setActiveSlowMoScale(setpieces ? setpieces.updateAnimations(dt) : 1.0);
      if (collisionDirector.getHitStopTimer() > 0) {
        collisionDirector.tickHitStop(dt);
      } else {
        const effectiveDt = dt * collisionDirector.getActiveSlowMoScale();
        if (effectiveDt > 0.0001) {
          const steps = Math.max(1, Math.min(3, Math.ceil(effectiveDt / 0.02)));
          const subDt = effectiveDt / steps;
          for (let s = 0; s < steps; s++) {
            collisionDirector.stepFixed(subDt, elapsedSec);
          }
        }
      }
    }

    const snap = state.getSnapshot();
    const isBusted = snap.phase === 'busted';
    runController.syncFacecamPhase(snap.phase);

    const jawOpen = isPhoto ? 0 : audio.getJawOpen01(dt, isBusted);
    collisionDirector.setLastJawOpen(jawOpen);
    if (!isPhoto) truck.setJawOpen(jawOpen);

    const truckPos = truck.getPosition();
    const truckFwd = truck.getForward();
    const policePositions = police.getPositions();
    const activePowerups = powerupManager.getActivePowerups();
    const activePowerupColorHex = activePowerups.length > 0 ? activePowerups[0].color : null;

    duskPools.update(
      isPhoto ? 0 : dt,
      truckPos,
      truckFwd,
      truck.isHeadlightsIntact(),
      activePowerupColorHex,
      policePositions,
    );

    const chopperAudible = !isPhoto && snap.phase === 'playing' && chopper.group.visible;
    audio.updateChopperAudio(
      chopperAudible,
      chopperAudible ? chopper.group.position.distanceTo(truckPos) : 999,
    );

    worldHandle.updateVisibility(truckPos);

    const perfTier = renderer.getPerformanceTier();
    const frameIndex = runController.getFrameIndex();
    const showReflector = (perfTier === 'high' && chaseCam.mode !== 'chopper') || isPhoto;
    roadReflector.setVisible(showReflector);
    if (showReflector) {
      const reflectCadence = runController.getGraphicsQuality() === 'ultra' ? 2 : 3;
      roadReflector.update(truckPos, truckFwd, isPhoto || frameIndex % reflectCadence === 1);
    }

    if (snap.phase !== 'title') {
      const ws = weatherDirector.update(
        isPhoto ? 0 : dt,
        truckPos.x,
        truckPos.y,
        truckPos.z,
        snap.wantedStars,
      );
      renderer.setWeatherAtmosphere(ws);
      hud.setWeather(ws.zone, ws.label);
    }

    renderer.setGradingState(
      elapsedSec,
      Math.min(1, truck.getSpeed() / 34),
      collisionDirector.getImpactFlash(),
      collisionDirector.getBustedBlend(),
      isPhoto ? photoMode.getFilterModeIndex() : filterToIndex(runController.getBroadcastLook()),
    );
    if (isPhoto) {
      photoMode.applyCamera(renderer.camera, truckPos, truckFwd, dt, input.getHeldKeys());
    } else {
      chaseCam.update(
        renderer.camera,
        dt,
        truckPos,
        truckFwd,
        truck.getSpeed(),
        snap.phase,
        truck.getAltitude(),
        snap.phase === 'playing' ? collisionDirector.getLastDriftRoll() : 0,
        snap.phase === 'playing' && powerupManager.hasTurboEspresso(),
      );
    }
    const shadowInterval = perfTier === 'low' ? 6 : perfTier === 'medium' ? 4 : 2;
    renderer.focusShadowsOn(truckPos, isPhoto || frameIndex % shadowInterval === 0);
    const sunDir = renderer.getSunDir(tmpWaterSunDir);
    harborWater.update(elapsedSec, sunDir);
    worldHandle.treeForest.updateGraphicsVisuals(elapsedSec, sunDir);
    renderer.renderer.info.reset();
    renderer.render();
    const mainCalls = renderer.renderer.info.render.calls;
    let totalTriangles = renderer.renderer.info.render.triangles;

    juice.render(
      dt,
      renderer.camera,
      Math.min(1, truck.getSpeed() / 34),
      snap.phase === 'playing' && !isPhoto,
    );

    readyRepairPositions.length = 0;
    for (let i = 0; i < worldHandle.repairBays.length; i++) {
      const b = worldHandle.repairBays[i];
      if (b.cooldown <= 0) readyRepairPositions.push(b.pos);
    }
    hud.update(
      snap,
      truck.getSpeed(),
      truckPos,
      truckFwd,
      policePositions,
      props.getGasPumpPositions(),
      elapsedSec,
      readyRepairPositions,
      powerupSystem.getActiveRadarPoints(),
      activePowerups,
    );
    touchControls.setSorryCooldown(snap.shockwaveCooldown);
    hud.setMissionState(missions.getCurrentMission());
    hud.setTruckDamage(truckDamage.getSnapshot());
    hud.setFacecamState(jawOpen, truck.isWincing(), snap, elapsedSec);

    if (snap.phase !== 'title' && !isPhoto) {
      facecam.render(
        renderer.renderer,
        renderer.scene,
        hud.getFacecamViewportEl(),
        (outPos, outLook, outUp) => truck.getFacecamTransform(outPos, outLook, outUp),
        jawOpen,
      );
      totalTriangles = renderer.renderer.info.render.triangles;
      runController.setDrawStats(mainCalls, renderer.renderer.info.render.calls, totalTriangles, true);
    } else {
      runController.setDrawStats(mainCalls, mainCalls, totalTriangles, false);
    }

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

void bootstrap();
