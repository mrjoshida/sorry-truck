import * as THREE from 'three';
import { AudioEngine } from '@sorry-truck/shared/audio/AudioEngine';
import { InputManager } from '@sorry-truck/shared/input/InputManager';
import {
  loadSavedGraphicsQuality,
  saveGraphicsQuality,
  type GraphicsQuality,
} from '@sorry-truck/shared/core/GraphicsQuality';
import { fetchLeaderboard, submitScore } from '@sorry-truck/shared/api/leaderboardClient';
import {
  getBikeDef,
  getWeaponDef,
  HOG_RASH_BIKES,
  type BikeId,
  type WeaponId,
} from '../meta';
import {
  BIOME_LENGTH,
  BIOME_PALETTES,
  generateChunkFeatures,
  roadToWorld,
  sampleRoad,
} from '../world/HighwaySpline';
import { HighwayWorldView } from '../world/HighwayWorldView';
import {
  applyBikeDamage,
  checkNearMiss,
  createInitialBikeState,
  healBike,
  isPlayerDrafting,
  stepBikePhysics,
  type PlayerBikeState,
} from './BikePhysics';
import {
  awardBounty,
  createInitialCombatState,
  equipWeapon,
  getPhaseProgress01,
  queueOrStartPlayerAttack,
  recomputeWantedStars,
  resolvePlayerHits,
  setCallout,
  stepPlayerCombat,
  type AttackKind,
  type CombatActionRequest,
  type CombatEnemy,
  type CombatPhase,
  type CombatPlayerState,
} from './CombatSystem';
import {
  BikeRigView,
  disposeSharedShadowTex,
  loadHogRashAssetBank,
  type HogRashAssetBank,
} from '../entities/BikeRigView';
import { TrafficAndRivals } from '../entities/TrafficAndRivals';
import { FlatParticles } from '../render/FlatParticles';
import { HOG_FILTER_MODES, HogRashRenderer } from '../render/HogRashRenderer';

export type GamePhase = 'loading' | 'title' | 'playing' | 'wipeout' | 'wrecked';

