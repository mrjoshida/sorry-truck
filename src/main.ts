import './styles.css';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { SceneRenderer } from './render/SceneRenderer';
import { PlanarRoadReflector } from './render/PlanarRoadReflector';
import { FacecamRenderer } from './render/FacecamRenderer';
import { ParticleSystem } from './render/ParticleSystem';
import { SkidMarkRibbon } from './render/SkidMarkRibbon';
import { ChaseCamera } from './render/ChaseCamera';
import { DuskLightPools } from './render/DuskLightPools';
import { JuiceOverlay } from './render/JuiceOverlay';
import { buildSmallEarth, applyPlanetGraphicsQuality } from './world/PlanetBuilder';
import { HarborWater } from './world/HarborWater';
import {
  type GraphicsQuality,
  loadSavedGraphicsQuality,
  saveGraphicsQuality,
} from './core/GraphicsQuality';
import { PropPhysicsPool } from './world/PropPhysicsPool';
import { populateSmallEarth } from './world/DistrictSpawner';
import { CanopyCollapse } from './world/CanopyCollapse';
import {
  WATER_TOWER_FLOOD_PUSH_RADIUS_M,
  WATER_TOWER_FLOOD_WRECK_RADIUS_M,
  WaterTowerCollapse,
} from './world/WaterTowerCollapse';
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
} from './world/WorldSetpieces';
import { surfaceTransformMatrix } from './world/PlanetMath';
import { evaluateDirectionalRamp, getCanopyRampDirection } from './world/RampPhysics';
import { PowerupSystem } from './world/PowerupSystem';
import { HighwayGuardrails } from './world/HighwayGuardrails';
import { BreakableDebrisPool } from './world/BreakableDebrisPool';
import {
  evaluateAirSlam,
  evaluateChopperSwat,
  evaluateRooftopShear,
} from './world/MidairCollisionSystem';
import type { BuildingDestructionEvent } from './world/BuildingArchitect';
import { BystanderCrowd } from './entities/BystanderCrowd';
import {
  SorryTruck,
  loadSavedTruckVariant,
  saveTruckVariant,
  type TruckVariant,
} from './entities/SorryTruck';
import { PoliceDirector, type CruiserWreckCause } from './entities/PoliceDirector';
import { RollingLogPool, LOG_HIT_RADIUS_M } from './entities/RollingLogPool';
import {
  CivilianTraffic,
  applyVehicleKitGraphicsQuality,
  createSharedVehicleKit,
  loadCivilianCarsIntoKit,
} from './entities/CivilianTraffic';
import { NewsChopper } from './entities/NewsChopper';
import { GameState } from './core/GameState';
import { JobFormManager, type JobFormId } from './core/JobFormManager';
import { HighlightRecorder } from './core/HighlightRecorder';
import { TruckDamageModel, type HeadlightState, type WheelId } from './core/TruckDamageModel';
import { BUILD_ID, VersionWatcher } from './core/BuildVersion';
import { InputManager } from './core/InputManager';
import { MissionDirector, type MissionEventType } from './core/MissionDirector';
import { PowerupManager, type PowerupType } from './core/PowerupManager';
import { StuntTracker, triggerHaptic } from './core/StuntTracker';
import { AudioEngine } from './audio/AudioEngine';
import { HudOverlay } from './ui/HudOverlay';
import { NewsTicker } from './ui/NewsTicker';
import {
  PhotoMode,
  filterToIndex,
  getBroadcastLookLabel,
  isValidPhotoFilter,
  loadSavedBroadcastLook,
  nextBroadcastLook,
  saveBroadcastLook,
  type PhotoFilter,
} from './ui/PhotoMode';
import { TouchControls } from './ui/TouchControls';
import { LeaderboardModal } from './ui/LeaderboardModal';
import { saveCitationPostcard } from './ui/TicketPostcard';
import { exportHighlightGif } from './render/HighlightGifExporter';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const gameRoot = document.getElementById('game-root')!;
  const hudRoot = document.getElementById('hud-root')!;
  const touchRoot = document.getElementById('touch-root')!;

  // Initialize Rapier3D WASM & load civilian car GLB in parallel (zero double-geometry churn!)
  const sharedVehicleKit = createSharedVehicleKit();
  await Promise.all([RAPIER.init(), loadCivilianCarsIntoKit(sharedVehicleKit)]);
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });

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
  const particles = new ParticleSystem(renderer.scene);
  const skidMarks = new SkidMarkRibbon(renderer.scene);
  const chaseCam = new ChaseCamera();
  const duskPools = new DuskLightPools(renderer.scene);

  // Build 110m Small Earth globe + 5 lived-in districts + bystanders + planar wet-road reflector
  const planetMesh = buildSmallEarth(renderer.scene, world, RAPIER);
  const harborWater = new HarborWater(renderer.scene);
  const tmpWaterSunDir = new THREE.Vector3(0.36, 0.42, -0.83).normalize();
  const props = new PropPhysicsPool(world, RAPIER);
  const worldHandle = populateSmallEarth(renderer.scene, world, RAPIER, props, sharedVehicleKit);
  duskPools.setStreetlampPositions(worldHandle.streetlampPositions);
  const buildings = worldHandle.buildings;
  const bystanders = new BystanderCrowd(renderer.scene);
  const roadReflector = new PlanarRoadReflector(
    renderer.scene,
    renderer.isMobile,
    () => {
      bystanders.group.visible = false;
      skidMarks.mesh.visible = false;
      worldHandle.setReflectorPass(true);
    },
    () => {
      bystanders.group.visible = true;
      skidMarks.mesh.visible = true;
      worldHandle.setReflectorPass(false);
    },
  );
  const facecam = new FacecamRenderer();
  const chopper = new NewsChopper(renderer.scene);
  const breakableDebris = new BreakableDebrisPool(renderer.scene);
  const highlightRecorder = new HighlightRecorder();
  const juice = new JuiceOverlay(gameRoot);
  const newsTicker = new NewsTicker(gameRoot);

  // Load bespoke Blender 5.3.1 hero truck, police SUV, SWAT van, news chopper & world props
  const truck = new SorryTruck(renderer.scene);
  const rollingLogs = new RollingLogPool(renderer.scene);
  const truckDamage = new TruckDamageModel();
  const jobForms = new JobFormManager();
  const police = new PoliceDirector(renderer.scene);
  const traffic = new CivilianTraffic(renderer.scene, sharedVehicleKit);
  const canopyCollapse = new CanopyCollapse(4);
  const waterTowerCollapse = new WaterTowerCollapse();
  const bridgeGantryCollapse = new BridgeGantryCollapse();
  const lighthouseCollapse = new LighthouseCollapse();
  const siloBursts = worldHandle.getSiloRigs().map(() => new SiloDustBurst());
  const billboardDrops = worldHandle.getBillboardRigs().map(() => new BillboardDrop());
  const containerRamps = worldHandle.getContainerStackRigs().map(() => new ContainerStackRamp());
  const tmpSetpieceMatA = new THREE.Matrix4();
  const tmpSetpieceMatB = new THREE.Matrix4();
  const tmpSetpiecePos = new THREE.Vector3();
  const tmpSetpieceQuat = new THREE.Quaternion();
  const tmpSetpieceEuler = new THREE.Euler();
  const tmpSetpieceScale = new THREE.Vector3(1, 1, 1);
  const containerDirtyLast = containerRamps.map(() => false);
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
  // Cull distant intact props & scenic objects before Frame 0 renders!
  props.updateVisibilityOnly(truck.getPosition());
  worldHandle.updateVisibility(truck.getPosition());
  // Pre-compile scene & police shaders during load to prevent 100-130ms mid-chase spawn hitches.
  try {
    police.prewarmShaders(renderer.renderer, renderer.scene, renderer.camera);
    renderer.renderer.compile(renderer.scene, renderer.camera);
  } catch {
    // Non-fatal fallback if a driver rejects pre-compile.
  }

  const state = new GameState();
  const versionWatcher = new VersionWatcher(BUILD_ID);
  versionWatcher.attachWindowListeners(() => state.getSnapshot().phase === 'title');
  const missions = new MissionDirector();
  const audio = new AudioEngine();

  let bustedReceiptTimeout: number | null = null;
  let impactFlash = 0;
  let bustedBlend = 0;
  let hitStopTimer = 0;
  let skidTimer = 0;
  let prevBareRims = false;
  let prevWantedStars = 0;
  let priorityHeadlineHoldTimer = 0;
  let initialBestScore = Number(localStorage.getItem('sorry_truck_pb') || '0') || 0;
  let newRecordAnnounced = false;
  let hornCooldown = 0;
  let airborneTimer = 0;
  let peakAirAlt = 0;
  let recentApologyBurstTimer = 0;
  const recentShearIds = new Set<number>();
  let runGeneration = 0;
  let lastJawOpen = 0;
  let lastNearbyPoliceCount = 0;
  let lastReplayGifBytes = 0;
  let activeSlowMoScale = 1.0;
  let lastDriftRoll = 0;
  let gasPumpsExploded = 0;
  let manualDamageOverride = false;
  // Rolling frame-time stats declared before closures & initial graphics-quality apply (prevents TDZ on ultra boot)
  const frameSamples = new Float32Array(120);
  let frameSampleIdx = 0;
  let frameSampleCount = 0;
  let frameIndex = 0;
  let qualityGraceFrames = 0;
  let prevPhaseForFacecam = 'title';
  let lastMainDrawCalls = 0;
  let lastFacecamDrawCalls = 0;
  let lastTotalDrawCalls = 0;
  let lastTriangles = 0;
  const isTouchDevice =
    window.matchMedia('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    window.innerWidth <= 820;

  const triggerBusted = () => {
    lastDriftRoll = 0;
    const bustedGen = runGeneration;
    const highlightClip = highlightRecorder.getBestClip();
    photoMode.setActive(false);
    truck.setBustedDitchPose();
    police.arrangeBustedCircle(truck.getPosition(), truck.getForward());
    chaseCam.resetBusted();
    audio.updateChopperAudio(false, 999);
    audio.triggerBustedSequence();
    newsTicker.pushEvent('busted');
    touchControls.setVisible(false);
    void versionWatcher.checkForUpdate(false);

    if (bustedReceiptTimeout !== null) window.clearTimeout(bustedReceiptTimeout);
    // Let the turntable scratch -> bleak cooling engine silence -> defeated muttering play for 2.6s before stamping BUSTED!
    bustedReceiptTimeout = window.setTimeout(() => {
      if (runGeneration !== bustedGen) return;
      newsTicker.setVisible(false);
      const snap = state.getSnapshot();
      const missionsEl = document.getElementById('rcpt-missions');
      if (missionsEl) missionsEl.textContent = String(snap.missionsCompleted);
      modal.setReplayLoading();
      modal.openBustedReceipt(snap);

      window.requestAnimationFrame(() => {
        if (runGeneration !== bustedGen) return;
        try {
          if (highlightClip.frames.length === 0) {
            lastReplayGifBytes = 0;
            modal.setReplayUnavailable();
            return;
          }
          const result = exportHighlightGif({
            clip: highlightClip,
            renderer: renderer.renderer,
            scene: renderer.scene,
            truck,
            police,
            chopper,
            updateVisibility: (pos) => {
              worldHandle.updateVisibility(pos);
              props.updateVisibilityOnly(pos);
            },
            focusShadowsOn: (pos, refresh) => renderer.focusShadowsOn(pos, refresh),
            setReflectorVisible: (vis) => roadReflector.setVisible(vis),
            getLiveReflectorVisible: () => roadReflector.isVisible(),
          });
          if (runGeneration !== bustedGen) return;
          if (result) {
            lastReplayGifBytes = result.bytes.byteLength;
            modal.setReplayGif(result.blob, result.label);
          } else {
            lastReplayGifBytes = 0;
            modal.setReplayUnavailable();
          }
        } catch (err) {
          console.warn('HighlightGifExporter failed:', err);
          lastReplayGifBytes = 0;
          modal.setReplayUnavailable('REPLAY FAILED');
        }
      });
    }, 2600);
  };

  const startNewRun = async () => {
    if (versionWatcher.reloadIfUpdatePending()) {
      return;
    }
    if (bustedReceiptTimeout !== null) {
      window.clearTimeout(bustedReceiptTimeout);
      bustedReceiptTimeout = null;
    }
    photoMode.setActive(false);
    modal.clearReplay();
    modal.closeAll();
    await audio.unlock();
    props.resetAll();
    worldHandle.treeForest.resetAll();
    worldHandle.buildingArchitect.resetAll();
    canopyCollapse.reset();
    waterTowerCollapse.reset();
    bridgeGantryCollapse.reset();
    lighthouseCollapse.reset();
    for (const s of siloBursts) s.reset();
    for (const b of billboardDrops) b.reset();
    for (const c of containerRamps) c.reset();
    containerDirtyLast.fill(false);
    stuntTracker.reset();
    powerupManager.reset();
    powerupSystem.reset();
    guardrails.reset();
    duskPools.reset();
    missions.reset();
    const canopyRigOnReset = worldHandle.getCanopyRig();
    if (canopyRigOnReset) {
      canopyRigOnReset.roofPivot.position.y = canopyRigOnReset.restRoofY;
      canopyRigOnReset.roofPivot.rotation.z = 0;
      canopyRigOnReset.rampCooldown = 0;
    }
    const wtRigOnReset = worldHandle.getWaterTowerRig();
    if (wtRigOnReset) {
      wtRigOnReset.pivot.rotation.x = 0;
      wtRigOnReset.fallAxisGroup.rotation.y = 0;
      wtRigOnReset.floodRing.visible = false;
      wtRigOnReset.puddleMesh.visible = false;
      wtRigOnReset.collider.demolished = false;
      wtRigOnReset.rapierCollider.setEnabled(true);
      wtRigOnReset.fallDir.copy(wtRigOnReset.forward);
      wtRigOnReset.rampCooldown = 0;
    }
    const brRigOnReset = worldHandle.getBridgeGantryRig();
    if (brRigOnReset) {
      brRigOnReset.gantryPivot.position.y = brRigOnReset.restY;
      brRigOnReset.gantryPivot.rotation.x = 0;
      brRigOnReset.tiltSign = 1;
      brRigOnReset.rampDir.copy(brRigOnReset.forward);
      brRigOnReset.rampCooldown = 0;
      brRigOnReset.hazardCooldown = 0;
    }
    const lhRigOnReset = worldHandle.getLighthouseRig();
    if (lhRigOnReset) {
      lhRigOnReset.pivot.rotation.x = 0;
      lhRigOnReset.fallAxisGroup.rotation.y = 0;
      lhRigOnReset.flashRing.visible = false;
      lhRigOnReset.collider.demolished = false;
      lhRigOnReset.rapierCollider.setEnabled(true);
      lhRigOnReset.fallDir.copy(lhRigOnReset.forward);
      lhRigOnReset.rampCooldown = 0;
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
    const cRigsOnReset = worldHandle.getContainerStackRigs();
    for (const cr of cRigsOnReset) {
      cr.mesh.setMatrixAt(cr.bottomIdx, cr.bottomRestMatrix);
      cr.mesh.setMatrixAt(cr.topIdx, cr.topRestMatrix);
      cr.mesh.instanceMatrix.needsUpdate = true;
      cr.tiltSign = 1;
      cr.rampDir.copy(cr.right);
      cr.collider.demolished = false;
      cr.rapierCollider.setEnabled(true);
      cr.rampCooldown = 0;
    }
    skidMarks.clear();
    rollingLogs.reset();
    breakableDebris.reset();
    worldHandle.utilityPoles.reset();
    highlightRecorder.reset();
    truckDamage.reset();
    jobForms.reset();
    truck.reset();
    hud.setJobForm(jobForms.getState().def);
    hud.setTruckDamage(truckDamage.getSnapshot());
    police.reset();
    chopper.reset();
    juice.clear();
    newsTicker.reset();
    newsTicker.setVisible(true);
    for (const bay of worldHandle.repairBays) bay.cooldown = 0;
    for (const r of worldHandle.ramps) r.cooldown = 0;
    chaseCam.resetBusted();
    state.startRun(isTouchDevice);
    hud.setMissionState(missions.getCurrentMission());
    bustedBlend = 0;
    impactFlash = 0;
    hitStopTimer = 0;
    prevBareRims = false;
    prevWantedStars = 0;
    priorityHeadlineHoldTimer = 0;
    initialBestScore = Number(localStorage.getItem('sorry_truck_pb') || '0') || 0;
    newRecordAnnounced = false;
    hornCooldown = 0;
    airborneTimer = 0;
    peakAirAlt = 0;
    recentApologyBurstTimer = 0;
    recentShearIds.clear();
    runGeneration++;
    lastJawOpen = 0;
    lastNearbyPoliceCount = 0;
    lastReplayGifBytes = 0;
    activeSlowMoScale = 1.0;
    lastDriftRoll = 0;
    gasPumpsExploded = 0;
    manualDamageOverride = false;
    touchControls.setVisible(true);
    audio.startRunAudio();
    // Kick off the chase with an iconic startled opening "I'm sorry!"
    audio.playApology('t1', true);
    truck.triggerApologyVisual();
    void versionWatcher.checkForUpdate(false);
  };

  const input = new InputManager(() => {
    void audio.unlock();
  });

  const modal = new LeaderboardModal(
    () => {
      void startNewRun();
    },
    (snap, truckerName, bestScore, isNewPb) =>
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
        },
        () => renderer.render(),
      ),
  );

  let activeBroadcastLook: PhotoFilter = loadSavedBroadcastLook();
  const applyBroadcastLook = (look: PhotoFilter, announce = false): void => {
    activeBroadcastLook = look;
    saveBroadcastLook(look);
    hud.setBroadcastLook(look);
    renderer.setFilterMode(filterToIndex(look));
    if (announce && state.getSnapshot().phase === 'playing') {
      state.showBanner(`LOOK: ${getBroadcastLookLabel(look)}`);
    }
  };

  const hud = new HudOverlay(hudRoot, {
    onStart: () => void startNewRun(),
    onOpenLeaderboard: () => void modal.openLeaderboard(),
    onApologizeClick: () => input.queueApologize(),
    onCycleCamera: () => {
      const m = chaseCam.cycleMode();
      hud.setCameraLabel(m);
    },
    onToggleMute: () => {
      handleToggleMute();
    },
    onTogglePhotoMode: () => input.queuePhotoToggle(),
    onOpenInfo: () => {
      if (state.getSnapshot().phase !== 'busted' && !photoMode.isActive()) {
        modal.toggleInfo();
      }
    },
    onSelectTruck: (variant: TruckVariant) => {
      truck.setVariant(variant);
      saveTruckVariant(variant);
      truck.triggerHornBounce();
      truck.triggerApologyVisual();
    },
    onSelectGraphics: (quality: GraphicsQuality) => {
      applyGraphicsQuality(quality);
    },
    onCycleLook: () => {
      applyBroadcastLook(nextBroadcastLook(activeBroadcastLook), true);
    },
  });
  hud.setSelectedTruck(truck.getVariant());
  hud.setBroadcastLook(activeBroadcastLook);
  renderer.setFilterMode(filterToIndex(activeBroadcastLook));

  let activeGraphicsQuality: GraphicsQuality = loadSavedGraphicsQuality();
  let appliedGraphicsQuality: GraphicsQuality = 'classic';
  const maxAnisotropy = Math.min(16, renderer.renderer.capabilities.getMaxAnisotropy());
  const applyGraphicsQuality = (quality: GraphicsQuality): void => {
    activeGraphicsQuality = quality;
    saveGraphicsQuality(quality);
    hud.setGraphicsQuality(quality);
    if (quality === appliedGraphicsQuality) return;
    appliedGraphicsQuality = quality;
    frameSampleIdx = 0;
    frameSampleCount = 0;
    qualityGraceFrames = 12;
    renderer.setPerformanceTier('high');
    renderer.setGraphicsQuality(quality);
    roadReflector.setGraphicsQuality(quality);
    duskPools.setGraphicsQuality(quality);
    truck.setGraphicsQuality(quality);
    police.setGraphicsQuality(quality);
    applyVehicleKitGraphicsQuality(sharedVehicleKit, quality);
    worldHandle.treeForest.setGraphicsQuality(quality);
    worldHandle.buildingArchitect.setGraphicsQuality(quality, maxAnisotropy);
    worldHandle.setGraphicsQuality(quality);
    applyPlanetGraphicsQuality(planetMesh, quality, maxAnisotropy);
    harborWater.setGraphicsQuality(quality);
  };
  hud.setGraphicsQuality(activeGraphicsQuality);
  const handleToggleMute = (): boolean => {
    const muted = audio.toggleMute();
    hud.setMuted(muted);
    return muted;
  };
  hud.bindMuteToggle(() => {
    handleToggleMute();
  });
  input.setOnToggleMute(() => {
    handleToggleMute();
  });
  hud.setMuted(audio.isMuted());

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
      } else {
        renderer.setFilterMode(filterToIndex(activeBroadcastLook));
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

  if (activeGraphicsQuality !== 'classic') {
    applyGraphicsQuality(activeGraphicsQuality);
  }

  const recordMissionEvent = (eventType: MissionEventType, amount = 1) => {
    const mc = missions.recordEvent(eventType, amount);
    if (!mc) return;
    const bonus = state.registerMissionComplete(mc.rewardDollars);
    const pPos = truck.getPosition();
    const pUp = pPos.clone().normalize();
    audio.playMissionComplete();
    triggerHaptic([30, 20, 45, 20, 70]);
    newsTicker.pushEvent('powerup', missions.getCompletedCount(), mc.headline);
    priorityHeadlineHoldTimer = 3.0;
    juice.spawnPopup(
      pPos.clone().addScaledVector(pUp, 5.2),
      `+$${bonus.toLocaleString()} ${mc.completedTitle}`,
      '#facc15',
    );
  };

  const activatePowerup = (type: PowerupType) => {
    const def = powerupManager.activate(type);
    const pPos = truck.getPosition();
    const pUp = pPos.clone().normalize();
    audio.playPowerupPickup(type);
    triggerHaptic(type === 'instant_repair' ? [25, 20, 45] : [35, 20, 50]);
    if (type === 'instant_repair') {
      state.repairRig(def.instantHealPct > 0 ? def.instantHealPct : 15);
      truckDamage.startPitStopRepair(false);
      audio.playPitStopWrench();
      particles.emitRepairBurst(pPos, pUp);
    }
    juice.spawnPopup(
      pPos.clone().addScaledVector(pUp, 4.6),
      powerupManager.getPickupPopup(type),
      def.color,
    );
    newsTicker.pushEvent('powerup', undefined, powerupManager.getPickupHeadline(type));
    recordMissionEvent('powerup_grab', 1);
  };

  const handleBuildingDestruction = (
    ev: BuildingDestructionEvent,
    impactSpeed: number,
    scoreMult: number,
  ) => {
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
      priorityHeadlineHoldTimer = 3.0;
      if (state.getSnapshot().buildingsSmashed >= 3 && state.getSnapshot().buildingsSmashed % 3 === 0) {
        state.showBanner('DEMOLITION STREAK!');
      }
      recordMissionEvent('demolish_buildings', 1);
      highlightRecorder.recordEvent('demolition', ev.label);
      chaseCam.addShake(1.75);
      impactFlash = 1.0;
      hitStopTimer = Math.max(hitStopTimer, 0.18);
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
      impactFlash = Math.max(impactFlash, Math.min(1.0, 0.55 + impactSpeed / 28));
      hitStopTimer = Math.max(hitStopTimer, 0.032);
      truck.triggerWince(Math.min(1.0, 0.6 + impactSpeed / 22));
    }
  };

  const handleCruiserWreck = (
    wreck: { pos: THREE.Vector3; up: THREE.Vector3; label: string; dollars: number; cause: CruiserWreckCause },
    scoreMult: number,
  ) => {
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
    priorityHeadlineHoldTimer = Math.max(priorityHeadlineHoldTimer, 2.6);
    chaseCam.addShake(0.95);
    impactFlash = Math.max(impactFlash, 0.75);
    hitStopTimer = Math.max(hitStopTimer, 0.045);
    truck.triggerWince(0.85);
  };

  const triggerWaterTowerImpact = (
    impactSpeed: number,
    fallDirHint: THREE.Vector3,
    scoreMult: number,
    forceOneShot = false,
  ): boolean => {
    const wtRig = worldHandle.getWaterTowerRig();
    if (!wtRig) return false;
    const ev = waterTowerCollapse.registerHit(impactSpeed, forceOneShot);
    if (!ev) return false;

    const wtUp = wtRig.pos.clone().normalize();
    if (ev.type === 'buckle') {
      const awarded = state.registerBonus(ev.dollars * scoreMult, ev.label);
      particles.emitWaterGeyser(wtRig.pos.clone().addScaledVector(wtUp, 1.5), wtUp);
      particles.emitSparks(wtRig.pos.clone().addScaledVector(wtUp, 1.2), wtUp, wtUp, 10);
      juice.spawnPopup(
        wtRig.pos.clone().addScaledVector(wtUp, 4.4),
        `+$${awarded.toLocaleString()} ${ev.label}`,
        '#38bdf8',
      );
      newsTicker.pushEvent('building', undefined, ev.headline);
      priorityHeadlineHoldTimer = Math.max(priorityHeadlineHoldTimer, 2.2);
      chaseCam.addShake(0.55);
      truck.triggerWince(0.55);
      audio.playSmashSfx('building');
      triggerHaptic(35);
      return false;
    }

    // Orient the water tower fall axis away from the truck impact direction
    const dir = fallDirHint.clone().addScaledVector(wtUp, -fallDirHint.dot(wtUp));
    if (dir.lengthSq() < 1e-4) dir.copy(wtRig.forward);
    else dir.normalize();
    wtRig.fallDir.copy(dir);
    const localX = dir.dot(wtRig.right);
    const localZ = -dir.dot(wtRig.forward);
    wtRig.fallAxisGroup.rotation.y = Math.atan2(localX, localZ);
    wtRig.collider.demolished = true;
    wtRig.rapierCollider.setEnabled(false);

    const { awarded, combo } = state.registerSmash(ev.dollars, ev.label, scoreMult);
    audio.playBuildingCollapse();
    audio.notifyMusicCollision('heavy', combo);
    highlightRecorder.recordEvent('landmark', ev.label);
    juice.spawnPopup(
      wtRig.pos.clone().addScaledVector(wtUp, 5.2),
      `+$${awarded.toLocaleString()} ${ev.label}`,
      '#38bdf8',
    );
    state.showBanner('WATER TOWER TOPPLED!');
    newsTicker.pushEvent('building', undefined, ev.headline);
    priorityHeadlineHoldTimer = Math.max(priorityHeadlineHoldTimer, 3.0);
    chaseCam.addShake(1.0);
    impactFlash = 0.8;
    hitStopTimer = Math.max(hitStopTimer, 0.08);
    truck.triggerWince(0.9);
    triggerHaptic([60, 30, 80]);
    return true;
  };

  const triggerBridgeGantryImpact = (
    pierId: number,
    impactSpeed: number,
    hitDirHint: THREE.Vector3,
    scoreMult: number,
    forceOneShot = false,
  ): boolean => {
    const rig = worldHandle.getBridgeGantryRig();
    if (!rig) return false;
    const pierSide: -1 | 1 = pierId === 0 ? -1 : 1;
    const ev = bridgeGantryCollapse.registerPierHit(pierSide, impactSpeed, forceOneShot);
    if (!ev) return false;
    const brUp = rig.pos.clone().normalize();
    if (ev.type === 'buckle') {
      const awarded = state.registerBonus(ev.dollars * scoreMult, ev.label);
      particles.emitSparks(rig.pos.clone().addScaledVector(brUp, 2.0), brUp, brUp, 12);
      juice.spawnPopup(
        rig.pos.clone().addScaledVector(brUp, 5.2),
        `+$${awarded.toLocaleString()} ${ev.label}`,
        '#4ade80',
      );
      newsTicker.pushEvent('building', undefined, ev.headline);
      priorityHeadlineHoldTimer = Math.max(priorityHeadlineHoldTimer, 2.2);
      chaseCam.addShake(0.6);
      truck.triggerWince(0.55);
      audio.playSmashSfx('building');
      triggerHaptic(38);
      return false;
    }
    const dir = hitDirHint.clone().addScaledVector(brUp, -hitDirHint.dot(brUp));
    rig.tiltSign = dir.dot(rig.forward) >= 0 ? 1 : -1;
    rig.rampDir.copy(rig.forward).multiplyScalar(rig.tiltSign);
    const { awarded, combo } = state.registerSmash(ev.dollars, ev.label, scoreMult);
    audio.playBuildingCollapse();
    audio.notifyMusicCollision('demolition', combo);
    highlightRecorder.recordEvent('landmark', ev.label);
    juice.spawnPopup(
      rig.pos.clone().addScaledVector(brUp, 6.2),
      `+$${awarded.toLocaleString()} ${ev.label}`,
      '#4ade80',
    );
    state.showBanner('BRIDGE GANTRY DOWN!');
    newsTicker.pushEvent('building', undefined, ev.headline);
    priorityHeadlineHoldTimer = Math.max(priorityHeadlineHoldTimer, 3.0);
    chaseCam.addShake(1.2);
    impactFlash = 0.85;
    hitStopTimer = Math.max(hitStopTimer, 0.08);
    truck.triggerWince(0.95);
    triggerHaptic([70, 30, 90]);
    return true;
  };

  const triggerLighthouseImpact = (
    impactSpeed: number,
    fallDirHint: THREE.Vector3,
    scoreMult: number,
    forceOneShot = false,
  ): boolean => {
    const rig = worldHandle.getLighthouseRig();
    if (!rig) return false;
    const ev = lighthouseCollapse.registerHit(impactSpeed, forceOneShot);
    if (!ev) return false;
    const lhUp = rig.pos.clone().normalize();
    if (ev.type === 'buckle') {
      const awarded = state.registerBonus(ev.dollars * scoreMult, ev.label);
      particles.emitSparks(rig.pos.clone().addScaledVector(lhUp, 2.2), lhUp, lhUp, 12);
      juice.spawnPopup(
        rig.pos.clone().addScaledVector(lhUp, 5.0),
        `+$${awarded.toLocaleString()} ${ev.label}`,
        '#fef08a',
      );
      newsTicker.pushEvent('building', undefined, ev.headline);
      priorityHeadlineHoldTimer = Math.max(priorityHeadlineHoldTimer, 2.2);
      chaseCam.addShake(0.6);
      truck.triggerWince(0.55);
      audio.playSmashSfx('building');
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

    const { awarded, combo } = state.registerSmash(ev.dollars, ev.label, scoreMult);
    audio.playBuildingCollapse();
    audio.notifyMusicCollision('demolition', combo);
    highlightRecorder.recordEvent('landmark', ev.label);
    juice.spawnPopup(
      rig.pos.clone().addScaledVector(lhUp, 6.2),
      `+$${awarded.toLocaleString()} ${ev.label}`,
      '#fef08a',
    );
    state.showBanner('LIGHTHOUSE TOPPLED!');
    newsTicker.pushEvent('building', undefined, ev.headline);
    priorityHeadlineHoldTimer = Math.max(priorityHeadlineHoldTimer, 3.0);
    chaseCam.addShake(1.1);
    impactFlash = 0.9;
    hitStopTimer = Math.max(hitStopTimer, 0.08);
    truck.triggerWince(0.9);
    triggerHaptic([65, 30, 85]);
    return true;
  };

  const triggerSiloImpact = (
    siloId: number,
    impactSpeed: number,
    fallDirHint: THREE.Vector3,
    scoreMult: number,
    forceOneShot = false,
  ): boolean => {
    const rig = worldHandle.getSiloRigs()[siloId];
    const sm = siloBursts[siloId];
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

    const { awarded, combo } = state.registerSmash(ev.dollars, ev.label, scoreMult);
    audio.playBuildingCollapse();
    audio.notifyMusicCollision('heavy', combo);
    particles.emitExplosion(rig.pos.clone().addScaledVector(sUp, 2.2), sUp);
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2;
      const pPos = rig.pos
        .clone()
        .addScaledVector(rig.right, Math.cos(ang) * 4.5)
        .addScaledVector(rig.forward, Math.sin(ang) * 4.5)
        .addScaledVector(sUp, 1.4);
      particles.emitExhaustSmoke(pPos, sUp, false);
    }
    const blinded = police.applyDustCloud(rig.pos, SILO_DUST_RADIUS_M, SILO_STUN_DURATION_S);
    juice.spawnPopup(
      rig.pos.clone().addScaledVector(sUp, 5.2),
      blinded > 0
        ? `+$${awarded.toLocaleString()} ${ev.label} (${blinded} BLINDED!)`
        : `+$${awarded.toLocaleString()} ${ev.label}`,
      '#fbbf24',
    );
    newsTicker.pushEvent('building', undefined, ev.headline);
    priorityHeadlineHoldTimer = Math.max(priorityHeadlineHoldTimer, 2.8);
    chaseCam.addShake(0.95);
    impactFlash = 0.75;
    truck.triggerWince(0.75);
    triggerHaptic([55, 25, 65]);
    return true;
  };

  const triggerBillboardImpact = (
    bbId: number,
    impactSpeed: number,
    fallDirHint: THREE.Vector3,
    scoreMult: number,
    forceOneShot = false,
  ): boolean => {
    const rig = worldHandle.getBillboardRigs()[bbId];
    const sm = billboardDrops[bbId];
    if (!rig || !sm) return false;
    const ev = sm.registerHit(impactSpeed, forceOneShot);
    if (!ev) return false;
    const bUp = rig.pos.clone().normalize();
    const dir = fallDirHint.clone().addScaledVector(bUp, -fallDirHint.dot(bUp));
    rig.fallSign = dir.dot(rig.forward) >= 0 ? 1 : -1;
    rig.fallDir.copy(rig.forward).multiplyScalar(rig.fallSign);
    rig.collider.demolished = true;
    rig.rapierCollider.setEnabled(false);

    const { awarded, combo } = state.registerSmash(ev.dollars, ev.label, scoreMult);
    audio.playSmashSfx('building_smash');
    audio.notifyMusicCollision('heavy', combo);
    particles.emitSparks(rig.pos.clone().addScaledVector(bUp, 1.5), rig.fallDir, bUp, 14);
    juice.spawnPopup(
      rig.pos.clone().addScaledVector(bUp, 5.2),
      `+$${awarded.toLocaleString()} ${ev.label}`,
      '#4ade80',
    );
    newsTicker.pushEvent('building', undefined, ev.headline);
    priorityHeadlineHoldTimer = Math.max(priorityHeadlineHoldTimer, 2.4);
    chaseCam.addShake(0.75);
    impactFlash = Math.max(impactFlash, 0.55);
    truck.triggerWince(0.6);
    triggerHaptic([45, 25, 45]);
    return true;
  };

  const triggerContainerStackImpact = (
    stackId: number,
    impactSpeed: number,
    hitDirHint: THREE.Vector3,
    scoreMult: number,
    forceOneShot = false,
  ): boolean => {
    const rig = worldHandle.getContainerStackRigs()[stackId];
    const sm = containerRamps[stackId];
    if (!rig || !sm) return false;
    const ev = sm.registerHit(impactSpeed, forceOneShot);
    if (!ev) return false;
    const cUp = rig.pos.clone().normalize();
    const dir = hitDirHint.clone().addScaledVector(cUp, -hitDirHint.dot(cUp));
    rig.tiltSign = dir.dot(rig.right) >= 0 ? 1 : -1;
    rig.rampDir.copy(rig.right).multiplyScalar(rig.tiltSign);
    rig.collider.demolished = true;
    rig.rapierCollider.setEnabled(false);

    const { awarded, combo } = state.registerSmash(ev.dollars, ev.label, scoreMult);
    audio.playSmashSfx('building_smash');
    audio.notifyMusicCollision('heavy', combo);
    particles.emitSparks(rig.pos.clone().addScaledVector(cUp, 1.8), rig.rampDir, cUp, 16);
    juice.spawnPopup(
      rig.pos.clone().addScaledVector(cUp, 4.8),
      `+$${awarded.toLocaleString()} ${ev.label}`,
      '#fb923c',
    );
    newsTicker.pushEvent('building', undefined, ev.headline);
    priorityHeadlineHoldTimer = Math.max(priorityHeadlineHoldTimer, 2.4);
    chaseCam.addShake(0.8);
    impactFlash = Math.max(impactFlash, 0.6);
    truck.triggerWince(0.65);
    triggerHaptic([50, 25, 50]);
    return true;
  };

  const handleRampBackHit = (launchDir: THREE.Vector3, speed: number, upVec: THREE.Vector3): void => {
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

  const handleChopperSwat = (label: string, headline: string, dollars: number, scoreMult: number): void => {
    const chPos = chopper.getWorldPosition(new THREE.Vector3());
    const chUp = chPos.clone().normalize();
    chopper.swat(8.5);
    const { awarded, combo } = state.registerSmash(dollars, label, scoreMult);
    audio.playBuildingCollapse();
    audio.notifyMusicCollision('demolition', combo);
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
    priorityHeadlineHoldTimer = 3.2;
    juice.spawnPopup(
      chPos.clone().addScaledVector(chUp, 3.0),
      `+$${awarded.toLocaleString()} ${label}`,
      '#facc15',
    );
    chaseCam.addShake(1.65);
    impactFlash = 1.0;
    hitStopTimer = Math.max(hitStopTimer, 0.08);
    truck.triggerWince(1.0);
    triggerHaptic([85, 35, 110]);
  };

  const handleUtilityPoleSnap = (ev: { pos: THREE.Vector3; up: THREE.Vector3; dollars: number; label: string }, scoreMult: number): void => {
    const { awarded, combo } = state.registerSmash(ev.dollars, ev.label, scoreMult);
    audio.playGuardrailSplinter();
    audio.notifyMusicCollision('medium', combo);
    particles.emitSparks(ev.pos.clone().addScaledVector(ev.up, 2.2), truck.getForward().negate(), ev.up, 12);
    breakableDebris.burst(ev.pos.clone().addScaledVector(ev.up, 2.6), ev.up, 12, {
      palette: [0x5f422b, 0x4f3623, 0x38bdf8, 0xfef08a],
      inheritVel: truck.getVelocity(),
    });
    highlightRecorder.recordEvent('pole_snap', ev.label);
    juice.spawnPopup(
      ev.pos.clone().addScaledVector(ev.up, 3.8),
      `+$${awarded.toLocaleString()} ${ev.label}`,
      '#38bdf8',
    );
    chaseCam.addShake(0.45);
    impactFlash = Math.max(impactFlash, 0.35);
    triggerHaptic(28);
  };

  const handlePropSmashEvent = (
    ev: import('./world/PropPhysicsPool').PropHitEvent,
    scoreMult: number,
  ): void => {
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
      gasPumpsExploded += 1;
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
      impactFlash = 1.0;
      hitStopTimer = Math.max(hitStopTimer, 0.05);
      truck.triggerWince(1.0);
      triggerHaptic([70, 30, 70]);
      bystanders.scatterFrom(ev.position, 34);
      audio.playApology(state.getVocalTier(), false);

      const canopyRig = worldHandle.getCanopyRig();
      if (canopyRig) {
        for (let pi = 0; pi < canopyRig.pumpPositions.length; pi++) {
          if (ev.position.distanceToSquared(canopyRig.pumpPositions[pi]) < 1.0) {
            const cEv = canopyCollapse.notifyPumpExploded(pi);
            if (cEv?.type === 'sag') {
              newsTicker.pushEvent('canopy', undefined, cEv.headline);
              triggerHaptic([35, 25, 35]);
            } else if (cEv?.type === 'collapse') {
              audio.notifyMusicCollision('demolition', combo);
              const lvlBonus = state.registerBonus(cEv.dollars * scoreMult, cEv.label);
              const cPos = canopyRig.root.getWorldPosition(new THREE.Vector3());
              const cUp = cPos.clone().normalize();
              highlightRecorder.recordEvent('landmark', cEv.label);
              juice.spawnPopup(
                cPos.addScaledVector(cUp, 7.2),
                `+$${lvlBonus.toLocaleString()} ${cEv.label}`,
                '#ff5a12',
              );
              newsTicker.pushEvent('canopy', undefined, cEv.headline);
              state.showBanner('GAS STATION LEVELED!');
              priorityHeadlineHoldTimer = 3.0;
              chaseCam.addShake(1.6);
              impactFlash = 1.0;
              triggerHaptic([90, 40, 120, 40, 90]);
            }
            break;
          }
        }
      }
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
      impactFlash = Math.max(impactFlash, 0.22);
    }
  };

  // Expose lightweight debug + telemetry handle on window for automated QA & perf soak checks
  (window as unknown as Record<string, unknown>).__sorryTruck = {
    getState: () => state.getSnapshot(),
    getGraphicsQuality: () => activeGraphicsQuality,
    setGraphicsQuality: (q: GraphicsQuality) => {
      if (q === 'classic' || q === 'ultra') applyGraphicsQuality(q);
      return activeGraphicsQuality;
    },
    getBroadcastLook: () => activeBroadcastLook,
    setBroadcastLook: (look: string) => {
      if (isValidPhotoFilter(look)) applyBroadcastLook(look, false);
      return activeBroadcastLook;
    },
    getBystanderStats: () => bystanders.getStats(),
    getTruckDamage: () => truckDamage.getSnapshot(),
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
      manualDamageOverride = true;
      truckDamage.forceState(opts);
      const dmg = truckDamage.getSnapshot();
      hud.setTruckDamage(dmg);
      return dmg;
    },
    triggerPitStopRepair: (full = true) => {
      manualDamageOverride = false;
      truckDamage.startPitStopRepair(full);
      audio.playPitStopWrench();
      return truckDamage.getSnapshot();
    },
    getJobFormState: () => jobForms.getState(),
    setJobForm: (id: JobFormId) => {
      if (jobForms.setActiveForm(id, true)) {
        truck.setJobForm(id);
        hud.setJobForm(jobForms.getState().def);
      }
      return jobForms.getState();
    },
    dropTestLog: () => {
      const ok = rollingLogs.dropLog(truck.getPosition(), truck.getForward(), truck.getVelocity(), true);
      if (ok) audio.playLogDrop();
      return ok;
    },
    triggerTestChopperSwat: () => {
      for (let i = 0; i < 12; i++) state.registerSmash(25000, 'SOAK');
      prevWantedStars = Math.max(prevWantedStars, 4);
      chopper.positionLowAheadForTest(truck.getPosition(), truck.getForward(), 4.2, 1.5);
      truck.launchJump(14);
      const res = evaluateChopperSwat({
        truckPos: truck.getPosition().clone().addScaledVector(truck.getPosition().normalize(), 4.0),
        truckAlt: 4.0,
        chopperPos: chopper.getWorldPosition(new THREE.Vector3()),
        chopperActive: true,
        chopperSwatted: false,
        apologyBurstActive: true,
      });
      if (res.swatted) {
        handleChopperSwat(res.label, res.headline, res.dollars, powerupManager.getScoreMultiplier());
      }
      return {
        swatted: chopper.isSwatted(),
        jobForm: jobForms.getActiveForm(),
      };
    },
    triggerTestAirSlam: () => {
      truck.launchJump(17.5);
      peakAirAlt = Math.max(peakAirAlt, 6.2);
      return { launched: true, peakAirAlt };
    },
    getNearestUtilityPole: () => {
      const p = worldHandle.utilityPoles.getNearestIntactPosition(truck.getPosition());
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
      ...highlightRecorder.getSummary(),
      hasReplayGif: lastReplayGifBytes > 0,
      replayGifBytes: lastReplayGifBytes,
    }),
    exportHighlightGifNow: () => {
      const clip = highlightRecorder.getBestClip();
      if (clip.frames.length === 0) {
        return { ok: false, bytes: 0, frameCount: 0, label: clip.label, base64: '' };
      }
      const res = exportHighlightGif({
        clip,
        renderer: renderer.renderer,
        scene: renderer.scene,
        truck,
        police,
        chopper,
        updateVisibility: (pos) => {
          worldHandle.updateVisibility(pos);
          props.updateVisibilityOnly(pos);
        },
        focusShadowsOn: (pos, refresh) => renderer.focusShadowsOn(pos, refresh),
        setReflectorVisible: (vis) => roadReflector.setVisible(vis),
        getLiveReflectorVisible: () => roadReflector.isVisible(),
      });
      if (!res) {
        return { ok: false, bytes: 0, frameCount: 0, label: clip.label, base64: '' };
      }
      lastReplayGifBytes = res.bytes.byteLength;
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
      truck.teleportTo(lat, lon, headingRad);
      chaseCam.snapNextFrame();
      const p = truck.getPosition();
      worldHandle.updateVisibility(p);
      props.updateVisibilityOnly(p);
    },
    teleportFacing: (lat: number, lon: number, targetLat: number, targetLon: number) => {
      truck.teleportFacing(lat, lon, targetLat, targetLon);
      chaseCam.snapNextFrame();
      const p = truck.getPosition();
      worldHandle.updateVisibility(p);
      props.updateVisibilityOnly(p);
    },
    getBuildInfo: () => ({ buildId: BUILD_ID, updateAvailable: versionWatcher.isUpdateAvailable() }),
    toggleInfoModal: () => modal.toggleInfo(),
    isInfoOpen: () => modal.isInfoOpen(),
    forceBusted: () => {
      if (state.getSnapshot().phase === 'playing') {
        state.forceBusted();
        triggerBusted();
      }
    },
    triggerApology: () => input.queueApologize(),
    triggerHorn: () => input.queueHorn(),
    boostToFiveStars: () => {
      for (let i = 0; i < 12; i++) state.registerSmash(25000, 'SOAK');
    },
    applyDamage: (amount: number) => {
      const busted = state.applyDamage(amount);
      truck.triggerWince(Math.min(1, amount / 25));
      impactFlash = Math.max(impactFlash, 0.75);
      if (busted) triggerBusted();
    },
    startRun: () => startNewRun(),
    grantPowerup: (type: PowerupType) => {
      if (state.getSnapshot().phase === 'playing') activatePowerup(type);
    },
    getActivePowerups: () => powerupManager.getActivePowerups(),
    getCanopyState: () => canopyCollapse.getState(),
    getWaterTowerState: () => waterTowerCollapse.getState(),
    getSetpiecesState: () => ({
      bridge: bridgeGantryCollapse.getState(),
      lighthouse: lighthouseCollapse.getState(),
      silos: siloBursts.map((s) => s.getState()),
      billboards: billboardDrops.map((b) => b.getState()),
      containers: containerRamps.map((c) => c.getState()),
      chopperDazzled: chopper.isDazzled(),
    }),
    triggerSetpiece: (
      kind: 'bridge' | 'lighthouse' | 'silo' | 'billboard' | 'container',
      index = 0,
    ) => {
      const m = powerupManager.getScoreMultiplier();
      if (kind === 'bridge') triggerBridgeGantryImpact(index, 30, truck.getForward(), m, true);
      else if (kind === 'lighthouse') triggerLighthouseImpact(30, truck.getForward(), m, true);
      else if (kind === 'silo') triggerSiloImpact(index, 30, truck.getForward(), m, true);
      else if (kind === 'billboard') triggerBillboardImpact(index, 30, truck.getForward(), m, true);
      else if (kind === 'container') triggerContainerStackImpact(index, 30, truck.getForward(), m, true);
    },
    triggerWaterTowerHit: (forceOneShot = false) => {
      const wtRig = worldHandle.getWaterTowerRig();
      if (!wtRig) return null;
      triggerWaterTowerImpact(
        forceOneShot ? 32 : 18,
        truck.getForward(),
        powerupManager.getScoreMultiplier(),
        forceOneShot,
      );
      return waterTowerCollapse.getState();
    },
    getMissionState: () => missions.getCurrentMission(),
    getPhotoModeState: () => photoMode.getState(),
    getAudioState: () => audio.getMusicTelemetry(),
    toggleMute: () => handleToggleMute(),
    togglePhotoMode: (on?: boolean, filter?: PhotoFilter) => {
      const next = typeof on === 'boolean' ? on : !photoMode.isActive();
      photoMode.setActive(next, filter);
      return photoMode.getState();
    },
    demolishNearestBuilding: (demolishableOnly = true) => {
      const pos = truck.getPosition();
      const id =
        worldHandle.buildingArchitect.getNearestBuildingId(pos, {
          demolishableOnly,
          intactOnly: true,
        }) ?? worldHandle.buildingArchitect.getNearestBuildingId(pos, { intactOnly: true });
      if (id === null) return null;
      const ev = worldHandle.buildingArchitect.forceDemolishBuilding(id);
      if (!ev) return null;
      handleBuildingDestruction(ev, 24, powerupManager.getScoreMultiplier());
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
      intact: guardrails.getIntactCount(),
      total: guardrails.getTotalCount(),
      drawCalls: guardrails.getDrawCallCount(),
    }),
    getPerfStats: () => {
      const n = frameSampleCount;
      let sum = 0;
      const sorted: number[] = [];
      for (let i = 0; i < n; i++) {
        const v = frameSamples[i];
        sum += v;
        sorted.push(v);
      }
      sorted.sort((a, b) => a - b);
      const avg = n > 0 ? sum / n : 16.6;
      const p95 = n > 0 ? sorted[Math.min(n - 1, Math.floor(n * 0.95))] : 16.6;
      const info = renderer.renderer.info;
      return {
        fps: avg > 0 ? Math.round(1000 / avg) : 0,
        frameMsAvg: Number(avg.toFixed(2)),
        frameMsP95: Number(p95.toFixed(2)),
        drawCalls: lastTotalDrawCalls,
        mainDrawCalls: lastMainDrawCalls,
        facecamDrawCalls: lastFacecamDrawCalls,
        triangles: lastTriangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        policeCount: police.getActiveCount(),
        duskPoolDrawCalls: duskPools.getDrawCallCount(),
        perfTier: renderer.getPerformanceTier(),
      };
    },
  };

  // Fixed-timestep simulation + smooth 60fps render loop
  let prevMs = performance.now();
  let accumulator = 0;
  let elapsedSec = 0;
  const fixedDt = 1 / 60;
  const zeroVel = new THREE.Vector3();
  const noopTreeHit = () => {};

  const stepFixed = (dt: number) => {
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
      handleToggleMute();
    }
    if (input.consumeRestart() && snap.phase !== 'title' && !modal.isAnyOpen()) {
      void startNewRun();
      return;
    }

    if (snap.phase === 'title') {
      if (input.consumeStartKey() && !modal.isAnyOpen()) {
        input.consumeApologize();
        input.consumeHorn();
        void startNewRun();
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
      worldHandle.treeForest.update(dt, titlePos, zeroVel, truck.getAltitude(), noopTreeHit);
      worldHandle.buildingArchitect.update(dt, titlePos);
      props.updateVisibilityOnly(titlePos);
      worldHandle.updateAnimatedProps(elapsedSec);
      powerupSystem.update(dt, titlePos, 0);
      world.step();
      particles.updateSleet(dt, titlePos, titlePos.clone().normalize(), truck.getForward());
      particles.update(dt, window.innerHeight * renderer.renderer.getPixelRatio());
      return;
    }

    const isBusted = snap.phase === 'busted';
    const drive = isBusted ? { throttle: 0, steer: 0, drift: false } : input.sampleDrive();
    if (hornCooldown > 0) hornCooldown = Math.max(0, hornCooldown - dt);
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
      truck.triggerApologyVisual();
      audio.playShockwaveSfx();
      bystanders.scatterFrom(apPos, 32 * apologyRadiusScale);
      const { pushed, spikeDisarmed } = police.applyApologyShockwave(
        apPos,
        21 * apologyRadiusScale,
        fuelRunnerActive,
      );
      if (pushed > 0) {
        chaseCam.addShake(0.38);
        recordMissionEvent('apology_blast', pushed);
        highlightRecorder.recordEvent('apology_blast', 'SORRY BLAST!');
      }
      recentApologyBurstTimer = 0.45;
      for (let s = 0; s < spikeDisarmed; s++) {
        state.registerSpikeDisarmed(scoreMult);
      }
      juice.spawnPopup(apPos.clone().addScaledVector(apUp, 4.3), 'AUTO SORRY PULSE!', '#39ff14');
    }

    // Handle KeyH Air Horn
    if (!isBusted && input.consumeHorn() && hornCooldown <= 0) {
      hornCooldown = 0.55;
      const hornPos = truck.getPosition();
      const hornUp = hornPos.clone().normalize();
      state.registerHorn();
      audio.playAirHorn();
      triggerHaptic(22);
      truck.triggerHornBounce();
      bystanders.scatterFrom(hornPos, 38);
      police.applyApologyShockwave(hornPos, 11);
      newsTicker.pushEvent('horn', state.getSnapshot().hornHonks);
      juice.spawnPopup(hornPos.clone().addScaledVector(hornUp, 4.0), 'HONK!!', '#facc15');
    }

    // Handle KeyJ cycle unlocked Job Form rig kits
    if (!isBusted && input.consumeJobFormCycle()) {
      const prevForm = jobForms.getActiveForm();
      const nextSt = jobForms.cycleUnlockedForm();
      if (nextSt.activeForm !== prevForm) {
        truck.setJobForm(nextSt.activeForm);
        hud.setJobForm(nextSt.def);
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
      truck.triggerApologyVisual();
      truck.triggerBackfire(particles, fuelRunnerActive);
      juice.triggerBoostLines(1.0);
      audio.playApology(res.tier, true);
      if (res.politeBonus > 0) {
        juice.spawnPopup(
          apPos.clone().addScaledVector(apUp, 4.4),
          `+$${res.politeBonus.toLocaleString()} POLITE!`,
          '#4ade80',
        );
      } else {
        juice.spawnPopup(apPos.clone().addScaledVector(apUp, 4.2), "I'M SORRRY!", '#f7f3e3');
      }
      recentApologyBurstTimer = 0.45;
      if (res.shockwaveFired) {
        audio.playShockwaveSfx();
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
        const { pushed, spikeDisarmed } = police.applyApologyShockwave(
          apPos,
          21 * apologyRadiusScale,
          fuelRunnerActive,
        );
        if (pushed > 0) {
          chaseCam.addShake(0.45);
          impactFlash = Math.max(impactFlash, 0.55);
          recordMissionEvent('apology_blast', pushed);
        }
        for (let s = 0; s < spikeDisarmed; s++) {
          state.registerSpikeDisarmed(scoreMult);
        }
      }
    }

    if (recentApologyBurstTimer > 0) {
      recentApologyBurstTimer = Math.max(0, recentApologyBurstTimer - dt);
    }
    const prevAlt = truck.getAltitude();
    if (prevAlt > 0.25 && !isBusted) {
      airborneTimer += dt;
      peakAirAlt = Math.max(peakAirAlt, prevAlt);
    } else if (prevAlt <= 0.25) {
      airborneTimer = 0;
    }
    const stuntRes = isBusted
      ? { visualSpinYawRad: 0, landingTrick: null, spinRateRad: 0 }
      : stuntTracker.update(dt, {
          airborne: prevAlt > 0.25,
          steer: drive.steer,
          drift: drive.drift,
          airTime: airborneTimer,
        });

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
    if (!manualDamageOverride) {
      truckDamage.syncFromHealth(snap.health / 100, isBusted);
    }
    const dmgSnapNow = truckDamage.getSnapshot();

    const { isDrifting, bareRims, landedBigAir } = truck.update(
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
          destroyed = triggerWaterTowerImpact(boostedImpactSpeed, hitDir, scoreMult, isInvincible);
        } else if (collider.landmarkKind === 'bridge_pier') {
          destroyed = triggerBridgeGantryImpact(
            collider.landmarkId ?? 0,
            boostedImpactSpeed,
            hitDir,
            scoreMult,
            isInvincible,
          );
        } else if (collider.landmarkKind === 'lighthouse') {
          destroyed = triggerLighthouseImpact(boostedImpactSpeed, hitDir, scoreMult, isInvincible);
        } else if (collider.landmarkKind === 'silo') {
          destroyed = triggerSiloImpact(
            collider.landmarkId ?? 0,
            boostedImpactSpeed,
            hitDir,
            scoreMult,
            isInvincible,
          );
        } else if (collider.landmarkKind === 'billboard') {
          destroyed = triggerBillboardImpact(
            collider.landmarkId ?? 0,
            boostedImpactSpeed,
            hitDir,
            scoreMult,
            isInvincible,
          );
        } else if (collider.landmarkKind === 'container_stack') {
          destroyed = triggerContainerStackImpact(
            collider.landmarkId ?? 0,
            boostedImpactSpeed,
            hitDir,
            scoreMult,
            isInvincible,
          );
        } else if (buildingId !== undefined) {
          const ev = worldHandle.buildingArchitect.registerImpact(
            buildingId,
            hitPos,
            tangentPush,
            boostedImpactSpeed,
          );
          if (ev) {
            destroyed = true;
            handleBuildingDestruction(ev, boostedImpactSpeed, scoreMult);
          }
        }
        if (!destroyed) {
          chaseCam.addShake(Math.min(1.0, impactSpeed / 22) * jobForms.getBuildingRecoilScale());
          impactFlash = Math.max(impactFlash, Math.min(1.0, impactSpeed / 24));
          truck.triggerWince(Math.min(1.0, impactSpeed / 18));
          audio.playSmashSfx('building');
          triggerHaptic(28);
        }
        if (!isInvincible) {
          const bustedNow = state.applyDamage(
            impactSpeed * 0.45 * jobForms.getBuildingDamageTakenScale(),
          );
          if (bustedNow) triggerBusted();
        }
      },
      stuntRes.visualSpinYawRad,
      {
        speedMultiplier: powerupManager.getSpeedMultiplier(),
        turboEspresso: powerupManager.hasTurboEspresso(),
        chromeInvincible: isInvincible,
        damageState: dmgSnapNow,
      },
    );

    const truckPos = truck.getPosition();
    const truckFwd = truck.getForward();
    const truckVel = truck.getVelocity();
    const truckAlt = truck.getAltitude();
    const upNow = truckPos.clone().normalize();

    if (!isBusted && bareRims && !prevBareRims) {
      audio.playTireBlowout();
      audio.notifyMusicCollision('heavy', state.getSnapshot().combo);
      highlightRecorder.recordEvent('blowout', 'TIRE BLOWOUT!');
      juice.spawnPopup(truckPos.clone().addScaledVector(upNow, 3.8), 'BLOWOUT!!', '#ef4444');
    }
    prevBareRims = bareRims;

    if (!isBusted) {
      // Pillar 3A: Midair chopper low swoop, direct/shockwave swat, and rooftop shearing!
      if (truckAlt >= 1.5) {
        chopper.notifyPlayerAirborne(truckAlt);
        const swatRes = evaluateChopperSwat({
          truckPos,
          truckAlt,
          chopperPos: chopper.getWorldPosition(new THREE.Vector3()),
          chopperActive: chopper.isActive(),
          chopperSwatted: chopper.isSwatted(),
          apologyBurstActive: recentApologyBurstTimer > 0,
        });
        if (swatRes.swatted) {
          handleChopperSwat(swatRes.label, swatRes.headline, swatRes.dollars, scoreMult);
        }
      }
      if (truckAlt >= 2.2) {
        const shearHit = evaluateRooftopShear({
          truckPos,
          truckForward: truckFwd,
          truckAlt,
          buildings,
          recentShearIds,
        });
        if (shearHit) {
          recentShearIds.add(shearHit.buildingId);
          const ev = worldHandle.buildingArchitect.registerImpact(
            shearHit.buildingId,
            shearHit.hitPos,
            shearHit.tangentPush,
            26,
          );
          if (ev) {
            handleBuildingDestruction(ev, 26, scoreMult);
          }
          const bonus = state.registerBonus(shearHit.dollars * scoreMult, shearHit.label);
          breakableDebris.burst(shearHit.hitPos, upNow, 14, {
            palette: [0x94a3b8, 0xcbd5e1, 0x475569, 0xfacc15],
            inheritVel: truckVel,
          });
          highlightRecorder.recordEvent('rooftop_shear', shearHit.label);
          juice.spawnPopup(
            shearHit.hitPos.clone().addScaledVector(upNow, 2.5),
            `+$${bonus.toLocaleString()} ${shearHit.label}`,
            '#facc15',
          );
          chaseCam.addShake(0.65);
        }
      }
      // Drift rear tire wear + TIMBER HAULER rolling log drops!
      const driftBlown = truckDamage.updateDriftWear(
        dt,
        isDrifting,
        truck.getSpeed(),
        state.getSnapshot().health / 100,
      );
      if (driftBlown.length > 0) {
        audio.playTireBlowout();
        const wp = new THREE.Vector3();
        for (const wid of driftBlown) {
          if (truck.getWheelWorldPosition(wid, wp)) {
            particles.emitSparks(wp, truckFwd.clone().negate(), upNow, 12);
          }
        }
        state.showBanner('REAR TIRE SHREDDED!');
      }
      if (isDrifting && jobForms.hasLogDropPerk() && truck.getSpeed() > 11.0 && truckAlt < 0.8) {
        if (rollingLogs.dropLog(truckPos, truckFwd, truckVel)) {
          audio.playLogDrop();
          juice.spawnPopup(
            truckPos.clone().addScaledVector(upNow, 3.6),
            'LOG OUT!!',
            '#4ade80',
          );
        }
      }

      // Roadside glowing 3D powerups
      const pickedPowerups = powerupSystem.update(
        dt,
        truckPos,
        3.2 * powerupManager.getPickupRadiusMultiplier(),
      );
      for (const pType of pickedPowerups) {
        activatePowerup(pType);
      }

      let airStuntRecorded = false;
      if (stuntRes.landingTrick) {
        const tr = stuntRes.landingTrick;
        const awarded = state.registerBonus(tr.dollars * scoreMult, tr.label);
        audio.notifyMusicCollision('landing', state.getSnapshot().combo);
        highlightRecorder.recordEvent('stunt', tr.label);
        juice.spawnPopup(
          truckPos.clone().addScaledVector(upNow, 4.5),
          `${tr.label} +$${awarded.toLocaleString()}`,
          '#39ff14',
        );
        newsTicker.pushEvent('stunt', undefined, `${tr.label} LANDED!`);
        triggerHaptic([40, 25, 65]);
        recordMissionEvent('air_stunt', 1);
        airStuntRecorded = true;
      }
      if (landedBigAir || (prevAlt > 0.25 && truckAlt <= 0.05 && peakAirAlt >= 2.8)) {
        const slamRes = evaluateAirSlam({ landedBigAir, peakAirAlt });
        if (slamRes.triggered) {
          const slamPolice = police.applyAirSlam(
            truckPos,
            slamRes.radiusM * 0.72,
            slamRes.radiusM,
            particles,
          );
          for (const wreck of slamPolice.wrecked) {
            handleCruiserWreck(wreck, scoreMult);
          }
          for (let s = 0; s < slamPolice.spikeDisarmed; s++) {
            state.registerSpikeDisarmed(scoreMult);
          }
          props.triggerBlast(truckPos, slamRes.radiusM, 24, (ev) =>
            handlePropSmashEvent(ev, scoreMult),
          );
          worldHandle.utilityPoles.triggerBlast(truckPos, slamRes.radiusM, (ev) =>
            handleUtilityPoleSnap(ev, scoreMult),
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
          impactFlash = Math.max(impactFlash, 0.75);
        }
        peakAirAlt = 0;
      }
      if (landedBigAir) {
        const airBonus = state.registerBigAir(scoreMult);
        chaseCam.addShake(0.5);
        audio.playSmashSfx('traffic');
        if (!airStuntRecorded) audio.notifyMusicCollision('landing', state.getSnapshot().combo);
        highlightRecorder.recordEvent('big_air', 'BIG AIR!!');
        triggerHaptic(30);
        juice.spawnPopup(truckPos.clone().addScaledVector(upNow, 3.8), `BIG AIR! +$${airBonus.toLocaleString()}`, '#facc15');
        newsTicker.pushEvent('bigair', state.getSnapshot().bigAirCount);
        particles.emitSparks(truckPos.clone(), truckFwd.clone().negate(), upNow, 10);
        if (!airStuntRecorded) recordMissionEvent('air_stunt', 1);
      }

      // Stamp dual rubber/ember skid marks while drifting or riding bare steel rims on the ground
      if (truckAlt < 0.25 && (isDrifting || bareRims) && truck.getSpeed() > 8.0) {
        skidTimer += dt;
        if (skidTimer >= 0.045) {
          skidTimer = 0;
          const rightNow = truckFwd.clone().cross(upNow).normalize();
          skidMarks.stamp(truckPos.clone().addScaledVector(rightNow, -1.05), truckFwd, bareRims);
          skidMarks.stamp(truckPos.clone().addScaledVector(rightNow, 1.05), truckFwd, bareRims);
        }
      }

      // Drive-thru Tire Swap / Repair Bays (+35% health & fresh rubber!)
      for (const bay of worldHandle.repairBays) {
        if (bay.cooldown > 0) {
          bay.cooldown = Math.max(0, bay.cooldown - dt);
        } else if (truckAlt < 2.2 && bay.pos.distanceToSquared(truckPos) < 5.0 * 5.0) {
          bay.cooldown = 55.0;
          manualDamageOverride = false;
          state.repairRig(20);
          truckDamage.startPitStopRepair(true);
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

      // Directional one-way Stunt Jump Ramps (launch from low lip, solid bounce from high back wall)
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
          handleRampBackHit(ramp.forward, evalRes.speed, upNow);
        }
      }

      // Collapsed OPE! & GO Gas Station canopy becomes a directional launch ramp!
      const canopyRigPlay = worldHandle.getCanopyRig();
      const canopySnap = canopyCollapse.getState();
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
            priorityHeadlineHoldTimer = Math.max(priorityHeadlineHoldTimer, 2.2);
          } else if (evalRes.kind === 'back_hit') {
            canopyRigPlay.rampCooldown = 0.6;
            handleRampBackHit(launchDir, evalRes.speed, upNow);
          }
        }
      }

      // Fallen Downtown Water Tower leaves a persistent Hydro-Launch ramp along its fall direction
      const wtRigPlay = worldHandle.getWaterTowerRig();
      const wtSnapPlay = waterTowerCollapse.getState();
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

      // Fallen Big Ope Bridge gantry becomes a wide directional highway launch ramp
      const brRigPlay = worldHandle.getBridgeGantryRig();
      const brSnapPlay = bridgeGantryCollapse.getState();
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

      // Fallen Harbor Bay Lighthouse becomes a coastal headland launch ramp
      const lhRigPlay = worldHandle.getLighthouseRig();
      const lhSnapPlay = lighthouseCollapse.getState();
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

      // Fallen highway billboards become instant directional roadside launch ramps
      const bbRigsPlay = worldHandle.getBillboardRigs();
      for (let i = 0; i < bbRigsPlay.length; i++) {
        const bb = bbRigsPlay[i];
        if (bb.rampCooldown > 0) {
          bb.rampCooldown = Math.max(0, bb.rampCooldown - dt);
          continue;
        }
        if (billboardDrops[i]?.getState().phase !== 'fallen') continue;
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

      // Dropped shipping container stacks become Harbor Bay wharf launch ramps
      const cRigsPlay = worldHandle.getContainerStackRigs();
      for (let i = 0; i < cRigsPlay.length; i++) {
        const cr = cRigsPlay[i];
        if (cr.rampCooldown > 0) {
          cr.rampCooldown = Math.max(0, cr.rampCooldown - dt);
          continue;
        }
        if (containerRamps[i]?.getState().phase !== 'ramp') continue;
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

      // 1. Destructible props (with domino chains) + smashable wooden utility poles
      props.update(dt, truckPos, truckVel, 2.75 * powerupManager.getPickupRadiusMultiplier(), (ev) =>
        handlePropSmashEvent(ev, scoreMult),
      );
      worldHandle.utilityPoles.update(dt, truckPos, truckVel, truckAlt, (ev) =>
        handleUtilityPoleSnap(ev, scoreMult),
      );

      // 2. Civilian traffic collisions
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
        impactFlash = Math.max(impactFlash, 0.55);
        truck.triggerWince(0.65);
        recordMissionEvent('smash_cars', 1);
      }

      // 2b. Splintering wooden/steel highway guardrails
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
        recordMissionEvent('shred_guardrails', 1);
      }

      // 2c. Smashable 3-species Tree Forest (TIMBER felling + low-speed trunk bump)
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
          recordMissionEvent('fell_trees', 1);
          truck.triggerWince(0.62);
          chaseCam.addShake(0.45);
          impactFlash = Math.max(impactFlash, 0.35);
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
      worldHandle.treeForest.update(dt, truckPos, zeroVel, truckAlt, noopTreeHit);
    }

    // Tick building cooldowns, rubble debris physics & visibility culling every step
    worldHandle.buildingArchitect.update(dt, truckPos);

    // 3. 1-to-5-star Police Director + Spike Strips + Near-Miss + CH.04 News Chopper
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
        impactFlash = 0.9;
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
        juice.spawnPopup(truckPos.clone().addScaledVector(upNow, 3.2), `NEAR MISS! +$${nmBonus.toLocaleString()}`, '#38bdf8');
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
        impactFlash = Math.max(impactFlash, 0.7);
        hitStopTimer = Math.max(hitStopTimer, 0.038);
        truck.triggerWince(0.8);
      }
      for (const wreck of policeRes.cruisersDestroyed) {
        handleCruiserWreck(wreck, scoreMult);
      }
      if (policeRes.shoveToPlayer.lengthSq() > 0.01) {
        truck.applyExternalShove(policeRes.shoveToPlayer, policeRes.shoveToPlayer.length());
      }
      let bustedNow = false;
      if (!isInvincible && policeRes.damageToPlayer > 0) {
        truck.triggerWince(Math.min(1, policeRes.damageToPlayer / 8));
        bustedNow = state.applyDamage(policeRes.damageToPlayer);
      }
      if (!bustedNow) {
        bustedNow = state.update(dt, truck.getSpeed(), policeRes.nearbyWithin11m);
      }
      if (bustedNow) {
        triggerBusted();
      }
    }

    if (priorityHeadlineHoldTimer > 0) {
      priorityHeadlineHoldTimer = Math.max(0, priorityHeadlineHoldTimer - dt);
    }
    const starsNow = state.getWantedStars();
    if (!isBusted && starsNow > prevWantedStars) {
      audio.playRadioSquelch();
      if (starsNow === 5) {
        state.showBanner('5-STAR PURSUIT!');
      }
      if (priorityHeadlineHoldTimer <= 0) {
        newsTicker.pushEvent('star', starsNow);
      }
      juice.spawnPopup(
        truckPos.clone().addScaledVector(upNow, 4.9),
        `${'★'.repeat(starsNow)} WANTED!`,
        '#ff2d43',
      );
    }
    prevWantedStars = starsNow;

    if (!isBusted && !newRecordAnnounced && initialBestScore > 0) {
      if (state.getSnapshot().apologiesOwed > initialBestScore) {
        newRecordAnnounced = true;
        state.showBanner('NEW RECORD!');
        audio.playMissionComplete();
      }
    }

    chopper.update(dt, truckPos, truckFwd, starsNow, isBusted, elapsedSec);

    // Step rolling timber logs dropped by TIMBER HAULER & wreck struck cruisers!
    rollingLogs.update(dt, (logPos) => {
      const logWrecks = police.applyLogImpact(logPos, LOG_HIT_RADIUS_M, particles);
      for (const wreck of logWrecks) {
        handleCruiserWreck(wreck, scoreMult);
      }
      return logWrecks.length > 0;
    });

    // Evaluate activity-driven mid-run Job Form unlocks (Logging, Dozer, Tanker, Ch.04 Pirate)
    if (!isBusted) {
      const snapCheck = state.getSnapshot();
      const unlockEv = jobForms.evaluateUnlocks({
        treesFelled: snapCheck.treesFelled,
        buildingsSmashed: snapCheck.buildingsSmashed,
        canopyCollapsed: canopyCollapse.getState().phase === 'collapsed',
        gasPumpsExploded,
        chopperDazzled: chopper.isDazzled() || chopper.isSwatted(),
        wantedStars: snapCheck.wantedStars,
        copsWrecked: snapCheck.copsWrecked,
      });
      if (unlockEv) {
        truck.setJobForm(unlockEv.form);
        hud.setJobForm(unlockEv.def);
        audio.playModShopTransform();
        particles.emitSparks(truckPos.clone().addScaledVector(upNow, 2.0), upNow, upNow, 20);
        particles.emitExhaustSmoke(truckPos.clone().addScaledVector(upNow, 1.5), upNow, false);
        highlightRecorder.recordEvent('job_form', unlockEv.def.name);
        state.showBanner(unlockEv.def.banner);
        newsTicker.pushEvent('powerup', undefined, unlockEv.def.banner);
        priorityHeadlineHoldTimer = 3.0;
        juice.spawnPopup(
          truckPos.clone().addScaledVector(upNow, 5.2),
          `MOD SHOP: ${unlockEv.def.name}!`,
          unlockEv.def.color,
        );
      }
    }

    // Step Rapier3D dynamic flying debris world, breakable chunks & lively crowd
    world.step();
    breakableDebris.update(dt);
    particles.updateSleet(dt, truckPos, truckPos.clone().normalize(), truckFwd);
    particles.update(dt, window.innerHeight * renderer.renderer.getPixelRatio());
    bystanders.update(dt, truckPos, elapsedSec, truck.getVelocity());
    worldHandle.updateAnimatedProps(elapsedSec);
    impactFlash = Math.max(0, impactFlash - dt * 2.8);
    bustedBlend += ((isBusted ? 1 : 0) - bustedBlend) * (1 - Math.exp(-3.0 * dt));

    lastNearbyPoliceCount = policeRes.nearbyWithin11m;
    if (!isBusted) {
      const snapForRec = state.getSnapshot();
      highlightRecorder.sample(dt, {
        timeSec: elapsedSec,
        combo: snapForRec.combo,
        dollarsOwed: snapForRec.apologiesOwed,
        nearbyPoliceCount: lastNearbyPoliceCount,
        truck: truck.captureReplayPose(lastJawOpen, truckDamage.getSnapshot()),
        police: police.sampleNearestPoses(truckPos, 6),
        chopper: chopper.captureReplayPose(),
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
      });
    }
    lastDriftRoll = !isBusted && isDrifting ? drive.steer : 0;
    audio.updateDriving(
      Math.min(1, truck.getSpeed() / 34),
      isDrifting || bareRims,
      state.getWantedStars(),
      isBusted,
    );
  };

  const frame = (nowMs: number) => {
    const rawDtMs = nowMs - prevMs;
    const dt = Math.min(0.05, rawDtMs / 1000);
    prevMs = nowMs;
    if (qualityGraceFrames > 0) {
      qualityGraceFrames--;
    } else {
      frameSamples[frameSampleIdx] = rawDtMs;
      frameSampleIdx = (frameSampleIdx + 1) % frameSamples.length;
      frameSampleCount = Math.min(frameSamples.length, frameSampleCount + 1);
    }
    frameIndex++;

    elapsedSec += dt;
    if (input.consumeInfoToggle() && !photoMode.isActive() && state.getSnapshot().phase !== 'busted') {
      modal.toggleInfo();
    }
    if (input.consumeFilterCycle() && !modal.isAnyOpen()) {
      const next = nextBroadcastLook(activeBroadcastLook);
      if (photoMode.isActive()) {
        photoMode.setFilter(next);
        activeBroadcastLook = next;
        saveBroadcastLook(next);
        hud.setBroadcastLook(next);
      } else {
        applyBroadcastLook(next, true);
      }
    }
    if (input.consumePhotoToggle() && !modal.isAnyOpen() && state.getSnapshot().phase !== 'title') {
      if (!photoMode.isActive()) {
        photoMode.setActive(true, activeBroadcastLook);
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

    if (!isPhoto && !isModalPaused) {
      const canopyState = canopyCollapse.update(dt);
      const wtState = waterTowerCollapse.update(dt);
      const brState = bridgeGantryCollapse.update(dt);
      const lhState = lighthouseCollapse.update(dt);
      activeSlowMoScale = Math.min(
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
          for (const wreck of floodRes.wrecked) {
            handleCruiserWreck(wreck, curMult);
          }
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
          impactFlash = 1.0;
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
        const sm = siloBursts[i];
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
        const sm = billboardDrops[i];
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
        const sm = containerRamps[i];
        if (!sm) continue;
        const cState = sm.update(dt);
        if (cState.crushNow) {
          const crushed = police.applyDropCrush(cr.pos, CONTAINER_STACK_CRUSH_RADIUS_M, 'container', particles);
          const curMult = powerupManager.getScoreMultiplier();
          for (const wreck of crushed) handleCruiserWreck(wreck, curMult);
          chaseCam.addShake(0.75);
        }
        const needUpdate = cState.phase === 'dropping' || (cState.phase === 'ramp' && !containerDirtyLast[i]);
        if (needUpdate) {
          const p = cState.progress01;
          const ease = p * p;
          const baseM = surfaceTransformMatrix(cr.lat, cr.lon, cr.heading, 0);
          tmpSetpiecePos.set(0, 1.22, 4.8 * p);
          tmpSetpieceEuler.set(1.42 * ease, 0, 0);
          tmpSetpieceQuat.setFromEuler(tmpSetpieceEuler);
          tmpSetpieceMatA.compose(tmpSetpiecePos, tmpSetpieceQuat, tmpSetpieceScale);
          tmpSetpieceMatB.multiplyMatrices(baseM, tmpSetpieceMatA);
          cr.mesh.setMatrixAt(cr.bottomIdx, tmpSetpieceMatB);

          tmpSetpiecePos.set(0, 3.68 + (1.42 - 3.68) * ease, 0);
          tmpSetpieceEuler.set(0, 0, cr.tiltSign * 0.28 * ease);
          tmpSetpieceQuat.setFromEuler(tmpSetpieceEuler);
          tmpSetpieceMatA.compose(tmpSetpiecePos, tmpSetpieceQuat, tmpSetpieceScale);
          tmpSetpieceMatB.multiplyMatrices(baseM, tmpSetpieceMatA);
          cr.mesh.setMatrixAt(cr.topIdx, tmpSetpieceMatB);

          anyContainerDirty = true;
          if (cState.phase === 'ramp') containerDirtyLast[i] = true;
        }
      }
      if (anyContainerDirty && cRigsNow.length > 0) {
        cRigsNow[0].mesh.instanceMatrix.needsUpdate = true;
      }
      if (hitStopTimer > 0) {
        hitStopTimer = Math.max(0, hitStopTimer - dt);
        accumulator = 0;
      } else {
        // Variable-refresh friendly stepping (smooth 120Hz motion with zero alternating freeze/jump frames!)
        const effectiveDt = dt * activeSlowMoScale;
        if (effectiveDt > 0.0001) {
          const steps = Math.max(1, Math.min(3, Math.ceil(effectiveDt / 0.02)));
          const subDt = effectiveDt / steps;
          for (let s = 0; s < steps; s++) {
            stepFixed(subDt);
          }
        }
        void accumulator;
        void fixedDt;
      }
    }

    const snap = state.getSnapshot();
    const isBusted = snap.phase === 'busted';
    if (snap.phase !== prevPhaseForFacecam) {
      facecam.invalidateRect();
      prevPhaseForFacecam = snap.phase;
    }

    const jawOpen = isPhoto ? 0 : audio.getJawOpen01(dt, isBusted);
    lastJawOpen = jawOpen;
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

    // Zero-reallocation adaptive quality tiers driven by rolling frame times (checked every 30 frames)
    if (frameSampleCount >= 30 && frameIndex % 30 === 0) {
      let sumMs = 0;
      for (let i = 0; i < frameSampleCount; i++) sumMs += frameSamples[i];
      const avgMs = sumMs / frameSampleCount;
      const curTier = renderer.getPerformanceTier();
      if (curTier === 'high' && avgMs > 28) renderer.setPerformanceTier('medium');
      else if (curTier === 'medium' && avgMs > 38) renderer.setPerformanceTier('low');
      else if (curTier === 'low' && avgMs < 24) renderer.setPerformanceTier('medium');
      else if (curTier === 'medium' && avgMs < 18) renderer.setPerformanceTier('high');
    }
    const perfTier = renderer.getPerformanceTier();

    // Alternate heavy offscreen passes (30Hz Ultra / 20Hz Classic puddle reflection on high tier, skipped on medium/low)
    const showReflector = (perfTier === 'high' && chaseCam.mode !== 'chopper') || isPhoto;
    roadReflector.setVisible(showReflector);
    if (showReflector) {
      const reflectCadence = activeGraphicsQuality === 'ultra' ? 2 : 3;
      roadReflector.update(truckPos, truckFwd, isPhoto || frameIndex % reflectCadence === 1);
    }

    renderer.setGradingState(
      elapsedSec,
      Math.min(1, truck.getSpeed() / 34),
      impactFlash,
      bustedBlend,
      isPhoto ? photoMode.getFilterModeIndex() : filterToIndex(activeBroadcastLook),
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
        snap.phase === 'playing' ? lastDriftRoll : 0,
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
    lastMainDrawCalls = renderer.renderer.info.render.calls;
    lastTriangles = renderer.renderer.info.render.triangles;

    juice.render(
      dt,
      renderer.camera,
      Math.min(1, truck.getSpeed() / 34),
      snap.phase === 'playing' && !isPhoto,
    );

    const readyRepairPositions = worldHandle.repairBays
      .filter((b) => b.cooldown <= 0)
      .map((b) => b.pos);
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
      lastTotalDrawCalls = renderer.renderer.info.render.calls;
      lastFacecamDrawCalls = lastTotalDrawCalls - lastMainDrawCalls;
      lastTriangles = renderer.renderer.info.render.triangles;
    } else {
      lastTotalDrawCalls = lastMainDrawCalls;
      lastFacecamDrawCalls = 0;
    }

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

void bootstrap();