function getOrCreatePlayerId(): string {
  try {
    const key = 'sorry_truck_player_id';
    let id = localStorage.getItem(key);
    if (!id) {
      id = `hr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return `hr-${Date.now().toString(36)}`;
  }
}

export interface HogRashQaSnapshot {
  phase: GamePhase;
  bikeId: BikeId;
  weaponId: WeaponId;
  durability: number;
  hp: number;
  maxHp: number;
  speedMps: number;
  distanceM: number;
  biome: string;
  bounty: number;
  combo: number;
  wantedStars: number;
  knockouts: number;
  steals: number;
  bossActive: boolean;
  muted: boolean;
  quality: GraphicsQuality;
  filterMode: number;
  drawCalls: number;
  triangles: number;
  activeRivals: number;
  activeTraffic: number;
  airborneY: number;
  nitro: number;
  attackPhase: CombatPhase;
  attackKind: AttackKind | null;
  comboChainStep: number;
  totalHitsLanded: number;
  lastLeanSide: 'left' | 'right';
  apologiesYelled: number;
  lastCallout: string;
  camYawRad: number;
  trafficKos: number;
  draftCharge01: number;
  stealCooldownSec: number;
  damageStage: 0 | 1 | 2;
  patrolsWrecked: number;
  npcAirborneCount: number;
}

declare global {
  interface Window {
    __hogRash?: {
      getState: () => HogRashQaSnapshot;
      selectBike: (id: BikeId) => void;
      startRun: () => void;
      setQuality: (q: GraphicsQuality) => void;
      setFilterMode: (idx: number) => void;
      toggleMute: () => boolean;
      triggerAttack: (kind: AttackKind) => boolean;
      triggerAction: (req: CombatActionRequest) => boolean;
      advanceToBiome: (index: number) => void;
      advanceToDistance: (s: number) => void;
      spawnTestRival: (side?: -1 | 1, heavyWindup?: boolean) => void;
      spawnTrafficCrashScenario: () => void;
      spawnPatrolCruiserDuelScenario: () => void;
      spawnNpcRampScenario: () => void;
      triggerWipeout: () => void;
      setTestHp: (hp: number) => void;
      triggerWrecked: () => void;
      setUiHidden: (hidden: boolean) => void;
      setCardHeroPose: (bikeId?: BikeId) => void;
    };
  }
}

const TOUCH_HOLD_KEY = new Set<string>();

export class HogRashGame {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: HogRashRenderer;
  private readonly audio = new AudioEngine();
  private readonly input: InputManager;
  private readonly particles = new FlatParticles();

  private bank: HogRashAssetBank | null = null;
  private world: HighwayWorldView | null = null;
  private entities: TrafficAndRivals | null = null;
  private playerRig: BikeRigView | null = null;

  private phase: GamePhase = 'loading';
  private selectedBike: BikeId = 'the-pack';
  private bikeState: PlayerBikeState = createInitialBikeState('the-pack');
  private combatState: CombatPlayerState = createInitialCombatState('the-pack');
  private consumedHazards = new Set<string>();
  private consumedPickups = new Set<string>();
  private runTimeSec = 0;
  private totalTimeSec = 0;
  private lastBiomeIndex = 0;
  private biomeToastText = '';
  private biomeToastTimer = 0;
  private impactShake = 0;
  private impactFlash = 0;
  private bustedFade = 0;
  private wipeoutTimer = 0;
  private wipeoutOrbitAngle = 0;
  private rafId = 0;
  private lastFrameMs = 0;
  private hudThrottle = 0;
  private recordFiled = false;
  private cardHeroMode = false;
  private titleOrbitPaused = false;
  private disposed = false;
  private lbRequestId = 0;

  // Combat input tracking
  private boostQueued = false;
  private lastSteerInput = 0;
  private lastLeanSide: 'left' | 'right' = 'right';
  private shiftHeld = false;
  private shiftUsedForSteal = false;
  private totalHitsLanded = 0;
  private trafficKosCount = 0;
  private lastCamRoll = 0;
  private readonly lastCamBasePos = new THREE.Vector3();
  private readonly lastCamTarget = new THREE.Vector3();
  private readonly tmpCamForward = new THREE.Vector3();

  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpWorld = new THREE.Vector3();
  private readonly tmpHitPos = new THREE.Vector3();
  private readonly tmpEnemyPos = new THREE.Vector3();
  private readonly tmpExhaustL = new THREE.Vector3();
  private readonly tmpExhaustR = new THREE.Vector3();
  private readonly tmpCamTarget = new THREE.Vector3();
  private readonly tmpCamPos = new THREE.Vector3();

  // DOM handles
  private readonly loadingEl: HTMLElement | null;
  private readonly loadingFillEl: HTMLElement | null;
  private readonly titleEl: HTMLElement | null;
  private readonly hudEl: HTMLElement | null;
  private readonly wreckedDialog: HTMLDialogElement | null;
  private readonly lbDialog: HTMLDialogElement | null;
  private readonly controlsDialog: HTMLDialogElement | null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const savedQuality = loadSavedGraphicsQuality();
    this.renderer = new HogRashRenderer(canvas, savedQuality);
    this.renderer.scene.add(this.particles.mesh);
    this.renderer.scene.add(this.particles.smokeMesh);
    this.audio.setEngineProfile('vtwin');
    this.audio.setRigVariant(getBikeDef(this.selectedBike).audioRig);

    this.input = new InputManager({
      onAnyInteraction: () => {
        void this.audio.unlock();
      },
      onToggleMute: () => {
        this.toggleMute();
      },
    });

    this.loadingEl = document.getElementById('hog-loading');
    this.loadingFillEl = document.getElementById('hog-loading-fill');
    this.titleEl = document.getElementById('hog-title-overlay');
    this.hudEl = document.getElementById('hog-hud');
    this.wreckedDialog = document.getElementById('hog-wrecked-dialog') as HTMLDialogElement | null;
    this.lbDialog = document.getElementById('hog-lb-dialog') as HTMLDialogElement | null;
    this.controlsDialog = document.getElementById('hog-controls-dialog') as HTMLDialogElement | null;

    this.bindUi();
    this.bindEvents();
    this.syncMuteButtons();
    this.syncQualityButtons();
    this.syncFilterLabel();
    this.exposeQaHook();
  }

  async init(): Promise<void> {
    this.setPhase('loading');
    try {
      this.bank = await loadHogRashAssetBank((label, ratio) => {
        if (this.disposed) return;
        const msg = document.getElementById('hog-loading-label');
        if (msg) msg.textContent = label;
        if (this.loadingFillEl) this.loadingFillEl.style.width = `${Math.round(ratio * 100)}%`;
      });
      if (this.disposed) return;

      this.world = new HighwayWorldView(this.bank.highwayProps, this.bank.weapons);
      this.renderer.scene.add(this.world.group);

      this.entities = new TrafficAndRivals(this.bank);
      this.renderer.scene.add(this.entities.group);

      this.selectBike(this.selectedBike);
      this.world.reset(this.bikeState.s);
      this.entities.reset(this.bikeState.s);

      this.setPhase('title');
      this.lastFrameMs = performance.now();
      this.loop(this.lastFrameMs);
    } catch (err) {
      const msg = document.getElementById('hog-loading-label');
      if (msg) msg.textContent = 'Failed to load 3D assets. Refresh to retry.';
      console.error('Hog Rash asset load failed:', err);
    }
  }

  private setPhase(phase: GamePhase): void {
    this.phase = phase;
    if (this.loadingEl) this.loadingEl.hidden = phase !== 'loading';
    if (this.titleEl) this.titleEl.hidden = phase !== 'title';
    if (this.hudEl) this.hudEl.hidden = phase !== 'playing';
  }

  public selectBike(bikeId: BikeId): void {
    const valid = HOG_RASH_BIKES.find((b) => b.id === bikeId) ? bikeId : 'the-pack';
    this.selectedBike = valid;
    this.bikeState = createInitialBikeState(valid);
    this.combatState = createInitialCombatState(valid);
    this.audio.setRigVariant(getBikeDef(valid).audioRig);

    if (this.bank) {
      if (this.playerRig) {
        this.renderer.scene.remove(this.playerRig.root);
        this.playerRig.dispose();
      }
      this.playerRig = new BikeRigView(
        this.bank,
        valid,
        'Rider_Player',
        this.combatState.weaponId,
        1.0,
        false,
      );
      this.playerRig.setDamageRatio(1.0);
      this.renderer.scene.add(this.playerRig.root);
      this.positionPlayerRig();
    }

    document.querySelectorAll<HTMLElement>('[data-bike-id]').forEach((card) => {
      const active = card.dataset.bikeId === valid;
      card.setAttribute('aria-pressed', active ? 'true' : 'false');
      card.classList.toggle('is-selected', active);
    });
  }

  public startRun(): void {
    if (!this.bank || !this.world || !this.entities) return;
    if (this.wreckedDialog?.open) this.wreckedDialog.close();
    if (this.lbDialog?.open) this.lbDialog.close();
    if (this.controlsDialog?.open) this.controlsDialog.close();

    this.cardHeroMode = false;
    this.titleOrbitPaused = false;
    this.clearTransientInputs();
    this.bikeState = createInitialBikeState(this.selectedBike);
    this.bikeState.speedMps = 22;
    this.combatState = createInitialCombatState(this.selectedBike);
    this.consumedHazards.clear();
    this.consumedPickups.clear();
    this.runTimeSec = 0;
    this.lastBiomeIndex = 0;
    this.biomeToastText = BIOME_PALETTES.gorge.label;
    this.biomeToastTimer = 2.4;
    this.impactShake = 0;
    this.impactFlash = 0;
    this.bustedFade = 0;
    this.wipeoutTimer = 0;
    this.wipeoutOrbitAngle = 0;
    this.recordFiled = false;
    this.totalHitsLanded = 0;
    this.trafficKosCount = 0;
    this.lastSteerInput = 0;
    this.lastLeanSide = 'right';
    this.shiftHeld = false;
    this.shiftUsedForSteal = false;

    this.playerRig?.setWeapon(this.combatState.weaponId, 'R');
    this.playerRig?.setDamageRatio(1.0);
    this.playerRig?.resetCombatAnim();
    this.positionPlayerRig();
    this.snapChaseCamera();
    this.world.reset(this.bikeState.s);
    this.entities.reset(this.bikeState.s);
    // Spawn an immediate rival flanking right so combat action starts right away!
    this.entities.spawnEnemy('rival', this.bikeState.s, 1, 'bat');

    void this.audio.unlock().then(() => {
      this.audio.startRunAudio();
    });

    this.setPhase('playing');
    this.updateHud();
  }

  public beginWipeout(): void {
    if (this.phase === 'wipeout' || this.phase === 'wrecked') return;
    this.clearTransientInputs();
    this.bikeState.hp = 0;
    this.bikeState.busted = true;
    this.wipeoutTimer = 1.25;
    this.wipeoutOrbitAngle = 0;
    this.setPhase('wipeout');
    this.playerRig?.setDamageRatio(0);
    this.playerRig?.clearCombatOverlays();
    this.impactShake = 0.85;
    this.impactFlash = 0.82;
    this.particles.burst(this.tmpWorld, 22, 0xff9b22, 4, 12, 0.068, 0.34, 18, 0);
    this.particles.emitSmoke(this.tmpWorld, 0x262930, 0.52, 0.85, 1.5);
    this.audio.playSmashSfx('gaspump');
    this.audio.triggerBustedSequence();
  }

  private finishWrecked(): void {
    if (this.phase === 'wrecked') return;
    this.setPhase('wrecked');
    this.populateWreckedDialog();
    this.wreckedDialog?.showModal();
  }

  public triggerWrecked(): void {
    if (this.phase === 'wrecked') return;
    this.clearTransientInputs();
    this.bikeState.hp = 0;
    this.bikeState.busted = true;
    this.playerRig?.setDamageRatio(0);
    this.playerRig?.clearCombatOverlays();
    this.setPhase('wrecked');
    this.audio.triggerBustedSequence();
    this.populateWreckedDialog();
    this.wreckedDialog?.showModal();
  }

  private clearTransientInputs(): void {
    this.boostQueued = false;
    this.lastSteerInput = 0;
    this.shiftHeld = false;
    this.shiftUsedForSteal = false;
    TOUCH_HOLD_KEY.clear();
  }

  private populateWreckedDialog(): void {
    const title = document.getElementById('hog-wrecked-title');
    if (title) title.textContent = this.combatState.wantedStars >= 3 ? 'BUSTED' : 'WRECKED';

    const set = (id: string, val: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    set('hw-bounty', `$${this.combatState.bounty.toLocaleString()}`);
    set('hw-knockouts', String(this.combatState.knockouts));
    set('hw-steals', String(this.combatState.steals));
    set('hw-stars', `${this.combatState.maxWantedStars} / 5`);
    set('hw-dist', `${(this.bikeState.s / 1609.34).toFixed(2)} MI`);

    const status = document.getElementById('hw-submit-status');
    if (status) status.textContent = '';
    const submitBtn = document.getElementById('btn-hw-submit') as HTMLButtonElement | null;
    if (submitBtn) submitBtn.disabled = false;
  }

  private toggleMute(): boolean {
    const muted = this.audio.toggleMute();
    this.syncMuteButtons();
    return muted;
  }

  private syncMuteButtons(): void {
    const muted = this.audio.isMuted();
    document.querySelectorAll<HTMLButtonElement>('.hog-mute-btn').forEach((btn) => {
      btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
      btn.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
      btn.classList.toggle('is-muted', muted);
      const wave = btn.querySelector('.icon-sound-on') as HTMLElement | null;
      const off = btn.querySelector('.icon-sound-off') as HTMLElement | null;
      if (wave) wave.style.display = muted ? 'none' : '';
      if (off) off.style.display = muted ? '' : 'none';
    });
  }

  private setQuality(q: GraphicsQuality): void {
    saveGraphicsQuality(q);
    this.renderer.setQuality(q);
    this.syncQualityButtons();
  }

  private syncQualityButtons(): void {
    const q = this.renderer.getQuality();
    document.querySelectorAll<HTMLButtonElement>('[data-quality]').forEach((btn) => {
      const active = btn.dataset.quality === q;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.classList.toggle('is-active', active);
    });
  }

  private syncFilterLabel(): void {
    const name = HOG_FILTER_MODES[this.renderer.getFilterMode()] ?? 'DUSK';
    document.querySelectorAll<HTMLElement>('.hog-filter-name').forEach((el) => {
      el.textContent = name;
    });
  }

  private bindUi(): void {
    // Bike selector cards on Title overlay
    document.querySelectorAll<HTMLButtonElement>('[data-bike-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.bikeId as BikeId;
        this.selectBike(id);
      });
    });

    // Graphics quality toggle
    document.querySelectorAll<HTMLButtonElement>('[data-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = btn.dataset.quality as GraphicsQuality;
        if (q === 'classic' || q === 'ultra') this.setQuality(q);
      });
    });

    // Look/Filter cycle buttons
    document.querySelectorAll<HTMLButtonElement>('.hog-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.renderer.setFilterMode(this.renderer.getFilterMode() + 1);
        this.syncFilterLabel();
      });
    });

    // Mute buttons
    document.querySelectorAll<HTMLButtonElement>('.hog-mute-btn').forEach((btn) => {
      btn.addEventListener('click', () => this.toggleMute());
    });

    // Start run
    document.getElementById('btn-hog-ride')?.addEventListener('click', () => {
      this.startRun();
    });

    // Most Wanted dialog (safe DOM creation + stale-response guard)
    const openLb = async () => {
      const list = document.getElementById('hog-lb-list');
      const reqId = ++this.lbRequestId;
      if (list) {
        list.replaceChildren();
        const loadingLi = document.createElement('li');
        loadingLi.className = 'hog-lb-empty';
        loadingLi.textContent = 'Loading...';
        list.appendChild(loadingLi);
      }
      this.lbDialog?.showModal();
      let scores;
      try {
        scores = await fetchLeaderboard({ gameId: 'hog-rash', bustCache: true });
      } catch {
        if (reqId !== this.lbRequestId || !list) return;
        list.replaceChildren();
        const errLi = document.createElement('li');
        errLi.className = 'hog-lb-empty';
        errLi.textContent = 'Could not load scores.';
        list.appendChild(errLi);
        return;
      }
      if (reqId !== this.lbRequestId || !list) return;
      list.replaceChildren();
      if (scores.length === 0) {
        const emptyLi = document.createElement('li');
        emptyLi.className = 'hog-lb-empty';
        emptyLi.textContent = 'No scores yet.';
        list.appendChild(emptyLi);
        return;
      }
      scores.slice(0, 10).forEach((s, idx) => {
        const li = document.createElement('li');
        const rank = document.createElement('span');
        rank.className = 'lb-rank';
        rank.textContent = `${idx + 1}.`;
        const name = document.createElement('span');
        name.className = 'lb-name';
        name.textContent = typeof s.name === 'string' ? s.name : 'ROADHOG';
        const cash = document.createElement('span');
        cash.className = 'lb-cash';
        const amt = typeof s.apologiesOwed === 'number' && Number.isFinite(s.apologiesOwed) ? s.apologiesOwed : 0;
        cash.textContent = `$${amt.toLocaleString()}`;
        li.append(rank, name, cash);
        list.appendChild(li);
      });
    };
    document.getElementById('btn-hog-lb')?.addEventListener('click', () => void openLb());

    // Controls dialog
    document.getElementById('btn-hog-controls')?.addEventListener('click', () => {
      this.controlsDialog?.showModal();
    });

    // Wrecked dialog actions
    document.getElementById('btn-hw-retry')?.addEventListener('click', () => {
      this.startRun();
    });
    document.getElementById('hw-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (this.recordFiled) return;
      const inputEl = document.getElementById('hw-name-input') as HTMLInputElement | null;
      const status = document.getElementById('hw-submit-status');
      const submitBtn = document.getElementById('btn-hw-submit') as HTMLButtonElement | null;
      const rawName = (inputEl?.value ?? '').trim() || 'ROADHOG';
      const name = rawName.slice(0, 12);
      if (submitBtn) submitBtn.disabled = true;
      if (status) status.textContent = 'Filing...';

      const res = await submitScore({
        gameId: 'hog-rash',
        name,
        apologiesOwed: Math.max(0, Math.round(this.combatState.bounty)),
        apologiesYelled: this.combatState.apologiesYelled,
        maxStars: this.combatState.maxWantedStars,
        survivalSec: Math.min(3600, Math.max(1, Math.round(this.runTimeSec))),
        playerId: getOrCreatePlayerId(),
        propsSmashed: this.combatState.steals,
        copsWrecked: this.combatState.patrolsWrecked,
        midairSpins: this.bikeState.totalAirRamps,
      });
      if (res.ok) {
        this.recordFiled = true;
        if (status) status.textContent = 'Filed to Most Wanted.';
      } else {
        if (submitBtn) submitBtn.disabled = false;
        if (status) status.textContent = res.error || 'Could not file record.';
      }
    });

    // Prevent Escape from soft-locking the Wrecked summary dialog with no active UI
    this.wreckedDialog?.addEventListener('cancel', (ev) => {
      ev.preventDefault();
    });

    // Reset dialog returnValue cleanly on close (Modern Web Guidance)
    for (const d of [this.lbDialog, this.controlsDialog, this.wreckedDialog]) {
      d?.addEventListener('close', () => {
        d.returnValue = '';
      });
    }

    // Fallback light-dismiss for Safari without <dialog closedby="any">
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e: PointerEvent, dialog: HTMLDialogElement) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      for (const d of document.querySelectorAll<HTMLDialogElement>('dialog[closedby="any"]')) {
        let pressedOutside = false;
        d.addEventListener('pointerdown', (e) => {
          pressedOutside = outside(e, d);
        });
        d.addEventListener('pointerup', (e) => {
          if (pressedOutside && outside(e, d)) d.close();
        });
      }
    }

    // Touch controls binding (mobile portrait & landscape)
    const bindSteerBtn = (id: string, dir: number) => {
      const el = document.getElementById(id);
      if (!el) return;
      const down = (e: Event) => {
        e.preventDefault();
        TOUCH_HOLD_KEY.add(id);
        this.input.setTouchState({ steer: dir, autoThrottle: true });
      };
      const up = () => {
        TOUCH_HOLD_KEY.delete(id);
        if (TOUCH_HOLD_KEY.size === 0) this.input.setTouchState({ steer: 0, autoThrottle: true });
      };
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('pointerleave', up);
    };
    bindSteerBtn('btn-touch-left', -1);
    bindSteerBtn('btn-touch-right', 1);

    document.getElementById('btn-touch-attack')?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.triggerCombatAction('auto_light');
    });
    document.getElementById('btn-touch-steal')?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.triggerCombatAction('auto_steal');
    });

    // Enable auto-throttle on coarse pointer touch devices
    if (window.matchMedia('(pointer: coarse)').matches) {
      this.input.setTouchState({ autoThrottle: true });
    }
  }

  private readonly onResize = (): void => {
    this.renderer.resize(window.innerWidth, window.innerHeight);
  };

  private readonly onWindowBlur = (): void => {
    this.clearTransientInputs();
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) this.clearTransientInputs();
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const active = document.activeElement as HTMLElement | null;
    if (
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      active?.isContentEditable
    ) {
      return;
    }
    if (this.phase !== 'playing') {
      if (this.phase === 'title' && e.code === 'Enter' && !this.lbDialog?.open && !this.controlsDialog?.open) {
        this.startRun();
      }
      return;
    }
    if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight') && !e.repeat) {
      this.shiftHeld = true;
      this.shiftUsedForSteal = false;
    } else if (e.code === 'Space' && !e.repeat) {
      e.preventDefault();
      if (e.shiftKey || this.shiftHeld) {
        this.shiftUsedForSteal = true;
        this.triggerCombatAction('auto_steal');
      } else {
        this.triggerCombatAction('auto_light');
      }
    } else if (e.code === 'KeyV' && !e.repeat) {
      if (this.shiftHeld) this.shiftUsedForSteal = true;
      this.renderer.setFilterMode(this.renderer.getFilterMode() + 1);
      this.syncFilterLabel();
    } else if (e.code === 'KeyR' && !e.repeat) {
      this.startRun();
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      if (this.phase === 'playing' && this.shiftHeld && !this.shiftUsedForSteal) {
        this.boostQueued = true;
      }
      this.shiftHeld = false;
      this.shiftUsedForSteal = false;
    }
  };

  private readonly onContextMenu = (e: MouseEvent): void => {
    if (this.phase === 'playing') e.preventDefault();
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.phase !== 'playing' || e.pointerType === 'touch') return;
    void this.audio.unlock();
    if (e.button === 0) {
      if (e.shiftKey || this.shiftHeld) {
        this.shiftUsedForSteal = true;
        this.triggerCombatAction('auto_steal');
      } else {
        this.triggerCombatAction('auto_light');
      }
    }
  };

  private bindEvents(): void {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
  }

  private onAttackStarted(kind: AttackKind, enemyDatas: readonly CombatEnemy[]): void {
    if (kind === 'surge') return;
    this.audio.playNearMissWhoosh();
    if (!this.entities) return;
    const isLeft =
      kind === 'light_left' ||
      kind === 'heavy_left' ||
      kind === 'kick_left' ||
      kind === 'steal_left';
    let bestDx = 0;
    let bestDist = Infinity;
    for (const e of enemyDatas) {
      if (e.knockedOut) continue;
      const ds = Math.abs(e.s - this.bikeState.s);
      const dx = e.lateralX - this.bikeState.lateralX;
      if (ds >= 4.5 || Math.abs(dx) < 1.5 || Math.abs(dx) > 4.1) continue;
      if (isLeft && dx > 0) continue;
      if (!isLeft && dx < 0) continue;
      const d = Math.hypot(dx, ds);
      if (d < bestDist) {
        bestDist = d;
        bestDx = dx;
      }
    }
    if (bestDx !== 0) {
      const minX = Math.min(this.bikeState.lateralX, this.bikeState.lateralX + bestDx);
      const maxX = Math.max(this.bikeState.lateralX, this.bikeState.lateralX + bestDx);
      const blocked = this.entities.traffic.some(
        (car) =>
          car.active &&
          !car.isPatrol &&
          Math.abs(car.s - this.bikeState.s) < 4.0 &&
          car.lateralX + car.halfWidth + 0.5 > minX &&
          car.lateralX - car.halfWidth - 0.5 < maxX,
      );
      if (!blocked) {
        this.bikeState.lateralVel += Math.sign(bestDx) * 3.8;
      }
    }
  }

  private triggerCombatAction(req: CombatActionRequest): boolean {
    if (this.phase !== 'playing' || !this.entities) return false;
    const enemyDatas = this.entities.getCombatTargets();
    const res = queueOrStartPlayerAttack(
      this.combatState,
      req,
      this.bikeState.s,
      this.bikeState.lateralX,
      this.lastSteerInput,
      enemyDatas,
      this.lastLeanSide,
    );
    if (res.started && res.kind) {
      this.onAttackStarted(res.kind, enemyDatas);
    }
    return res.started;
  }

  private positionPlayerRig(): void {
    if (!this.playerRig) return;
    const pose = roadToWorld(this.bikeState.s, this.bikeState.lateralX, this.bikeState.airborneY);
    this.tmpWorld.set(pose.x, pose.y, pose.z);
    this.playerRig.root.position.copy(this.tmpWorld);
    this.euler.set(
      pose.slopeRad + this.bikeState.wheelieRad,
      pose.headingRad,
      pose.bankRad + this.bikeState.leanRad,
    );
    this.playerRig.root.rotation.copy(this.euler);
  }

  private snapChaseCamera(): void {
    const behindS = this.bikeState.s - 6.2;
    const camBehind = roadToWorld(Math.max(0, behindS), this.bikeState.lateralX * 0.78, 0);
    const backOvershoot = behindS < 0 ? -behindS : 0;
    this.lastCamBasePos.set(
      camBehind.x,
      camBehind.y + 3.15 + this.bikeState.airborneY * 0.55,
      camBehind.z + backOvershoot,
    );
    const lookPose = roadToWorld(this.bikeState.s + 18.0, this.bikeState.lateralX * 0.55, 0);
    this.lastCamTarget.set(
      lookPose.x,
      lookPose.y + 1.05 + this.bikeState.airborneY * 0.30,
      lookPose.z,
    );
    this.lastCamRoll = 0;
    this.renderer.camera.position.copy(this.lastCamBasePos);
    this.renderer.camera.lookAt(this.lastCamTarget);
  }

  private loop = (nowMs: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.max(0.001, Math.min(0.05, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    this.totalTimeSec += dt;

    this.stepFrame(dt);
    this.renderer.render(
      this.totalTimeSec,
      Math.min(1, this.bikeState.speedMps / 64),
      this.impactFlash,
      this.bustedFade,
    );
  };

  private stepFrame(dt: number): void {
    if (!this.world || !this.entities || !this.playerRig) return;

    const sample = sampleRoad(this.bikeState.s);
    const jawOpen = this.audio.getJawOpen01(dt, this.bikeState.busted);

    if (this.phase === 'title') {
      this.world.update(this.bikeState.s, this.totalTimeSec, this.consumedPickups);
      this.entities.update(dt, this.totalTimeSec, this.bikeState.s, this.bikeState.lateralX, 0, 1, false);
      this.positionPlayerRig();
      this.playerRig.update(dt, this.totalTimeSec * 2.5, 0, 0, null, 'idle', 0, 0, jawOpen);
      this.renderer.applyBiomeAtmosphere(sample, this.tmpWorld);

      // Smooth 3/4 showcase camera orbit (or crisp hero poster angle when capturing Hub card)
      const isPortrait = window.innerHeight > window.innerWidth;
      const isShortLandscape = window.innerHeight <= 460 && !isPortrait;
      if (this.cardHeroMode) {
        // Front-3/4 right hero angle showing BOTH handlebars, flames headroom, and continuous curving highway
        this.tmpCamPos.set(this.tmpWorld.x + 2.95, this.tmpWorld.y + 1.85, this.tmpWorld.z - 5.9);
        this.tmpCamTarget.set(this.tmpWorld.x - 0.15, this.tmpWorld.y + 1.25, this.tmpWorld.z + 0.2);
      } else if (isPortrait) {
        this.tmpCamPos.set(this.tmpWorld.x + 4.4, this.tmpWorld.y + 2.65, this.tmpWorld.z + 7.6);
        this.tmpCamTarget.set(this.tmpWorld.x, this.tmpWorld.y + 0.35, this.tmpWorld.z - 0.4);
      } else if (isShortLandscape) {
        this.tmpCamPos.set(this.tmpWorld.x + 4.9, this.tmpWorld.y + 2.85, this.tmpWorld.z + 6.9);
        this.tmpCamTarget.set(this.tmpWorld.x - 0.35, this.tmpWorld.y + 0.85, this.tmpWorld.z - 0.5);
      } else {
        const ang = this.titleOrbitPaused ? 0.62 : 0.54 + Math.sin(this.totalTimeSec * 0.24) * 0.28;
        this.tmpCamPos.set(
          this.tmpWorld.x + Math.sin(ang) * 7.6,
          this.tmpWorld.y + 2.95,
          this.tmpWorld.z + Math.cos(ang) * 7.8,
        );
        this.tmpCamTarget.set(this.tmpWorld.x - 0.45, this.tmpWorld.y + 0.85, this.tmpWorld.z - 0.6);
      }
      this.renderer.camera.position.copy(this.tmpCamPos);
      this.renderer.camera.fov = this.cardHeroMode ? 44 : isPortrait ? 56 : isShortLandscape ? 54 : 48;
      this.renderer.camera.updateProjectionMatrix();
      this.renderer.camera.lookAt(this.tmpCamTarget);
      this.particles.update(dt);
      return;
    }

    if (this.phase === 'wipeout') {
      this.wipeoutTimer -= dt;
      this.wipeoutOrbitAngle += dt * 0.9;
      this.impactShake = Math.max(0, this.impactShake - dt * 1.4);
      this.impactFlash = Math.max(0, this.impactFlash - dt * 2.1);
      this.bustedFade = Math.min(0.68, this.bustedFade + dt * 0.55);
      const slowDt = dt * 0.32;
      const { hazards } = this.world.update(this.bikeState.s, this.totalTimeSec, this.consumedPickups);
      stepBikePhysics(this.bikeState, { throttle: 0, steer: 0, boost: false, brake: true }, slowDt, hazards, this.consumedHazards, false, this.totalTimeSec);
      this.positionPlayerRig();
      this.playerRig.root.rotation.z =
        sample.bankRad + Math.min(1.32, Math.abs(this.bikeState.leanRad) * 1.3 + (1.25 - this.wipeoutTimer) * 1.1);
      this.playerRig.update(slowDt, this.bikeState.wheelSpinRad, 0, this.bikeState.leanRad, null, 'idle', 0, 0, jawOpen, this.bikeState.airborneY);
      if (Math.random() < 0.45) {
        this.particles.burst(this.tmpWorld, 2, 0xffaa33, 2.5, 6.5, 0.055, 0.24, 16, 1);
      }
      if (Math.random() < 0.42) {
        this.particles.emitSmoke(this.tmpWorld, 0x282c32, 0.44, 0.72, 2.2);
      }
      this.entities.update(slowDt, this.totalTimeSec, this.bikeState.s, this.bikeState.lateralX, this.bikeState.speedMps, this.combatState.wantedStars, false);
      const orbitR = 6.2;
      const shakeX = this.impactShake > 0 ? (Math.random() - 0.5) * this.impactShake * 0.4 : 0;
      const shakeY = this.impactShake > 0 ? (Math.random() - 0.5) * this.impactShake * 0.3 : 0;
      this.renderer.camera.position.set(
        this.tmpWorld.x + Math.sin(this.wipeoutOrbitAngle) * orbitR + shakeX,
        this.tmpWorld.y + 2.45 + shakeY,
        this.tmpWorld.z + Math.cos(this.wipeoutOrbitAngle) * orbitR,
      );
      this.renderer.camera.lookAt(this.tmpWorld.x, this.tmpWorld.y + 0.8, this.tmpWorld.z);
      this.particles.update(slowDt);
      if (this.wipeoutTimer <= 0) {
        this.finishWrecked();
      }
      return;
    }

    if (this.phase === 'wrecked') {
      this.bustedFade = Math.min(1, this.bustedFade + dt * 1.4);
      this.impactFlash = Math.max(0, this.impactFlash - dt * 2.2);
      const { hazards } = this.world.update(this.bikeState.s, this.totalTimeSec, this.consumedPickups);
      stepBikePhysics(this.bikeState, { throttle: 0, steer: 0, boost: false, brake: true }, dt, hazards, this.consumedHazards, false, this.totalTimeSec);
      this.positionPlayerRig();
      this.playerRig.update(dt, this.bikeState.wheelSpinRad, 0, this.bikeState.leanRad, null, 'idle', 0, 0, jawOpen);
      this.particles.update(dt);
      return;
    }

    // Active gameplay loop
    this.impactShake = Math.max(0, this.impactShake - dt * 2.6);
    this.impactFlash = Math.max(0, this.impactFlash - dt * 3.8);
    if (this.biomeToastTimer > 0) this.biomeToastTimer = Math.max(0, this.biomeToastTimer - dt);

    // True gameplay hitstop: preserve lerped camera base + roll so freeze frames crunch with zero snap
    if (this.combatState.hitstopSec > 0) {
      this.combatState.hitstopSec = Math.max(0, this.combatState.hitstopSec - dt);
      if (this.combatState.lastCalloutTimer > 0) {
        this.combatState.lastCalloutTimer = Math.max(0, this.combatState.lastCalloutTimer - dt);
      }
      this.particles.update(dt);
      const shakeX = this.impactShake > 0 ? (Math.random() - 0.5) * this.impactShake * 0.45 : 0;
      const shakeY = this.impactShake > 0 ? (Math.random() - 0.5) * this.impactShake * 0.35 : 0;
      this.renderer.camera.position.set(
        this.lastCamBasePos.x + shakeX,
        this.lastCamBasePos.y + shakeY,
        this.lastCamBasePos.z,
      );
      this.renderer.camera.lookAt(this.lastCamTarget);
      this.renderer.camera.rotation.z += this.lastCamRoll;
      this.hudThrottle += dt;
      if (this.hudThrottle >= 0.05) {
        this.hudThrottle = 0;
        this.updateHud();
      }
      return;
    }

    this.runTimeSec += dt;
    const drive = this.input.sampleDrive();
    this.lastSteerInput = drive.steer;
    if (drive.steer < -0.1) this.lastLeanSide = 'left';
    else if (drive.steer > 0.1) this.lastLeanSide = 'right';
    const { hazards, pickups } = this.world.update(this.bikeState.s, this.totalTimeSec, this.consumedPickups);
    const drafting = isPlayerDrafting(this.bikeState, this.entities.traffic);
    const bikeEvents = stepBikePhysics(
      this.bikeState,
      {
        throttle: drive.throttle,
        steer: drive.steer,
        boost: this.boostQueued,
        brake: drive.throttle < -0.2,
      },
      dt,
      hazards,
      this.consumedHazards,
      true,
      this.totalTimeSec,
      sample,
      drafting,
    );
    this.boostQueued = false;

    for (const ev of bikeEvents) {
      if (ev.type === 'ramp_launch') {
        setCallout(this.combatState, 'AIRTIME!', 1.2);
        this.audio.playSpinMilestone(1);
      } else if (ev.type === 'ramp_land') {
        const amt = awardBounty(this.combatState, ev.amount ?? 200, true);
        setCallout(this.combatState, `CLEAN LANDING +$${amt}`, 1.2);
        this.audio.playSpinLanding(1);
      } else if (ev.type === 'crest_hop') {
        this.audio.playNearMissWhoosh();
      } else if (ev.type === 'slipstream_burst') {
        const amt = awardBounty(this.combatState, ev.amount ?? 125, false);
        if (this.combatState.lastCalloutTimer <= 0.25 || /^(NEAR MISS|SLIPSTREAM)/i.test(this.combatState.lastCallout)) {
          setCallout(this.combatState, `SLIPSTREAM +$${amt}`, 1.1);
        }
        this.audio.playNearMissWhoosh();
      } else if (ev.type === 'boost_arch') {
        const amt = awardBounty(this.combatState, ev.amount ?? 150, false);
        setCallout(this.combatState, `SPEED BOOST +$${amt}`, 1.1);
        this.audio.playPowerupPickup('nitro');
      } else if (ev.type === 'oil_slick') {
        setCallout(this.combatState, 'OIL SLICK!', 1.0);
        this.impactShake = Math.max(this.impactShake, 0.25);
        this.audio.playTireBlowout();
      } else if (ev.type === 'guardrail_scrape') {
        this.audio.playGuardrailSplinter();
        this.particles.burst(this.tmpWorld, 4, 0xffaa33, 3, 9, 0.1, 0.28, 16);
      } else if (ev.type === 'barrier_hit') {
        this.impactShake = Math.max(this.impactShake, 0.65);
        this.impactFlash = Math.max(this.impactFlash, 0.72);
        this.audio.playSmashSfx('gaspump');
        this.particles.burst(this.tmpWorld, 18, 0xff7722, 5, 13, 0.14, 0.42, 18);
        setCallout(this.combatState, 'CRASH!', 1.0);
      } else if (ev.type === 'busted') {
        this.beginWipeout();
        return;
      }
    }

    // Check roadside weapon pickups (skip while airborne over them)
    if (this.bikeState.airborneY < 1.3) {
      for (const pu of pickups) {
        if (this.consumedPickups.has(pu.id)) continue;
        if (Math.abs(this.bikeState.s - pu.s) < 2.2 && Math.abs(this.bikeState.lateralX - pu.lateralX) < 1.9) {
          this.consumedPickups.add(pu.id);
          equipWeapon(this.combatState, pu.weaponId);
          healBike(this.bikeState, 15);
          this.playerRig.syncWeapon(this.combatState.weaponId);
          setCallout(this.combatState, `GOT ${getWeaponDef(pu.weaponId).name.toUpperCase()}! +15 HP`, 1.3);
          this.audio.playPowerupPickup('weapon');
        }
      }
    }

    // Biome transition toast
    if (sample.biomeIndex > this.lastBiomeIndex) {
      this.lastBiomeIndex = sample.biomeIndex;
      this.biomeToastText = BIOME_PALETTES[sample.biome].label;
      this.biomeToastTimer = 2.8;
    }

    // Update traffic, rivals, patrols, and Road Bosses (pass airborneY, runTimeSec, reach & world hazards!)
    const activeReach = getWeaponDef(this.combatState.weaponId).reachM;
    const { enemyHits, trafficHits, guardrailKos, trafficCrashes, hazardCrashes } = this.entities.update(
      dt,
      this.totalTimeSec,
      this.bikeState.s,
      this.bikeState.lateralX,
      this.bikeState.speedMps,
      this.combatState.wantedStars,
      true,
      this.bikeState.airborneY,
      this.runTimeSec,
      activeReach,
      hazards,
    );

    // Handle NPC & Patrol Cruiser barrier, guardrail, and cruiser-vs-traffic crashes
    let hazardKoCalloutThisFrame = false;
    for (const hc of hazardCrashes) {
      if (this.entities.getEnemyWorldPos(hc.id, this.tmpEnemyPos)) {
        this.tmpHitPos.copy(this.tmpEnemyPos);
      } else {
        this.tmpHitPos.copy(this.tmpWorld);
      }
      this.tmpHitPos.y += 1.0;
      this.particles.burst(this.tmpHitPos, hc.knockedOut ? 26 : 14, 0xff8c22, 5, 14, 0.08, 0.34, 16);
      this.particles.emitSmoke(this.tmpHitPos, 0x262930, 0.42, 0.72, 2.0);
      this.audio.playSmashSfx(hc.isCruiser ? 'gaspump' : 'cruiser');

      if (hc.knockedOut && hc.playerAssisted) {
        hazardKoCalloutThisFrame = true;
        if (hc.isCruiser) {
          this.combatState.patrolsWrecked += 1;
          this.combatState.knockouts += 1;
          if (hc.hazard === 'traffic') this.trafficKosCount += 1;
          const amt = awardBounty(this.combatState, 1200, true);
          healBike(this.bikeState, 60);
          this.bikeState.nitro = Math.min(100, this.bikeState.nitro + 25);
          const tag = hc.hazard === 'barrier' ? 'BARRIER' : hc.hazard === 'guardrail' ? 'RAIL' : 'TRAFFIC';
          setCallout(this.combatState, `CRUISER ${tag} WRECK! +$${amt}`, 1.75);
          this.combatState.hitstopSec = Math.max(this.combatState.hitstopSec, 0.09);
        } else if (hc.kind === 'boss') {
          this.combatState.bossesDefeated += 1;
          const amt = awardBounty(this.combatState, 2000, true);
          healBike(this.bikeState, 110);
          equipWeapon(this.combatState, 'crowbar');
          this.playerRig.syncWeapon(this.combatState.weaponId);
          setCallout(this.combatState, `${hc.name ?? 'BOSS'} BARRIER KO! +$${amt}`, 1.75);
          this.combatState.hitstopSec = Math.max(this.combatState.hitstopSec, 0.085);
        } else {
          if (hc.kind === 'patrol') this.combatState.patrolsWrecked += 1;
          this.combatState.knockouts += 1;
          const amt = awardBounty(this.combatState, hc.kind === 'patrol' ? 900 : 750, true);
          healBike(this.bikeState, 45);
          this.bikeState.nitro = Math.min(100, this.bikeState.nitro + 15);
          setCallout(this.combatState, `BARRIER KO! +$${amt}`, 1.6);
          this.combatState.hitstopSec = Math.max(this.combatState.hitstopSec, 0.08);
        }
        this.impactShake = Math.max(this.impactShake, 0.7);
        this.impactFlash = Math.max(this.impactFlash, 0.56);
      }
    }

    // Handle rival-vs-traffic collisions (big chaotic ragdolls + player-assisted TRAFFIC KO payouts)
    let trafficKoCalloutThisFrame = false;
    for (const crash of trafficCrashes) {
      if (this.entities.getEnemyWorldPos(crash.id, this.tmpEnemyPos)) {
        this.tmpHitPos.copy(this.tmpEnemyPos);
      } else {
        this.tmpHitPos.copy(this.tmpWorld);
      }
      this.tmpHitPos.y += 1.05;
      this.particles.burst(this.tmpHitPos, crash.knockedOut ? 28 : 16, crash.oncoming ? 0xff7722 : 0xffaa22, 6, 16, 0.1, 0.38, 16);
      this.audio.playSmashSfx(crash.oncoming ? 'cruiser' : 'traffic');

      if (crash.knockedOut && crash.playerAssisted) {
        this.trafficKosCount += 1;
        trafficKoCalloutThisFrame = true;
        const label = crash.oncoming ? 'HEAD-ON' : 'TRAFFIC';
        if (crash.kind === 'boss') {
          this.combatState.bossesDefeated += 1;
          const amt = awardBounty(this.combatState, 2000, true);
          healBike(this.bikeState, 110);
          equipWeapon(this.combatState, 'crowbar');
          this.playerRig.syncWeapon(this.combatState.weaponId);
          setCallout(this.combatState, `${crash.name ?? 'BOSS'} ${label} KO! +$${amt}`, 1.75);
        } else if (crash.kind === 'patrol') {
          this.combatState.patrolsWrecked += 1;
          this.combatState.knockouts += 1;
          const amt = awardBounty(this.combatState, 1000, true);
          healBike(this.bikeState, 55);
          setCallout(this.combatState, `${label} KO! +$${amt}`, 1.6);
        } else {
          this.combatState.knockouts += 1;
          const amt = awardBounty(this.combatState, crash.oncoming ? 800 : 600, true);
          healBike(this.bikeState, 40);
          setCallout(this.combatState, `${label} KO! +$${amt}`, 1.6);
        }
        this.bikeState.nitro = Math.min(100, this.bikeState.nitro + 15);
        this.combatState.hitstopSec = Math.max(this.combatState.hitstopSec, 0.085);
        this.impactShake = Math.max(this.impactShake, 0.68);
        this.impactFlash = Math.max(this.impactFlash, 0.55);
      }
    }

    // Award full bounty, kill credit, HP recovery, boss rewards & feedback on guardrail slam knockouts!
    for (const ko of guardrailKos) {
      let amt = 0;
      if (ko.kind === 'boss') {
        this.combatState.bossesDefeated += 1;
        amt = awardBounty(this.combatState, 1800, true);
        healBike(this.bikeState, 110);
        equipWeapon(this.combatState, 'crowbar');
        this.playerRig.syncWeapon(this.combatState.weaponId);
        setCallout(this.combatState, `${ko.name ?? 'BOSS'} RAIL KO! +$${amt}`, 1.6);
      } else if (ko.kind === 'patrol') {
        this.combatState.patrolsWrecked += 1;
        this.combatState.knockouts += 1;
        healBike(this.bikeState, 48);
        amt = awardBounty(this.combatState, 650, true);
        setCallout(this.combatState, `RAIL KO! +$${amt}`, 1.45);
      } else {
        this.combatState.knockouts += 1;
        healBike(this.bikeState, 32);
        amt = awardBounty(this.combatState, 400, true);
        setCallout(this.combatState, `RAIL KO! +$${amt}`, 1.45);
      }
      this.impactShake = Math.max(this.impactShake, 0.58);
      this.impactFlash = Math.max(this.impactFlash, 0.45);
      this.audio.playSmashSfx('cruiser');
      if (this.entities.getEnemyWorldPos(ko.id, this.tmpEnemyPos)) {
        this.tmpHitPos.copy(this.tmpEnemyPos);
      } else {
        this.tmpHitPos.copy(this.tmpWorld);
      }
      this.tmpHitPos.y += 1.05;
      this.particles.burst(this.tmpHitPos, 20, 0xffaa22, 6, 15, 0.09, 0.36, 16);
    }

    // Near-miss nitro refills past civilian cars & rivals
    for (const car of this.entities.traffic) {
      if (car.active && checkNearMiss(this.bikeState, car)) {
        const amt = awardBounty(this.combatState, 100, false);
        if (this.combatState.lastCalloutTimer <= 0.25 || /^(NEAR MISS|SLIPSTREAM)/i.test(this.combatState.lastCallout)) {
          setCallout(this.combatState, `NEAR MISS +$${amt}`, 0.95);
        }
        this.audio.playNearMissWhoosh();
      }
    }

    // Traffic/patrol collision damage
    for (const th of trafficHits) {
      const dmgEvents: Array<{ type: 'busted' | 'ramp_launch' | 'ramp_land' | 'boost_arch' | 'oil_slick' | 'guardrail_scrape' | 'barrier_hit'; amount?: number }> = [];
      if (applyBikeDamage(this.bikeState, th.damage, dmgEvents)) {
        this.impactShake = Math.max(this.impactShake, 0.7);
        this.impactFlash = Math.max(this.impactFlash, 0.75);
        this.bikeState.lateralVel = (this.bikeState.lateralX >= th.lateralX ? 1 : -1) * 9.5;
        this.bikeState.speedMps = Math.max(18, this.bikeState.speedMps * 0.62);
        this.audio.playSmashSfx(th.isPatrol ? 'cruiser' : 'traffic');
        this.particles.burst(this.tmpWorld, 20, 0xffaa22, 5, 14, 0.14, 0.45, 18);
        setCallout(this.combatState, th.isPatrol ? 'RAMMED BY PATROL!' : 'TRAFFIC HIT!', 1.0);
        if (this.bikeState.busted) {
          this.beginWipeout();
          return;
        }
      }
    }

    // Enemy melee hits on player
    for (const eh of enemyHits) {
      const dmgEvents: Array<{ type: 'busted' | 'ramp_launch' | 'ramp_land' | 'boost_arch' | 'oil_slick' | 'guardrail_scrape' | 'barrier_hit'; amount?: number }> = [];
      if (applyBikeDamage(this.bikeState, eh.damage, dmgEvents)) {
        this.impactShake = Math.max(this.impactShake, eh.heavy ? 0.55 : 0.35);
        this.impactFlash = Math.max(this.impactFlash, eh.heavy ? 0.65 : 0.4);
        this.audio.playSmashSfx('props');
        this.particles.burst(this.tmpWorld, 12, 0xff4422, 4, 10, 0.12, 0.32, 16);
        if (this.bikeState.busted) {
          this.beginWipeout();
          return;
        }
      }
    }

    // Step player melee combat & hit resolution (trigger SFX/magnetism for popped buffered swings too!)
    const enemyDatas = this.entities.getCombatTargets();
    const poppedKind = stepPlayerCombat(
      this.combatState,
      dt,
      enemyDatas,
      this.bikeState.s,
      this.bikeState.lateralX,
      drive.steer,
      this.lastLeanSide,
    );
    if (poppedKind) {
      this.onAttackStarted(poppedKind, enemyDatas);
    }
    const savedCallout = this.combatState.lastCallout;
    const savedCalloutTimer = this.combatState.lastCalloutTimer;
    const hitOutcomes = resolvePlayerHits(
      this.combatState,
      this.bikeState.s,
      this.bikeState.lateralX,
      enemyDatas,
      this.bikeState.s,
      this.bikeState.airborneY,
    );
    if (
      (trafficKoCalloutThisFrame || hazardKoCalloutThisFrame) &&
      hitOutcomes.length > 0 &&
      hitOutcomes.every((o) => !o.knockedOut && !o.triggeredSorry)
    ) {
      this.combatState.lastCallout = savedCallout;
      this.combatState.lastCalloutTimer = savedCalloutTimer;
    }
    for (const out of hitOutcomes) {
      this.totalHitsLanded += 1;
      this.entities.markEnemyHitByPlayer(out.enemyId);
      if (out.shovedEnemyIds) {
        for (const sid of out.shovedEnemyIds) {
          this.entities.markEnemyHitByPlayer(sid);
        }
      }
      this.playerRig.syncWeapon(this.combatState.weaponId);
      if (out.healAmount > 0) {
        healBike(this.bikeState, out.healAmount);
      }
      if (out.nitroGain > 0) {
        this.bikeState.nitro = Math.min(100, this.bikeState.nitro + out.nitroGain);
      }
      if (out.knockedOut) {
        this.entities.launchEnemyKnockout(out.enemyId);
      }
      if (this.entities.getEnemyWorldPos(out.enemyId, this.tmpEnemyPos)) {
        this.tmpHitPos.copy(this.tmpWorld).lerp(this.tmpEnemyPos, 0.55);
      } else {
        this.tmpHitPos.copy(this.tmpWorld);
      }
      this.tmpHitPos.y += 1.15;

      if (out.triggeredSorry) {
        this.bikeState.nitroActiveTimer = Math.max(this.bikeState.nitroActiveTimer, 1.35);
        this.impactShake = Math.max(this.impactShake, 0.44);
        this.audio.playApology('t2', true);
        this.audio.playShockwaveSfx();
        this.particles.burst(this.tmpHitPos, 26, 0x39ff14, 7, 17, 0.09, 0.36, 8);
      } else {
        this.impactShake = Math.max(this.impactShake, out.knockedOut ? 0.65 : 0.36);
        this.audio.playSmashSfx(out.knockedOut ? 'cruiser' : 'props');
      }
      this.impactFlash = Math.max(this.impactFlash, out.knockedOut ? 0.52 : 0.24);
      this.particles.burst(
        this.tmpHitPos,
        out.knockedOut ? 28 : 16,
        out.stolenWeapon ? 0xfacc15 : out.knockedOut ? 0xffc857 : 0xffaa33,
        6.5,
        out.knockedOut ? 17 : 13,
        0.085,
        out.knockedOut ? 0.34 : 0.24,
        16,
      );
    }

    recomputeWantedStars(this.combatState, this.bikeState.s);

    // Position & animate player rig (keep contact shadow grounded during jumps)
    const hpRatio = this.bikeState.hp / Math.max(1, this.bikeState.maxHp);
    this.playerRig.setDamageRatio(hpRatio);
    this.positionPlayerRig();
    const phaseProg = getPhaseProgress01(
      this.combatState.attackPhase,
      this.combatState.attackTimer,
      this.combatState.attackPhaseDuration,
    );
    const sorryRing01 = this.combatState.postStealSorryTimer > 0
      ? Math.max(0, Math.min(1, 1 - this.combatState.postStealSorryTimer / 0.55))
      : 0;
    this.playerRig.update(
      dt,
      this.bikeState.wheelSpinRad,
      this.bikeState.steerRad,
      this.bikeState.leanRad,
      this.combatState.attackKind,
      this.combatState.attackPhase,
      this.bikeState.hitFlashTimer,
      0,
      jawOpen,
      this.bikeState.airborneY,
      phaseProg,
      this.combatState.attackTotalDuration,
      this.combatState.swingSeq,
      0,
      this.bikeState.invulnTimer,
      sorryRing01,
    );

    // Escalating damage smoke & subtle sideways embers on all bikes (never pokes into bottom control hint)
    if (hpRatio <= 0.30) {
      if (Math.random() < 0.55) {
        this.playerRig.getExhaustWorldPos(Math.random() > 0.5 ? 'L' : 'R', this.tmpExhaustL);
        this.particles.emitSmoke(this.tmpExhaustL, 0x22252b, 0.38, 0.65, 5.8);
      }
      if (Math.random() < 0.38) {
        this.playerRig.getExhaustWorldPos(Math.random() > 0.5 ? 'L' : 'R', this.tmpExhaustL);
        this.particles.burst(this.tmpExhaustL, 1, 0xff5a11, 1.5, 3.8, 0.052, 0.22, 10, 0);
      }
    } else if (hpRatio <= 0.60 && Math.random() < 0.28) {
      this.playerRig.getExhaustWorldPos(Math.random() > 0.5 ? 'L' : 'R', this.tmpExhaustL);
      this.particles.emitSmoke(this.tmpExhaustL, 0x525864, 0.28, 0.55, 6.2);
    }

    // Exhaust flames on nitro boost & slipstream wind streaks while drafting
    if (this.bikeState.nitroActiveTimer > 0 && Math.random() < 0.75) {
      this.playerRig.getExhaustWorldPos('L', this.tmpExhaustL);
      this.playerRig.getExhaustWorldPos('R', this.tmpExhaustR);
      const col = this.selectedBike === 'pit-viper' ? 0x00e5ff : this.selectedBike === 'sorrry-hog' ? 0x39ff14 : 0xff6b00;
      this.particles.burst(this.tmpExhaustL, 1, col, 1, 3, 0.14, 0.18, -2, 8);
      this.particles.burst(this.tmpExhaustR, 1, col, 1, 3, 0.14, 0.18, -2, 8);
    }
    if (this.bikeState.draftCharge01 >= 0.45 && Math.random() < 0.55) {
      const side = Math.random() > 0.5 ? 1 : -1;
      this.tmpHitPos.set(
        this.tmpWorld.x + side * (0.55 + Math.random() * 0.45),
        this.tmpWorld.y + 0.65 + Math.random() * 0.9,
        this.tmpWorld.z - 1.4,
      );
      this.particles.burst(this.tmpHitPos, 1, 0xdbeafe, 0.4, 1.2, 0.045, 0.22, 0, 14);
    }
    this.particles.update(dt);

    // Atmosphere & spline-aligned dynamic chase camera
    this.renderer.applyBiomeAtmosphere(sample, this.tmpWorld);
    const fovTarget =
      60 +
      Math.min(
        16,
        (this.bikeState.speedMps / 72) * 10 +
          (this.bikeState.nitroActiveTimer > 0 ? 6 : 0) +
          this.bikeState.draftCharge01 * 3.5,
      );
    this.renderer.camera.fov += (fovTarget - this.renderer.camera.fov) * Math.min(1, dt * 6);
    this.renderer.camera.updateProjectionMatrix();

    const shakeX = this.impactShake > 0 ? (Math.random() - 0.5) * this.impactShake * 0.45 : 0;
    const shakeY = this.impactShake > 0 ? (Math.random() - 0.5) * this.impactShake * 0.35 : 0;
    const camDist = 6.2 + (this.bikeState.nitroActiveTimer > 0 ? 0.55 : 0) + this.bikeState.draftCharge01 * 0.25;
    const behindS = this.bikeState.s - camDist;
    const camBehind = roadToWorld(Math.max(0, behindS), this.bikeState.lateralX * 0.78, 0);
    const backOvershoot = behindS < 0 ? -behindS : 0;
    this.tmpCamPos.set(
      camBehind.x,
      camBehind.y + 3.15 + this.bikeState.airborneY * 0.55,
      camBehind.z + backOvershoot,
    );
    const lookLat = this.bikeState.lateralX * 0.55 + Math.max(-1.5, Math.min(1.5, this.bikeState.lateralVel * 0.1));
    const lookPose = roadToWorld(this.bikeState.s + 18.0, lookLat, 0);
    this.tmpCamTarget.set(
      lookPose.x,
      lookPose.y + 1.05 + this.bikeState.airborneY * 0.30,
      lookPose.z,
    );
    this.lastCamBasePos.lerp(this.tmpCamPos, Math.min(1, dt * 11));
    this.lastCamTarget.lerp(this.tmpCamTarget, Math.min(1, dt * 12));
    this.lastCamRoll = sample.bankRad * 0.45 + this.bikeState.leanRad * -0.16;
    this.renderer.camera.position.set(
      this.lastCamBasePos.x + shakeX,
      this.lastCamBasePos.y + shakeY,
      this.lastCamBasePos.z,
    );
    this.renderer.camera.lookAt(this.lastCamTarget);
    this.renderer.camera.rotation.z += this.lastCamRoll;

    // Audio drive loop update
    const speedRatio = Math.min(1, this.bikeState.speedMps / this.bikeState.baseTopSpeedMps);
    this.audio.updateDriving(speedRatio, this.bikeState.nitroActiveTimer > 0, this.combatState.wantedStars, false);
    this.audio.updateMusicState(dt, {
      combo: this.combatState.combo,
      wantedStars: this.combatState.wantedStars,
      airborne: this.bikeState.airborneY > 0.25,
      bareRims: this.bikeState.oilWobbleTimer > 0,
      health01: Math.max(0, Math.min(1, this.bikeState.hp / Math.max(1, this.bikeState.maxHp))),
      turboActive: this.bikeState.nitroActiveTimer > 0,
      chromeActive: false,
    });

    // Throttled DOM HUD refresh (~20Hz)
    this.hudThrottle += dt;
    if (this.hudThrottle >= 0.05) {
      this.hudThrottle = 0;
      this.updateHud();
    }
  }

  private updateHud(): void {
    const set = (id: string, text: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };

    const mph = Math.round(this.bikeState.speedMps * 2.23694);
    set('hud-bounty', `$${this.combatState.bounty.toLocaleString()}`);
    set('hud-mph', String(mph));
    set('hud-dist', `${(this.bikeState.s / 1609.34).toFixed(2)} MI`);
    set('hud-weapon-name', getWeaponDef(this.combatState.weaponId).name.toUpperCase());
    set('hud-weapon-dur', `${this.combatState.durability}/${this.combatState.maxDurability}`);
    set('hud-stars', '★'.repeat(this.combatState.wantedStars) + '☆'.repeat(5 - this.combatState.wantedStars));
    const starsEl = document.getElementById('hud-stars');
    if (starsEl) starsEl.setAttribute('aria-label', `Wanted level ${this.combatState.wantedStars} of 5`);

    const hpPct = Math.round((this.bikeState.hp / Math.max(1, this.bikeState.maxHp)) * 100);
    const nitroPct = Math.round(this.bikeState.nitro);
    document.getElementById('hud-hp-meter')?.setAttribute('aria-valuenow', String(hpPct));
    document.getElementById('hud-nitro-meter')?.setAttribute('aria-valuenow', String(nitroPct));

    const comboEl = document.getElementById('hud-combo');
    if (comboEl) {
      comboEl.hidden = this.combatState.combo <= 1;
      comboEl.textContent = `${this.combatState.combo}x`;
    }

    const hpFill = document.getElementById('hud-hp-fill');
    if (hpFill) {
      hpFill.style.width = `${hpPct}%`;
      hpFill.classList.toggle('is-mid', hpPct < 50 && hpPct >= 25);
      hpFill.classList.toggle('is-low', hpPct < 25);
      hpFill.classList.toggle('is-healing', this.bikeState.healFlashTimer > 0);
    }
    set('hud-hp-val', `${Math.round(this.bikeState.hp)}/${this.bikeState.maxHp}`);

    const nitroFill = document.getElementById('hud-nitro-fill');
    if (nitroFill) nitroFill.style.width = `${nitroPct}%`;
    set('hud-nitro-val', `${nitroPct}%`);

    const calloutEl = document.getElementById('hud-callout');
    if (calloutEl) {
      calloutEl.hidden = this.combatState.lastCalloutTimer <= 0;
      calloutEl.textContent = this.combatState.lastCallout;
    }

    const toastEl = document.getElementById('hud-biome-toast');
    if (toastEl) {
      toastEl.hidden = this.biomeToastTimer <= 0;
      toastEl.textContent = this.biomeToastText;
    }

    const boss = this.entities?.getActiveBoss() ?? null;
    const bossBar = document.getElementById('hud-boss-bar');
    if (bossBar) {
      bossBar.hidden = !boss;
      if (boss) {
        set('hud-boss-name', boss.data.name ?? 'ROAD BOSS');
        const bossFill = document.getElementById('hud-boss-fill');
        if (bossFill) bossFill.style.width = `${Math.round((boss.data.hp / Math.max(1, boss.data.maxHp)) * 100)}%`;
      }
    }

    const rivalBar = document.getElementById('hud-rival-bar');
    if (rivalBar) {
      const focus = !boss ? this.entities?.getFocusTarget(this.bikeState.s, this.bikeState.lateralX) ?? null : null;
      rivalBar.hidden = !focus;
      if (focus) {
        set('hud-rival-name', focus.data.name ?? (focus.data.kind === 'patrol' ? 'PATROL' : 'RIVAL'));
        const rivalFill = document.getElementById('hud-rival-fill');
        if (rivalFill) rivalFill.style.width = `${Math.round((focus.data.hp / Math.max(1, focus.data.maxHp)) * 100)}%`;
      }
    }

    const hintEl = document.getElementById('hud-controls-hint');
    if (hintEl) {
      hintEl.classList.toggle('is-dimmed', this.totalHitsLanded >= 3);
    }

    if (this.entities) {
      const reach = getWeaponDef(this.combatState.weaponId).reachM;
      const threats = this.entities.getFlankIndicators(
        this.bikeState.s,
        this.bikeState.lateralX,
        reach,
        this.bikeState.airborneY,
      );
      const tL = document.getElementById('hud-threat-left');
      const tR = document.getElementById('hud-threat-right');
      if (tL) {
        tL.hidden = !threats.left.active;
        tL.classList.toggle('is-stealable', threats.left.stealable);
        tL.classList.toggle('is-in-range', threats.left.inRange && !threats.left.stealable);
        tL.textContent = threats.left.stealable ? 'STEAL!' : threats.left.inRange ? 'HIT!' : '\u2190';
      }
      if (tR) {
        tR.hidden = !threats.right.active;
        tR.classList.toggle('is-stealable', threats.right.stealable);
        tR.classList.toggle('is-in-range', threats.right.inRange && !threats.right.stealable);
        tR.textContent = threats.right.stealable ? 'STEAL!' : threats.right.inRange ? 'HIT!' : '\u2192';
      }
      const stealBtn = document.getElementById('btn-touch-steal');
      if (stealBtn) {
        const ready =
          threats.left.stealable ||
          threats.right.stealable ||
          (this.combatState.stealCooldownSec <= 0 && (threats.left.armedInRange || threats.right.armedInRange));
        stealBtn.classList.toggle('is-ready', ready);
      }
    }
  }

  private exposeQaHook(): void {
    window.__hogRash = {
      getState: () => {
        const stats = this.renderer.getDrawStats();
        const sample = sampleRoad(this.bikeState.s);
        return {
          phase: this.phase,
          bikeId: this.selectedBike,
          weaponId: this.combatState.weaponId,
          durability: this.combatState.durability,
          hp: Math.round(this.bikeState.hp),
          maxHp: this.bikeState.maxHp,
          speedMps: Number(this.bikeState.speedMps.toFixed(1)),
          distanceM: Number(this.bikeState.s.toFixed(1)),
          biome: sample.biome,
          bounty: this.combatState.bounty,
          combo: this.combatState.combo,
          wantedStars: this.combatState.wantedStars,
          knockouts: this.combatState.knockouts,
          steals: this.combatState.steals,
          bossActive: Boolean(this.entities?.getActiveBoss()),
          muted: this.audio.isMuted(),
          quality: this.renderer.getQuality(),
          filterMode: this.renderer.getFilterMode(),
          drawCalls: stats.drawCalls,
          triangles: stats.triangles,
          activeRivals: this.entities ? this.entities.enemies.filter((e) => !e.data.knockedOut).length : 0,
          activeTraffic: this.entities ? this.entities.traffic.filter((c) => c.active).length : 0,
          airborneY: Number(this.bikeState.airborneY.toFixed(2)),
          nitro: Math.round(this.bikeState.nitro),
          attackPhase: this.combatState.attackPhase,
          attackKind: this.combatState.attackKind,
          comboChainStep: this.combatState.comboChainStep,
          totalHitsLanded: this.totalHitsLanded,
          lastLeanSide: this.lastLeanSide,
          apologiesYelled: this.combatState.apologiesYelled,
          lastCallout: this.combatState.lastCallout,
          camYawRad: Number(
            (() => {
              this.renderer.camera.getWorldDirection(this.tmpCamForward);
              return Math.atan2(-this.tmpCamForward.x, -this.tmpCamForward.z);
            })().toFixed(4),
          ),
          trafficKos: this.trafficKosCount,
          draftCharge01: Number(this.bikeState.draftCharge01.toFixed(2)),
          stealCooldownSec: Number(this.combatState.stealCooldownSec.toFixed(2)),
          damageStage: (() => {
            const r = this.bikeState.hp / Math.max(1, this.bikeState.maxHp);
            return r <= 0.30 ? 2 : r <= 0.60 ? 1 : 0;
          })(),
          patrolsWrecked: this.combatState.patrolsWrecked,
          npcAirborneCount: this.entities ? this.entities.getNpcAirborneCount() : 0,
        };
      },
      selectBike: (id) => this.selectBike(id),
      startRun: () => this.startRun(),
      setQuality: (q) => this.setQuality(q),
      setFilterMode: (idx) => {
        this.renderer.setFilterMode(idx);
        this.syncFilterLabel();
      },
      toggleMute: () => this.toggleMute(),
      triggerAttack: (kind) => this.triggerCombatAction(kind),
      triggerAction: (req) => this.triggerCombatAction(req),
      advanceToBiome: (index) => {
        const targetS = Math.max(12, index * BIOME_LENGTH + 80);
        this.bikeState.s = targetS;
        this.consumedHazards.clear();
        this.consumedPickups.clear();
        this.world?.reset(targetS);
        this.entities?.reset(targetS);
        this.lastBiomeIndex = index;
        const sample = sampleRoad(targetS);
        this.biomeToastText = BIOME_PALETTES[sample.biome].label;
        this.biomeToastTimer = 2.0;
        this.positionPlayerRig();
        this.snapChaseCamera();
      },
      advanceToDistance: (s) => {
        const targetS = Math.max(12, s);
        this.bikeState.s = targetS;
        this.bikeState.lateralX = 1.2;
        this.bikeState.lateralVel = 0;
        this.bikeState.airborneY = 0;
        this.bikeState.verticalVel = 0;
        this.consumedHazards.clear();
        this.consumedPickups.clear();
        this.world?.reset(targetS);
        this.entities?.reset(targetS);
        this.positionPlayerRig();
        this.snapChaseCamera();
      },
      spawnTestRival: (side = 1, heavyWindup = false) => {
        if (!this.entities) return;
        const ent = this.entities.spawnEnemy('rival', this.bikeState.s, side, 'chain');
        ent.data.s = this.bikeState.s;
        ent.data.lateralX = this.bikeState.lateralX + side * 1.9;
        if (heavyWindup) {
          ent.data.attackPhase = 'windup';
          ent.data.attackHeavy = true;
          ent.data.attackTimer = 2.0;
        }
      },
      spawnTrafficCrashScenario: () => {
        this.selectBike('the-pack');
        this.startRun();
        this.bikeState.s = 80;
        this.bikeState.lateralX = 0.2;
        this.bikeState.lateralVel = 0;
        this.bikeState.speedMps = 44;
        this.world?.reset(80);
        this.entities?.reset(80);
        this.entities?.spawnTrafficCrashSetup(80, 0.2);
        this.positionPlayerRig();
        this.snapChaseCamera();
      },
      spawnPatrolCruiserDuelScenario: () => {
        this.selectBike('the-pack');
        this.startRun();
        this.combatState.knockouts = 4;
        recomputeWantedStars(this.combatState, 80);
        equipWeapon(this.combatState, 'crowbar');
        this.playerRig?.syncWeapon('crowbar');
        this.bikeState.s = 80;
        this.bikeState.lateralX = -0.8;
        this.bikeState.lateralVel = 0;
        this.bikeState.speedMps = 42;
        this.world?.reset(80);
        this.entities?.reset(80);
        this.entities?.spawnPatrolCruiserDuelSetup(80, -0.8);
        this.positionPlayerRig();
        this.snapChaseCamera();
      },
      spawnNpcRampScenario: () => {
        const ramp = generateChunkFeatures(4).hazards.find((h) => h.kind === 'ramp');
        const rampS = ramp ? ramp.s : 350;
        const rampLat = ramp ? ramp.lateralX : 1.2;
        const playerS = rampS - 10;
        const playerLat = rampLat >= 0 ? rampLat - 2.6 : rampLat + 2.6;
        this.selectBike('the-pack');
        this.startRun();
        this.bikeState.s = playerS;
        this.bikeState.lateralX = playerLat;
        this.bikeState.lateralVel = 0;
        this.bikeState.speedMps = 44;
        this.world?.reset(playerS);
        this.entities?.reset(playerS);
        this.entities?.spawnNpcRampSetup(playerS, rampS, rampLat);
        this.positionPlayerRig();
        this.snapChaseCamera();
      },
      triggerWipeout: () => this.beginWipeout(),
      setTestHp: (hp) => {
        const clamped = Math.max(1, Math.min(this.bikeState.maxHp, hp));
        this.bikeState.hp = clamped;
        this.playerRig?.setDamageRatio(clamped / Math.max(1, this.bikeState.maxHp));
      },
      triggerWrecked: () => this.triggerWrecked(),
      setUiHidden: (hidden) => {
        document.body.classList.toggle('hog-ui-hidden', hidden);
      },
      setCardHeroPose: (bikeId = 'the-pack') => {
        this.selectBike(bikeId);
        // Position well inside the highway so rolling hills & pine forest frame behind the bike
        this.bikeState.s = 112;
        this.bikeState.lateralX = 1.2;
        this.world?.reset(this.bikeState.s);
        this.entities?.reset(this.bikeState.s);
        if (this.entities) {
          const rival = this.entities.spawnEnemy('rival', this.bikeState.s, -1, 'bat');
          rival.data.s = this.bikeState.s - 3.6;
          rival.data.lateralX = -1.75;
          const pose = roadToWorld(rival.data.s, rival.data.lateralX, 0);
          rival.rig.root.position.set(pose.x, pose.y, pose.z);
          rival.rig.root.rotation.set(pose.slopeRad, pose.headingRad, pose.bankRad - 0.14);
        }
        this.cardHeroMode = true;
        this.titleOrbitPaused = true;
        this.setPhase('title');
        this.positionPlayerRig();
      },
    };
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.clearTransientInputs();
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    delete window.__hogRash;
    this.input.dispose();
    this.particles.dispose();
    this.playerRig?.dispose();
    this.world?.dispose();
    this.entities?.dispose();
    disposeSharedShadowTex();
    this.renderer.dispose();
  }
}
