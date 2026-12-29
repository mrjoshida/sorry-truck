import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { versionedAssetUrl } from '../core/BuildVersion';
import type { GraphicsQuality } from '../core/GraphicsQuality';
import {
  computePoliceHeat,
  pickPoliceUnitType,
  type PoliceHeatProfile,
  type PoliceHeatTier,
  type PoliceUnitType,
} from '../core/PoliceEscalation';
import {
  PLANET_RADIUS,
  greatCircleDistance,
  parallelTransportForward,
  parallelTransportForwardInto,
  surfaceBasis,
  tangentSteer,
  writeSurfaceQuaternion,
} from '../world/PlanetMath';
import type { ParticleSystem } from '../render/ParticleSystem';
import type { BuildingCollider } from '../world/BuildingArchitect';
import { computeWallSlideResponse, resolveCircleBuildingOBB } from '../world/CollisionMath';

interface PoliceUnit {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  forward: THREE.Vector3;
  vel: THREE.Vector3;
  flankSide: number; // -1 left, 0 chase, +1 right
  stunTimer: number;
  rubbleSlowTimer: number;
  ramCooldown: number;
  trailerHitCooldown: number;
  nearMissCooldown: number;
  unitType?: PoliceUnitType;
  isSwat: boolean;
  hp: number;
  destroyed: boolean;
  wreckTimer: number;
  wreckSpinVel: number;
  wreckRoll: number;
  wreckPitch: number;
  wreckSmokeTimer: number;
  lastAttackerTimer: number;
  redMat: THREE.MeshStandardMaterial | null;
  blueMat: THREE.MeshStandardMaterial | null;
  clonedMats: THREE.Material[];
  strobePhase: number;
}

interface SpikeStrip {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  age: number;
}

export type CruiserWreckCause =
  | 'spike'
  | 'building'
  | 'ram'
  | 'flood'
  | 'gantry'
  | 'billboard'
  | 'beacon'
  | 'container'
  | 'log'
  | 'trailer'
  | 'airslam';

export interface PoliceReplayPose {
  pos: [number, number, number];
  forward: [number, number, number];
  destroyed: boolean;
  wreckRoll: number;
  wreckPitch: number;
  unitType: PoliceUnitType;
  isSwat: boolean;
  visible: boolean;
}

export interface PoliceSavedVisualPose {
  visible: boolean;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  redEmissive: number;
  blueEmissive: number;
}

export interface CruiserWreckEvent {
  pos: THREE.Vector3;
  up: THREE.Vector3;
  label: string;
  dollars: number;
  cause: CruiserWreckCause;
  unitType: PoliceUnitType;
  isSwat: boolean;
}

export interface PoliceUpdateResult {
  nearbyWithin11m: number;
  damageToPlayer: number;
  shoveToPlayer: THREE.Vector3;
  pitYawKickRad: number;
  heatTier: PoliceHeatTier;
  heatTierLabel: string;
  cruisersSmashed: Array<{ pos: THREE.Vector3; up: THREE.Vector3; label: string; dollars: number }>;
  cruisersDestroyed: CruiserWreckEvent[];
  nearMissCount: number;
  spikeStripHit: boolean;
  spikeStripsCrushed: number;
  lastDamagingUnitType: PoliceUnitType | null;
}

interface UnitSpecs {
  hp: number;
  maxSpd: number;
  turnRate: number;
  unitRadius: number;
  hitRadius: number;
  boxedWeight: number;
  shockwaveKnockbackScale: number;
  shockwaveStunScale: number;
  ramDmgFast: number;
  ramDmgSlow: number;
}

function getUnitType(u: PoliceUnit): PoliceUnitType {
  return u.unitType ?? (u.isSwat ? 'swat' : 'cruiser');
}

function getUnitSpecs(
  unitType: PoliceUnitType,
  wantedStars: number,
  heat: PoliceHeatProfile,
): UnitSpecs {
  if (unitType === 'enforcer') {
    return {
      hp: 280,
      maxSpd: Math.min(36.0, 33.0 + heat.heat01 * 3.0),
      turnRate: 1.85,
      unitRadius: 2.45,
      hitRadius: 4.7,
      boxedWeight: 2,
      shockwaveKnockbackScale: 0.45,
      shockwaveStunScale: 0.55,
      ramDmgFast: 10.5,
      ramDmgSlow: 13.0,
    };
  }
  if (unitType === 'interceptor') {
    return {
      hp: 80,
      maxSpd: Math.min(44.5, 41.5 + heat.heat01 * 3.0),
      turnRate: 3.8,
      unitRadius: 1.72,
      hitRadius: 3.75,
      boxedWeight: 1,
      shockwaveKnockbackScale: 1.0,
      shockwaveStunScale: 1.0,
      ramDmgFast: 3.0,
      ramDmgSlow: 4.2,
    };
  }
  if (unitType === 'swat') {
    return {
      hp: 165,
      maxSpd: 30.5 + heat.speedBonusMps * 0.7,
      turnRate: 2.1,
      unitRadius: 2.15,
      hitRadius: 4.3,
      boxedWeight: 1,
      shockwaveKnockbackScale: 0.85,
      shockwaveStunScale: 0.85,
      ramDmgFast: 7.5,
      ramDmgSlow: 9.5,
    };
  }
  return {
    hp: 100,
    maxSpd: 33.5 + wantedStars * 0.9 + heat.speedBonusMps,
    turnRate: 2.9,
    unitRadius: 1.75,
    hitRadius: 3.85,
    boxedWeight: 1,
    shockwaveKnockbackScale: 1.0,
    shockwaveStunScale: 1.0,
    ramDmgFast: 4.2,
    ramDmgSlow: 6.0,
  };
}

const POLICE_CULL_DIST_SQ = 92 * 92;
const SHADOW_BODY_NAMES = new Set(['BodyMid']);
const WRECK_LIFETIME_SEC = 3.4;
const TITLE_DEMO_OFFSETS = [
  { back: -7.2, side: -5.6 },
  { back: -10.2, side: 6.2 },
] as const;

export class PoliceDirector {
  private readonly scene: THREE.Scene;
  private template: THREE.Group | null = null;
  private swatTemplate: THREE.Group | null = null;
  private interceptorTemplate: THREE.Group | null = null;
  private enforcerTemplate: THREE.Group | null = null;
  private units: PoliceUnit[] = [];
  private spikeStrips: SpikeStrip[] = [];
  private spikeDeployTimer = 10;
  private elapsed = 0;
  private readonly _up = new THREE.Vector3();
  private readonly _playerUp = new THREE.Vector3();
  private readonly _playerRight = new THREE.Vector3();
  private readonly _targetPos = new THREE.Vector3();
  private readonly _desiredVel = new THREE.Vector3();
  private readonly _diff = new THREE.Vector3();
  private readonly _away = new THREE.Vector3();
  private readonly _push = new THREE.Vector3();
  private readonly _uRight = new THREE.Vector3();
  private readonly _tiltEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _tiltQuat = new THREE.Quaternion();
  private readonly _tmpFwd = new THREE.Vector3();
  private readonly _tmpPos = new THREE.Vector3();
  private readonly _activePositions: THREE.Vector3[] = [];
  private readonly _rankedScratch: Array<{ u: PoliceUnit; dSq: number }> = [];
  private readonly _updateResult: PoliceUpdateResult = {
    nearbyWithin11m: 0,
    damageToPlayer: 0,
    shoveToPlayer: new THREE.Vector3(),
    pitYawKickRad: 0,
    heatTier: 0,
    heatTierLabel: '',
    cruisersSmashed: [],
    cruisersDestroyed: [],
    nearMissCount: 0,
    spikeStripHit: false,
    spikeStripsCrushed: 0,
    lastDamagingUnitType: null,
  };
  private readonly spikeBarGeo = new THREE.BoxGeometry(7.2, 0.24, 0.72);
  private readonly spikeGeo = new THREE.ConeGeometry(0.11, 0.36, 4);
  private readonly spikeBarMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0xd97706, emissiveIntensity: 1.2, roughness: 0.4 });
  private readonly spikeMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.3, metalness: 0.85 });
  private isUltra = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  private applyMaterialQuality(mat: THREE.MeshStandardMaterial): void {
    const nm = mat.name;
    if (
      nm === 'Tire' ||
      nm === 'TireRubber' ||
      nm === 'LightbarRed' ||
      nm === 'LightbarBlue' ||
      nm === 'LightRed' ||
      nm === 'LightBlue'
    ) {
      return;
    }
    if (this.isUltra) {
      mat.envMapIntensity = nm === 'Rim' || nm === 'DarkGlass' ? 2.2 : 1.85;
      if (nm === 'PoliceWhite' || nm === 'PoliceBlack' || nm === 'PoliceDoorDecal' || nm === 'InterceptorNavy') {
        mat.roughness = 0.16;
      }
    } else {
      mat.envMapIntensity = 1.0;
      if (nm === 'PoliceWhite' || nm === 'InterceptorNavy') mat.roughness = 0.24;
      else if (nm === 'PoliceBlack' || nm === 'PoliceDoorDecal') mat.roughness = 0.28;
    }
  }

  setGraphicsQuality(quality: GraphicsQuality): void {
    this.isUltra = quality === 'ultra';
    for (const tpl of [this.template, this.swatTemplate, this.interceptorTemplate, this.enforcerTemplate]) {
      tpl?.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const raw = (obj as THREE.Mesh).material;
          for (const m of Array.isArray(raw) ? raw : [raw]) {
            if (m && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
              this.applyMaterialQuality(m as THREE.MeshStandardMaterial);
            }
          }
        }
      });
    }
    for (const u of this.units) {
      for (const m of u.clonedMats) {
        if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
          this.applyMaterialQuality(m as THREE.MeshStandardMaterial);
        }
      }
    }
  }

  async load(): Promise<void> {
    const loader = new GLTFLoader();
    const [suvGltf, swatGltf, interceptorGltf, enforcerGltf] = await Promise.all([
      loader.loadAsync(versionedAssetUrl('/assets/models/police_suv.glb')),
      loader.loadAsync(versionedAssetUrl('/assets/models/swat_van.glb')).catch(() => null),
      loader.loadAsync(versionedAssetUrl('/assets/models/state_interceptor.glb')).catch(() => null),
      loader.loadAsync(versionedAssetUrl('/assets/models/heavy_enforcer.glb')).catch(() => null),
    ]);
    this.template = suvGltf.scene;
    if (swatGltf) this.swatTemplate = swatGltf.scene;
    if (interceptorGltf) this.interceptorTemplate = interceptorGltf.scene;
    if (enforcerGltf) this.enforcerTemplate = enforcerGltf.scene;
  }

  /** Pre-compile SUV, SWAT, Interceptor & Enforcer shaders once during load so mid-chase spawns never stall. */
  prewarmShaders(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    const tempNodes: THREE.Object3D[] = [];
    for (const tpl of [this.template, this.swatTemplate, this.interceptorTemplate, this.enforcerTemplate]) {
      if (!tpl) continue;
      tpl.visible = true;
      scene.add(tpl);
      tempNodes.push(tpl);
    }
    if (tempNodes.length > 0) {
      renderer.compile(scene, camera);
      for (const n of tempNodes) scene.remove(n);
    }
  }

  private disposeUnit(u: PoliceUnit): void {
    this.scene.remove(u.mesh);
    if (u.clonedMats) {
      for (const m of u.clonedMats) {
        m.dispose();
      }
      u.clonedMats.length = 0;
    }
  }

  reset(): void {
    for (const u of this.units) {
      this.disposeUnit(u);
    }
    for (const s of this.spikeStrips) {
      this.scene.remove(s.mesh);
    }
    this.units = [];
    this.spikeStrips = [];
    this.spikeDeployTimer = 10;
  }

  getPositions(): THREE.Vector3[] {
    this._activePositions.length = 0;
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (!u.destroyed) this._activePositions.push(u.pos);
    }
    return this._activePositions;
  }

  getActiveCount(): number {
    let count = 0;
    for (const u of this.units) {
      if (!u.destroyed) count++;
    }
    return count;
  }

  /** Lightweight air-horn startle (gentle nudge & brief hesitation; no spin-out, pop, or spike disarm). */
  applyHornStartle(origin: THREE.Vector3, radius = 11): number {
    if (!Number.isFinite(radius) || radius <= 0) return 0;
    let nudged = 0;
    for (const u of this.units) {
      if (u.destroyed) continue;
      const dist = u.pos.distanceTo(origin);
      if (dist >= radius || dist <= 0.05) continue;
      const up = u.pos.clone().normalize();
      const away = u.pos.clone().sub(origin);
      away.addScaledVector(up, -away.dot(up));
      if (away.lengthSq() < 1e-4) away.copy(u.forward).negate();
      else away.normalize();
      u.vel.addScaledVector(away, 12.0);
      u.stunTimer = Math.max(u.stunTimer, 0.3);
      nudged++;
    }
    return nudged;
  }

  /** Startles & radially blasts nearby police cruisers outward (canceling inward chase velocity) + disarms spike strips. */
  applyApologyShockwave(
    origin: THREE.Vector3,
    radius = 26,
    fuelScorch = false,
    secondaryOrigin?: THREE.Vector3,
    particles?: ParticleSystem,
  ): { pushed: number; spikeDisarmed: number } {
    if (!Number.isFinite(radius) || radius <= 0) {
      return { pushed: 0, spikeDisarmed: 0 };
    }
    let pushed = 0;
    const baseOut = fuelScorch ? 44.0 : 34.0;
    const stunSec = fuelScorch ? 1.85 : 1.35;
    const outerRadius = radius * 1.32;
    const segVec = secondaryOrigin ? secondaryOrigin.clone().sub(origin) : null;
    const segLenSq = segVec ? segVec.lengthSq() : 0;
    const bestOrigin = new THREE.Vector3();

    for (const u of this.units) {
      if (u.destroyed) continue;
      // Project onto closest point along [origin, secondaryOrigin] so cruisers flanking near the hitch blast laterally instead of toward the cab
      if (secondaryOrigin && segVec && segLenSq > 1e-6) {
        const t = THREE.MathUtils.clamp(
          ((u.pos.x - origin.x) * segVec.x +
            (u.pos.y - origin.y) * segVec.y +
            (u.pos.z - origin.z) * segVec.z) /
            segLenSq,
          0,
          1,
        );
        bestOrigin.copy(origin).addScaledVector(segVec, t);
      } else {
        bestOrigin.copy(origin);
      }
      const dist = u.pos.distanceTo(bestOrigin);
      if (dist >= outerRadius) continue;

      const up = u.pos.clone().normalize();
      const away = u.pos.clone().sub(bestOrigin);
      away.addScaledVector(up, -away.dot(up));
      if (away.lengthSq() < 1e-4) away.copy(u.forward).negate();
      else away.normalize();

      // Cancel inward chase velocity first so charging 5-star units fully reverse outward!
      const radial = u.vel.dot(away);
      if (radial < 0) {
        u.vel.addScaledVector(away, -radial);
      }

      if (dist < radius) {
        const uType = getUnitType(u);
        const kbScale = uType === 'enforcer' ? 0.45 : uType === 'swat' ? 0.85 : 1.0;
        const stunScale = uType === 'enforcer' ? 0.55 : uType === 'swat' ? 0.85 : 1.0;
        const falloff = 1.0 - 0.35 * (dist / radius);
        const targetOut = baseOut * falloff * kbScale;
        const outNow = u.vel.dot(away);
        if (outNow < targetOut) {
          u.vel.addScaledVector(away, targetOut - outNow);
        }
        // Close-range instant pop so boxed-in cruisers jump visibly off the fenders on frame 1
        if (dist < 10.5) {
          const bump = Math.min(1.8, (10.5 - dist) * 0.35) * kbScale;
          u.pos.addScaledVector(away, bump).normalize().multiplyScalar(PLANET_RADIUS);
          u.mesh.position.copy(u.pos);
        }
        // Visible fishtail spin-out away from blast
        const spinSign = u.flankSide >= 0 ? 1 : -1;
        u.forward.applyAxisAngle(up, spinSign * (0.85 + 0.35 * falloff) * kbScale);
        parallelTransportForwardInto(u.forward, up, u.forward);

        u.stunTimer = Math.max(u.stunTimer, stunSec * stunScale);
        u.lastAttackerTimer = 3.5;
        if (particles) {
          particles.emitSparks(u.pos.clone().addScaledVector(up, 0.9), away, up, 6);
        }
        pushed++;
      } else {
        // Outer startle ring keeps perimeter 5-star cops from instantly swarming back in
        const uType = getUnitType(u);
        const kbScale = uType === 'enforcer' ? 0.45 : uType === 'swat' ? 0.85 : 1.0;
        const stunScale = uType === 'enforcer' ? 0.55 : uType === 'swat' ? 0.85 : 1.0;
        const outerTarget = 18.0 * kbScale;
        const outNow = u.vel.dot(away);
        if (outNow < outerTarget) {
          u.vel.addScaledVector(away, outerTarget - outNow);
        }
        u.stunTimer = Math.max(u.stunTimer, 0.7 * stunScale);
      }
    }
    let spikeDisarmed = 0;
    const spikeRadius = Math.min(radius, fuelScorch ? 26 : 20);
    for (let i = this.spikeStrips.length - 1; i >= 0; i--) {
      const stripPos = this.spikeStrips[i].pos;
      const hitPrimary = stripPos.distanceTo(origin) < spikeRadius;
      const hitSecondary = secondaryOrigin ? stripPos.distanceTo(secondaryOrigin) < spikeRadius : false;
      if (hitPrimary || hitSecondary) {
        this.scene.remove(this.spikeStrips[i].mesh);
        this.spikeStrips.splice(i, 1);
        spikeDisarmed++;
      }
    }
    return { pushed, spikeDisarmed };
  }

  /** Rolling timber log impact: spins out & wrecks chasing cruisers struck by dropped logs. */
  applyLogImpact(
    logPos: THREE.Vector3,
    radius: number,
    particles: ParticleSystem,
  ): CruiserWreckEvent[] {
    const tmpRes = this.makeEmptyResult();
    const rSq = radius * radius;
    for (const u of this.units) {
      if (u.destroyed) continue;
      if (u.pos.distanceToSquared(logPos) > rSq) continue;
      const up = u.pos.clone().normalize();
      u.lastAttackerTimer = 3.5;
      u.vel.addScaledVector(up, 5.0);
      this.destroyUnit(u, 'log', up, particles, tmpRes);
    }
    return tmpRes.cruisersDestroyed;
  }

  /** Solid cop-vs-trailer collision: drift whip or chrome wrecks cruisers with zero damage; straight hits bounce cops & chip trailer HP. */
  resolveTrailerContact(
    centerPos: THREE.Vector3,
    tailPos: THREE.Vector3,
    whipIntensity01: number,
    chromeInvincible: boolean,
    particles: ParticleSystem,
  ): { wrecked: CruiserWreckEvent[]; trailerDamage: number; copsBounced: number } {
    const tmpRes = this.makeEmptyResult();
    let trailerDamage = 0;
    let copsBounced = 0;
    const centerR = 3.8;
    const tailR = 4.3;
    const centerRSq = centerR * centerR;
    const tailRSq = tailR * tailR;
    const whipKills = whipIntensity01 >= 0.16 || chromeInvincible;

    for (const u of this.units) {
      if (u.destroyed) continue;
      const dCenterSq = u.pos.distanceToSquared(centerPos);
      const dTailSq = u.pos.distanceToSquared(tailPos);
      const hitCenter = dCenterSq <= centerRSq;
      const hitTail = dTailSq <= tailRSq;
      if (!hitCenter && !hitTail) continue;

      const useTail = hitTail && (!hitCenter || dTailSq <= dCenterSq);
      const refOrigin = useTail ? tailPos : centerPos;
      const refRadius = useTail ? tailR : centerR;
      this._up.copy(u.pos).normalize();
      this._away.copy(u.pos).sub(refOrigin);
      this._away.addScaledVector(this._up, -this._away.dot(this._up));
      if (this._away.lengthSq() < 1e-4) this._away.copy(u.forward).negate();
      else this._away.normalize();

      if (whipKills) {
        u.lastAttackerTimer = 3.5;
        u.vel.addScaledVector(this._away, 26.0 + whipIntensity01 * 14.0);
        u.vel.addScaledVector(this._up, 6.0);
        this.destroyUnit(u, 'trailer', this._up, particles, tmpRes);
        continue;
      }

      // Straight driving: keep cruisers solidly outside the trailer body (no clipping into cab).
      const dNow = Math.sqrt(Math.max(0.0001, useTail ? dTailSq : dCenterSq));
      const sepNeeded = refRadius + 0.12 - dNow;
      if (sepNeeded > 0) {
        u.pos.addScaledVector(this._away, sepNeeded).normalize().multiplyScalar(PLANET_RADIUS);
        u.mesh.position.copy(u.pos);
      }
      const inward = u.vel.dot(this._away);
      if (inward < 0) {
        u.vel.addScaledVector(this._away, -inward);
      }

      if (u.trailerHitCooldown <= 0) {
        u.trailerHitCooldown = 1.0;
        u.vel.addScaledVector(this._away, 18.0);
        u.stunTimer = Math.max(u.stunTimer, 0.65);
        particles.emitSparks(u.pos.clone().addScaledVector(this._up, 0.9), this._away, this._up, 10);
        trailerDamage += u.isSwat ? 18 : 12;
        copsBounced++;
      }
    }

    return { wrecked: tmpRes.cruisersDestroyed, trailerDamage: Math.min(20, trailerDamage), copsBounced };
  }

  /** Swinging articulated logging trailer whip: wrecks cruisers caught across center or tail sweep. */
  applyTrailerWhip(
    centerPos: THREE.Vector3,
    tailPos: THREE.Vector3,
    whipIntensity01: number,
    particles: ParticleSystem,
  ): CruiserWreckEvent[] {
    if (whipIntensity01 < 0.16) return [];
    return this.resolveTrailerContact(centerPos, tailPos, whipIntensity01, false, particles).wrecked;
  }

  /** Big Air touchdown shockwave: wrecks inner cruisers, shoves outer units & clears spikes. */
  applyAirSlam(
    origin: THREE.Vector3,
    wreckRadius: number,
    pushRadius: number,
    particles: ParticleSystem,
  ): { wrecked: CruiserWreckEvent[]; pushed: number; spikeDisarmed: number } {
    const tmpRes = this.makeEmptyResult();
    const wreckSq = wreckRadius * wreckRadius;
    const pushSq = pushRadius * pushRadius;
    let pushed = 0;

    for (const u of this.units) {
      if (u.destroyed) continue;
      const dSq = u.pos.distanceToSquared(origin);
      if (dSq > pushSq || dSq < 0.0001) continue;
      const up = u.pos.clone().normalize();
      const away = u.pos.clone().sub(origin);
      away.addScaledVector(up, -away.dot(up));
      if (away.lengthSq() < 1e-4) away.copy(u.forward).negate();
      else away.normalize();

      u.vel.addScaledVector(away, 30.0);
      u.stunTimer = Math.max(u.stunTimer, 1.45);
      u.lastAttackerTimer = 3.5;
      pushed++;

      if (dSq <= wreckSq) {
        this.destroyUnit(u, 'airslam', up, particles, tmpRes);
      }
    }

    let spikeDisarmed = 0;
    for (let i = this.spikeStrips.length - 1; i >= 0; i--) {
      if (this.spikeStrips[i].pos.distanceToSquared(origin) <= pushSq) {
        this.scene.remove(this.spikeStrips[i].mesh);
        this.spikeStrips.splice(i, 1);
        spikeDisarmed++;
      }
    }

    return { wrecked: tmpRes.cruisersDestroyed, pushed, spikeDisarmed };
  }

  /** Lightweight sample of nearest police unit transforms for Highlight GIF recording. */
  sampleNearestPoses(origin: THREE.Vector3, maxCount = 6): PoliceReplayPose[] {
    if (this.units.length === 0) return [];
    const ranked = this._rankedScratch;
    ranked.length = 0;
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.mesh.visible) {
        ranked.push({ u, dSq: u.pos.distanceToSquared(origin) });
      }
    }
    if (ranked.length === 0) return [];
    ranked.sort((a, b) => a.dSq - b.dSq);
    const limit = Math.min(maxCount, ranked.length);
    const out: PoliceReplayPose[] = new Array(limit);
    for (let i = 0; i < limit; i++) {
      const u = ranked[i].u;
      out[i] = {
        pos: [u.pos.x, u.pos.y, u.pos.z],
        forward: [u.forward.x, u.forward.y, u.forward.z],
        destroyed: u.destroyed,
        wreckRoll: u.wreckRoll,
        wreckPitch: u.wreckPitch,
        unitType: getUnitType(u),
        isSwat: u.isSwat,
        visible: u.mesh.visible,
      };
    }
    return out;
  }

  saveVisualPoses(): PoliceSavedVisualPose[] {
    return this.units.map((u) => ({
      visible: u.mesh.visible,
      pos: u.mesh.position.clone(),
      quat: u.mesh.quaternion.clone(),
      redEmissive: u.redMat?.emissiveIntensity ?? 0,
      blueEmissive: u.blueMat?.emissiveIntensity ?? 0,
    }));
  }

  applyReplayPoses(poses: readonly PoliceReplayPose[], frameIdx = 0): void {
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      const pose = poses[i];
      if (!pose || !pose.visible) {
        u.mesh.visible = false;
        continue;
      }
      u.mesh.visible = true;
      this._tmpPos.set(pose.pos[0], pose.pos[1], pose.pos[2]);
      this._up.copy(this._tmpPos).normalize();
      this._tmpFwd.set(pose.forward[0], pose.forward[1], pose.forward[2]);
      parallelTransportForwardInto(this._tmpFwd, this._up, this._tmpFwd);
      u.mesh.position.copy(this._tmpPos);
      writeSurfaceQuaternion(this._tmpPos, this._tmpFwd, u.mesh.quaternion);
      if (pose.destroyed) {
        u.mesh.position.addScaledVector(this._up, 0.35);
        this._tiltEuler.set(pose.wreckPitch, 0, pose.wreckRoll);
        this._tiltQuat.setFromEuler(this._tiltEuler);
        u.mesh.quaternion.multiply(this._tiltQuat);
        if (u.redMat) u.redMat.emissiveIntensity = 0;
        if (u.blueMat) u.blueMat.emissiveIntensity = 0;
      } else {
        const flash = (frameIdx + i) % 2 === 0;
        if (u.redMat) u.redMat.emissiveIntensity = flash ? 9.5 : 0.4;
        if (u.blueMat) u.blueMat.emissiveIntensity = flash ? 0.4 : 9.5;
      }
    }
  }

  restoreVisualPoses(saved: readonly PoliceSavedVisualPose[]): void {
    for (let i = 0; i < this.units.length; i++) {
      const s = saved[i];
      if (!s) continue;
      const u = this.units[i];
      u.mesh.visible = s.visible;
      u.mesh.position.copy(s.pos);
      u.mesh.quaternion.copy(s.quat);
      if (u.redMat) u.redMat.emissiveIntensity = s.redEmissive;
      if (u.blueMat) u.blueMat.emissiveIntensity = s.blueEmissive;
    }
  }

  /** Flash-flood wave from a toppled water tower: washes away outer units and wrecks close cruisers. */
  applyFloodWave(
    origin: THREE.Vector3,
    wreckRadius: number,
    pushRadius: number,
    particles: ParticleSystem,
  ): { wrecked: CruiserWreckEvent[]; pushed: number; spikeDisarmed: number } {
    const tmpRes = this.makeEmptyResult();
    let pushed = 0;
    const wreckSq = wreckRadius * wreckRadius;
    const pushSq = pushRadius * pushRadius;

    for (const u of this.units) {
      if (u.destroyed) continue;
      const dSq = u.pos.distanceToSquared(origin);
      if (dSq > pushSq || dSq < 0.0001) continue;
      const up = u.pos.clone().normalize();
      const away = u.pos.clone().sub(origin);
      away.addScaledVector(up, -away.dot(up));
      if (away.lengthSq() < 1e-4) away.copy(u.forward).negate();
      else away.normalize();

      u.vel.addScaledVector(away, 32.0);
      u.stunTimer = 1.6;
      u.lastAttackerTimer = 3.5;
      pushed++;

      if (dSq <= wreckSq) {
        this.destroyUnit(u, 'flood', up, particles, tmpRes);
      }
    }

    let spikeDisarmed = 0;
    for (let i = this.spikeStrips.length - 1; i >= 0; i--) {
      if (this.spikeStrips[i].pos.distanceToSquared(origin) <= pushSq) {
        this.scene.remove(this.spikeStrips[i].mesh);
        this.spikeStrips.splice(i, 1);
        spikeDisarmed++;
      }
    }

    return { wrecked: tmpRes.cruisersDestroyed, pushed, spikeDisarmed };
  }

  private makeEmptyResult(): PoliceUpdateResult {
    return {
      nearbyWithin11m: 0,
      damageToPlayer: 0,
      shoveToPlayer: new THREE.Vector3(),
      pitYawKickRad: 0,
      heatTier: 0,
      heatTierLabel: '',
      cruisersSmashed: [],
      cruisersDestroyed: [],
      nearMissCount: 0,
      spikeStripHit: false,
      spikeStripsCrushed: 0,
      lastDamagingUnitType: null,
    };
  }

  /** Instant crush wreck for falling gantries, billboards, or shipping containers. */
  applyDropCrush(
    origin: THREE.Vector3,
    radius: number,
    cause: 'gantry' | 'billboard' | 'container',
    particles: ParticleSystem,
  ): CruiserWreckEvent[] {
    const tmpRes = this.makeEmptyResult();
    const rSq = radius * radius;
    for (const u of this.units) {
      if (u.destroyed) continue;
      if (u.pos.distanceToSquared(origin) > rSq) continue;
      const up = u.pos.clone().normalize();
      u.lastAttackerTimer = 3.5;
      this.destroyUnit(u, cause, up, particles, tmpRes);
    }
    return tmpRes.cruisersDestroyed;
  }

  /** Fresnel beacon flash: wrecks very close units and blinds/spins out units inside blindRadius. */
  applyBlindingFlash(
    origin: THREE.Vector3,
    wreckRadius: number,
    blindRadius: number,
    stunSec: number,
    particles: ParticleSystem,
  ): { wrecked: CruiserWreckEvent[]; blinded: number } {
    const tmpRes = this.makeEmptyResult();
    const wreckSq = wreckRadius * wreckRadius;
    const blindSq = blindRadius * blindRadius;
    let blinded = 0;

    for (const u of this.units) {
      if (u.destroyed) continue;
      const dSq = u.pos.distanceToSquared(origin);
      if (dSq > blindSq) continue;
      const up = u.pos.clone().normalize();
      u.lastAttackerTimer = 3.5;
      blinded++;
      if (dSq <= wreckSq) {
        this.destroyUnit(u, 'beacon', up, particles, tmpRes);
      } else {
        const side = new THREE.Vector3().crossVectors(u.forward, up).normalize();
        const sign = Math.random() < 0.5 ? -1 : 1;
        u.forward.applyAxisAngle(up, sign * 1.4);
        u.forward = parallelTransportForward(u.forward, up);
        u.vel.addScaledVector(side, sign * 18.0);
        u.stunTimer = Math.max(u.stunTimer, stunSec);
      }
    }
    return { wrecked: tmpRes.cruisersDestroyed, blinded };
  }

  /** Grain-silo dust/chaff cloud: blinds and stalls pursuing units inside radius. */
  applyDustCloud(origin: THREE.Vector3, radius: number, stunSec: number): number {
    const rSq = radius * radius;
    let blinded = 0;
    for (const u of this.units) {
      if (u.destroyed) continue;
      if (u.pos.distanceToSquared(origin) > rSq) continue;
      u.stunTimer = Math.max(u.stunTimer, stunSec);
      u.vel.multiplyScalar(0.35);
      blinded++;
    }
    return blinded;
  }

  /** Collapsed setpiece rubble zone: slows, damps, and fishtails pursuing cruisers without extra draw calls. */
  applyRubbleTrap(
    origin: THREE.Vector3,
    radiusM: number,
    slowDurationSec: number,
    particles?: ParticleSystem,
  ): number {
    if (!Number.isFinite(slowDurationSec) || slowDurationSec <= 0) return 0;
    const rSq = radiusM * radiusM;
    let trapped = 0;
    for (const u of this.units) {
      if (u.destroyed) continue;
      if (u.pos.distanceToSquared(origin) > rSq) continue;
      const newlyTrapped = u.rubbleSlowTimer <= 0.05;
      u.rubbleSlowTimer = Math.max(u.rubbleSlowTimer, slowDurationSec);
      if (newlyTrapped) {
        u.vel.multiplyScalar(0.6);
        if (particles) {
          this._up.copy(u.pos).normalize();
          this._away.copy(u.forward).negate();
          particles.emitSparks(this._targetPos.copy(u.pos).addScaledVector(this._up, 0.7), this._away, this._up, 6);
        }
      }
      trapped++;
    }
    return trapped;
  }

  /** Ongoing hazard check for the fallen Big Ope Bridge gantry across the highway. */
  checkGantryHazard(
    origin: THREE.Vector3,
    radius: number,
    particles: ParticleSystem,
  ): CruiserWreckEvent[] {
    const tmpRes = this.makeEmptyResult();
    const rSq = radius * radius;
    for (const u of this.units) {
      if (u.destroyed) continue;
      if (u.pos.distanceToSquared(origin) > rSq) continue;
      if (u.vel.lengthSq() <= 10 * 10) continue;
      const up = u.pos.clone().normalize();
      u.lastAttackerTimer = 3.5;
      this.destroyUnit(u, 'gantry', up, particles, tmpRes);
    }
    return tmpRes.cruisersDestroyed;
  }

  /** Arrange a dramatic flashing semi-circle of sheriff SUVs around the busted truck in the ditch! */
  arrangeBustedCircle(truckPos: THREE.Vector3, truckForward: THREE.Vector3): void {
    // Clear destroyed wrecks before positioning the intact busted semi-circle
    for (let i = this.units.length - 1; i >= 0; i--) {
      if (this.units[i].destroyed) {
        this.disposeUnit(this.units[i]);
        this.units.splice(i, 1);
      }
    }

    const up = truckPos.clone().normalize();
    const fwd = parallelTransportForward(truckForward, up);
    const right = new THREE.Vector3().crossVectors(fwd, up).normalize();

    // Ensure at least 5 sheriff SUVs surround the busted truck
    while (this.units.length < 5 && this.template) {
      this.spawnUnit(truckPos, truckForward, 'cruiser', this.units.length);
    }

    const ringCount = Math.min(8, this.units.length);
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (i < ringCount) {
        const angle = -2.2 + (i / Math.max(1, ringCount - 1)) * 4.4;
        const dist = 7.8 + (i % 2) * 2.2;
        const offset = fwd
          .clone()
          .multiplyScalar(Math.cos(angle) * dist)
          .addScaledVector(right, Math.sin(angle) * dist);
        u.pos.copy(truckPos).add(offset).normalize().multiplyScalar(PLANET_RADIUS);
        const toTruck = truckPos.clone().sub(u.pos);
        const uUp = u.pos.clone().normalize();
        u.forward.copy(parallelTransportForward(toTruck, uUp));
        u.vel.set(0, 0, 0);
        const basis = surfaceBasis(u.pos, u.forward);
        u.mesh.position.copy(u.pos);
        u.mesh.quaternion.copy(basis.quaternion);
      } else {
        u.mesh.visible = false;
      }
    }
  }

  /** Lightweight live police chase demo orbiting behind the truck on the title screen. */
  updateTitleDemo(dt: number, truckPos: THREE.Vector3, truckForward: THREE.Vector3): void {
    this.elapsed += dt;
    if (!this.template) return;

    while (this.units.length < 2) {
      this.spawnUnit(truckPos, truckForward, 'cruiser', this.units.length);
    }

    this._playerUp.copy(truckPos).normalize();
    parallelTransportForwardInto(truckForward, this._playerUp, this._tmpFwd);
    this._playerRight.crossVectors(this._tmpFwd, this._playerUp).normalize();

    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      const flash = Math.sin(this.elapsed * 16 + u.strobePhase) > 0;
      if (u.redMat) u.redMat.emissiveIntensity = flash ? 9.5 : 0.4;
      if (u.blueMat) u.blueMat.emissiveIntensity = flash ? 0.4 : 9.5;

      if (i < TITLE_DEMO_OFFSETS.length) {
        u.mesh.visible = true;
        const cfg = TITLE_DEMO_OFFSETS[i];
        this._targetPos
          .copy(truckPos)
          .addScaledVector(this._tmpFwd, cfg.back)
          .addScaledVector(this._playerRight, cfg.side + Math.sin(this.elapsed * 1.1 + i * 2.1) * 0.85)
          .normalize()
          .multiplyScalar(PLANET_RADIUS);
        const alpha = 1 - Math.exp(-6.0 * dt);
        if (u.pos.distanceToSquared(this._targetPos) > 45 * 45) {
          u.pos.copy(this._targetPos);
        } else {
          u.pos.lerp(this._targetPos, alpha).normalize().multiplyScalar(PLANET_RADIUS);
        }
        this._up.copy(u.pos).normalize();
        parallelTransportForwardInto(this._tmpFwd, this._up, u.forward);
        u.vel.set(0, 0, 0);
        u.mesh.position.copy(u.pos);
        writeSurfaceQuaternion(u.pos, u.forward, u.mesh.quaternion);
      } else {
        u.mesh.visible = false;
      }
    }
  }

  update(
    dt: number,
    truckPos: THREE.Vector3,
    truckForward: THREE.Vector3,
    truckVel: THREE.Vector3,
    wantedStars: number,
    isBusted: boolean,
    particles: ParticleSystem,
    truckAltitude = 0,
    chromeInvincible = false,
    buildings: readonly BuildingCollider[] = [],
    apologiesOwed = 0,
  ): PoliceUpdateResult {
    this.elapsed += dt;

    for (const u of this.units) {
      if (u.destroyed) {
        if (u.redMat) u.redMat.emissiveIntensity = 0;
        if (u.blueMat) u.blueMat.emissiveIntensity = 0;
        continue;
      }
      const flash = Math.sin(this.elapsed * 16 + u.strobePhase) > 0;
      if (u.redMat) u.redMat.emissiveIntensity = flash ? 9.5 : 0.4;
      if (u.blueMat) u.blueMat.emissiveIntensity = flash ? 0.4 : 9.5;
    }

    const heat = computePoliceHeat(apologiesOwed, wantedStars);
    const result = this._updateResult;
    result.nearbyWithin11m = 0;
    result.damageToPlayer = 0;
    result.shoveToPlayer.set(0, 0, 0);
    result.pitYawKickRad = 0;
    result.heatTier = heat.tier;
    result.heatTierLabel = heat.tierLabel;
    result.cruisersSmashed.length = 0;
    result.cruisersDestroyed.length = 0;
    result.nearMissCount = 0;
    result.spikeStripHit = false;
    result.spikeStripsCrushed = 0;
    result.lastDamagingUnitType = null;

    if (isBusted || !this.template) return result;

    // Deploy flashing Spike Strip roadblocks on a score-scaled cadence once wantedStars >= 3
    if (wantedStars >= 3) {
      this.spikeDeployTimer -= dt;
      if (this.spikeDeployTimer <= 0 && this.spikeStrips.length < heat.spikeCap) {
        this.spikeDeployTimer = heat.spikeCooldownSec;
        this.deploySpikeStrip(truckPos, truckForward);
      }
    }
    for (let i = this.spikeStrips.length - 1; i >= 0; i--) {
      const s = this.spikeStrips[i];
      s.age += dt;
      if (s.age > 24) {
        this.scene.remove(s.mesh);
        this.spikeStrips.splice(i, 1);
        continue;
      }
      if (truckAltitude < 0.8 && s.pos.distanceToSquared(truckPos) < 4.4 * 4.4) {
        this.scene.remove(s.mesh);
        this.spikeStrips.splice(i, 1);
        if (chromeInvincible) {
          result.spikeStripsCrushed += 1;
          const upS = s.pos.clone().normalize();
          particles.emitSparks(s.pos.clone().addScaledVector(upS, 0.4), truckForward, upS, 14);
        } else {
          result.spikeStripHit = true;
          result.damageToPlayer += 18;
        }
        continue;
      }
      // Cruisers running over an armed spike strip wreck themselves!
      if (s.age > 0.65) {
        let stripConsumed = false;
        for (const u of this.units) {
          if (u.destroyed) continue;
          if (s.pos.distanceToSquared(u.pos) < 3.6 * 3.6) {
            const upS = s.pos.clone().normalize();
            const side = new THREE.Vector3().crossVectors(u.forward, upS).normalize();
            u.vel.addScaledVector(side, (Math.random() < 0.5 ? -1 : 1) * 9.0);
            u.vel.addScaledVector(u.forward, 6.0);
            this.destroyUnit(u, 'spike', upS, particles, result);
            this.scene.remove(s.mesh);
            this.spikeStrips.splice(i, 1);
            stripConsumed = true;
            break;
          }
        }
        if (stripConsumed) continue;
      }
    }

    // Cap total live + wrecked police meshes strictly at desiredPoolSize (<= 12) so wrecks never spike draw calls.
    // Wrecked units recycle in place after WRECK_LIFETIME_SEC (upgrading unitType seamlessly when heat tier climbs).
    const desiredCount = heat.desiredPoolSize;
    if (this.units.length < desiredCount) {
      const slotIdx = this.units.length;
      const unitType = pickPoliceUnitType(slotIdx, wantedStars, heat.tier);
      this.spawnUnit(truckPos, truckForward, unitType, slotIdx);
    }

    const playerSpeed = truckVel.length();
    this._playerUp.copy(truckPos).normalize();
    this._playerRight.crossVectors(truckForward, this._playerUp).normalize();

    for (let i = this.units.length - 1; i >= 0; i--) {
      let u = this.units[i];
      let uType = getUnitType(u);
      let specs = getUnitSpecs(uType, wantedStars, heat);

      if (u.destroyed) {
        u.wreckTimer += dt;
        if (u.wreckTimer >= WRECK_LIFETIME_SEC) {
          if (this.units.length <= desiredCount) {
            const targetType = pickPoliceUnitType(i, wantedStars, heat.tier);
            if (uType !== targetType && this.template) {
              this.disposeUnit(u);
              u = this.spawnUnit(truckPos, truckForward, targetType, i, false);
              this.units[i] = u;
              uType = targetType;
              specs = getUnitSpecs(uType, wantedStars, heat);
            } else {
              // Recycle the existing mesh & cloned materials back onto the horizon!
              u.destroyed = false;
              u.hp = specs.hp;
              u.wreckTimer = 0;
              u.wreckSpinVel = 0;
              u.wreckRoll = 0;
              u.wreckPitch = 0;
              u.wreckSmokeTimer = 0;
              u.stunTimer = 0;
              u.rubbleSlowTimer = 0;
              u.ramCooldown = 0;
              u.trailerHitCooldown = 0;
              u.nearMissCooldown = 1.5;
              u.lastAttackerTimer = 0;
              this.repositionNearHorizon(u, truckPos, truckForward, i);
            }
          } else {
            this.disposeUnit(u);
            this.units.splice(i, 1);
          }
          continue;
        }
        u.vel.multiplyScalar(Math.exp(-2.8 * dt));
        u.pos.addScaledVector(u.vel, dt).normalize().multiplyScalar(PLANET_RADIUS);
        this._up.copy(u.pos).normalize();
        u.forward.applyAxisAngle(this._up, u.wreckSpinVel * dt);
        parallelTransportForwardInto(u.forward, this._up, u.forward);
        u.vel.addScaledVector(this._up, -u.vel.dot(this._up));
        u.wreckSpinVel *= Math.exp(-1.5 * dt);

        this._tiltEuler.set(u.wreckPitch, 0, u.wreckRoll);
        this._tiltQuat.setFromEuler(this._tiltEuler);
        u.mesh.position.copy(u.pos).addScaledVector(this._up, 0.35);
        writeSurfaceQuaternion(u.pos, u.forward, u.mesh.quaternion).multiply(this._tiltQuat);
        const visibleWreck = u.pos.distanceToSquared(truckPos) < POLICE_CULL_DIST_SQ;
        u.mesh.visible = visibleWreck;

        if (visibleWreck) {
          u.wreckSmokeTimer += dt;
          if (u.wreckSmokeTimer >= 0.22) {
            u.wreckSmokeTimer = 0;
            const smokePos = this._targetPos.copy(u.pos).addScaledVector(this._up, 1.3);
            particles.emitExhaustSmoke(smokePos, this._up, true);
            if (u.wreckTimer < 2.0) {
              particles.emitFlame(smokePos, this._away.copy(u.forward).negate(), this._up);
            }
          }
        }
        continue;
      }

      if (u.stunTimer > 0) u.stunTimer = Math.max(0, u.stunTimer - dt * heat.stunRecoveryRate);
      if (u.rubbleSlowTimer > 0) u.rubbleSlowTimer = Math.max(0, u.rubbleSlowTimer - dt * heat.stunRecoveryRate);
      if (u.ramCooldown > 0) u.ramCooldown = Math.max(0, u.ramCooldown - dt);
      if (u.trailerHitCooldown > 0) u.trailerHitCooldown = Math.max(0, u.trailerHitCooldown - dt);
      if (u.nearMissCooldown > 0) u.nearMissCooldown = Math.max(0, u.nearMissCooldown - dt);
      if (u.lastAttackerTimer > 0) u.lastAttackerTimer = Math.max(0, u.lastAttackerTimer - dt);

      const gcDist = greatCircleDistance(u.pos, truckPos);
      if (gcDist > 135) {
        const targetType = pickPoliceUnitType(i, wantedStars, heat.tier);
        if (uType !== targetType && this.template) {
          this.disposeUnit(u);
          u = this.spawnUnit(truckPos, truckForward, targetType, i, false);
          this.units[i] = u;
          uType = targetType;
          specs = getUnitSpecs(uType, wantedStars, heat);
        } else {
          this.repositionNearHorizon(u, truckPos, truckForward, i);
        }
      }

      this._up.copy(u.pos).normalize();

      if (uType === 'interceptor') {
        // State Patrol Interceptors hunt the player's rear quarter-panels for PIT yaw kicks.
        const pitSide = u.flankSide === 0 ? (i % 2 === 0 ? -1 : 1) : u.flankSide;
        const lookahead = heat.usePredictiveIntercept
          ? THREE.MathUtils.clamp(gcDist / Math.max(22, specs.maxSpd), 0.12, 0.75)
          : 0.0;
        this._targetPos
          .copy(truckPos)
          .addScaledVector(truckVel, lookahead)
          .addScaledVector(truckForward, -3.5)
          .addScaledVector(this._playerRight, pitSide * 3.4 * heat.flankWidthScale)
          .normalize()
          .multiplyScalar(PLANET_RADIUS);
      } else if (heat.usePredictiveIntercept) {
        const lookahead = THREE.MathUtils.clamp(gcDist / Math.max(20, specs.maxSpd), 0.15, 1.15);
        this._targetPos
          .copy(truckPos)
          .addScaledVector(truckVel, lookahead)
          .addScaledVector(this._playerRight, u.flankSide * 4.5 * heat.flankWidthScale)
          .normalize()
          .multiplyScalar(PLANET_RADIUS);
      } else {
        const leadDist = u.flankSide === 0 ? 4.0 : 8.5;
        this._targetPos
          .copy(truckPos)
          .addScaledVector(truckForward, leadDist)
          .addScaledVector(this._playerRight, u.flankSide * 4.5 * heat.flankWidthScale)
          .normalize()
          .multiplyScalar(PLANET_RADIUS);
      }

      const steer = u.stunTimer > 0 ? Math.sin(this.elapsed * 20) * 0.6 : tangentSteer(u.pos, u.forward, this._targetPos);
      const maxSpd = specs.maxSpd;
      const turnRate = specs.turnRate;

      if (u.stunTimer > 0.35) {
        // Keep knocked-back cruisers sliding & fishtailing away instead of immediately steering back into pursuit
        u.forward.applyAxisAngle(this._up, Math.sin(this.elapsed * 18 + i) * 2.8 * dt);
        parallelTransportForwardInto(u.forward, this._up, u.forward);
        u.vel.multiplyScalar(Math.exp(-1.75 * dt));
      } else {
        const rubbleFishtail = u.rubbleSlowTimer > 0 ? Math.sin(this.elapsed * 14 + i) * 0.45 : 0;
        u.forward.applyAxisAngle(this._up, (-steer * turnRate + rubbleFishtail) * dt);
        parallelTransportForwardInto(u.forward, this._up, u.forward);
        const baseSpd = u.stunTimer > 0 ? 6.0 : gcDist > 38 ? maxSpd * 1.12 : maxSpd;
        const targetSpd = u.rubbleSlowTimer > 0 ? Math.min(baseSpd, maxSpd * 0.36) : baseSpd;
        this._desiredVel.copy(u.forward).multiplyScalar(targetSpd);
        u.vel.lerp(this._desiredVel, 1 - Math.exp(-(u.stunTimer > 0 ? 1.5 : u.rubbleSlowTimer > 0 ? 2.4 : 3.6) * dt));
      }

      // Cop-vs-cop steering separation + hard positional separation so packs never stack
      for (let j = 0; j < this.units.length; j++) {
        if (i === j) continue;
        const other = this.units[j];
        if (other.destroyed) continue;
        this._diff.copy(u.pos).sub(other.pos);
        const dSq = this._diff.lengthSq();
        if (dSq < 19.0 && dSq > 0.001) {
          const d = Math.sqrt(dSq);
          this._push.copy(this._diff).multiplyScalar(1 / d);
          u.vel.addScaledVector(this._push, (4.4 - d) * 12 * dt);
          if (d < 3.6) {
            const sep = (3.6 - d) * 0.5;
            u.pos.addScaledVector(this._push, sep).normalize().multiplyScalar(PLANET_RADIUS);
            other.pos.addScaledVector(this._push, -sep).normalize().multiplyScalar(PLANET_RADIUS);
          }
        }
      }

      u.pos.addScaledVector(u.vel, dt).normalize().multiplyScalar(PLANET_RADIUS);
      this._up.copy(u.pos).normalize();
      parallelTransportForwardInto(u.forward, this._up, u.forward);
      u.vel.addScaledVector(this._up, -u.vel.dot(this._up));

      // Police vs Building OBB collisions (skip culled far-off units to avoid wasted OBB checks)
      const distSqBeforeWall = u.pos.distanceToSquared(truckPos);
      const unitRadius = specs.unitRadius;
      let destroyedByWall = false;
      if (distSqBeforeWall < POLICE_CULL_DIST_SQ) {
        for (const b of buildings) {
          const hit = resolveCircleBuildingOBB(u.pos, unitRadius, 0, b);
          if (!hit) continue;
          u.pos.addScaledVector(hit.tangentPush, hit.pen + 0.08).normalize().multiplyScalar(PLANET_RADIUS);
          const resp = computeWallSlideResponse(u.vel, hit.tangentPush);
          u.vel.copy(resp.velocity);
          u.vel.addScaledVector(this._up, -u.vel.dot(this._up));

          // Gently steer nose away from wall normal so cruisers wrap corners naturally
          this._uRight.crossVectors(u.forward, this._up).normalize();
          const side = Math.sign(this._uRight.dot(hit.tangentPush));
          if (side !== 0) {
            u.forward.applyAxisAngle(this._up, -side * 0.14);
            parallelTransportForwardInto(u.forward, this._up, u.forward);
          }

          if (resp.impactSpeed > 14.0) {
            const wallScale = uType === 'enforcer' ? 0.55 : uType === 'swat' ? 0.75 : 1.0;
            const dmg =
              (resp.impactSpeed - 10.0) *
              (u.lastAttackerTimer > 0 ? 5.5 : 3.2) *
              wallScale;
            u.hp -= dmg;
            particles.emitSparks(hit.hitPos, this._away.copy(u.forward).negate(), this._up, 8);
            if (u.hp <= 0) {
              this.destroyUnit(u, 'building', this._up, particles, result);
              destroyedByWall = true;
              break;
            }
          }
        }
      }

      const distSqToTruck = u.pos.distanceToSquared(truckPos);
      u.mesh.visible = distSqToTruck < POLICE_CULL_DIST_SQ;

      u.mesh.position.copy(u.pos);
      writeSurfaceQuaternion(u.pos, u.forward, u.mesh.quaternion);

      if (destroyedByWall) continue;

      if (distSqToTruck < 11.5 * 11.5) {
        result.nearbyWithin11m += specs.boxedWeight;
      }

      const hitRadius = specs.hitRadius;
      if (truckAltitude < 2.2 && distSqToTruck < hitRadius * hitRadius) {
        // Continuous positional separation even during ramCooldown so hulls never clip inside the semi
        this._away.copy(u.pos).sub(truckPos);
        this._away.addScaledVector(this._up, -this._away.dot(this._up));
        if (this._away.lengthSq() < 1e-4) {
          this._away.copy(truckForward).negate();
        } else {
          this._away.normalize();
        }
        const distNow = Math.sqrt(Math.max(0.0001, distSqToTruck));
        const sepNeeded = hitRadius + 0.08 - distNow;
        if (sepNeeded > 0) {
          u.pos.addScaledVector(this._away, sepNeeded).normalize().multiplyScalar(PLANET_RADIUS);
          u.mesh.position.copy(u.pos);
        }
        const inward = u.vel.dot(this._away);
        if (inward < 0) {
          u.vel.addScaledVector(this._away, -inward);
        }

        if (u.ramCooldown <= 0) {
          u.ramCooldown = 0.85;
          if (uType === 'interceptor' && u.stunTimer <= 0 && u.rubbleSlowTimer <= 0) {
            result.pitYawKickRad += (u.flankSide >= 0 ? -1 : 1) * 0.22;
          }
          if (playerSpeed > 15.0 || chromeInvincible) {
            u.lastAttackerTimer = 3.5;
            u.vel.addScaledVector(this._away, (chromeInvincible ? 38.0 : 26.0) * specs.shockwaveKnockbackScale);
            u.stunTimer = (chromeInvincible ? 1.5 : 1.1) * specs.shockwaveStunScale;
            const ramDmg = chromeInvincible ? 180 : Math.min(115, 45 + playerSpeed * 2.2);
            u.hp -= ramDmg;
            if (!chromeInvincible) {
              result.damageToPlayer += specs.ramDmgFast * heat.ramDamageScale;
              result.lastDamagingUnitType = uType;
            }
            if (u.hp <= 0) {
              this.destroyUnit(u, 'ram', this._up, particles, result);
            } else {
              particles.emitSparks(u.pos.clone().addScaledVector(this._up, 1.0), this._away, this._up, 12);
              const smashLabel =
                uType === 'enforcer'
                  ? 'ENFORCER RAMMED!'
                  : uType === 'interceptor'
                    ? 'INTERCEPTOR RAMMED!'
                    : uType === 'swat'
                      ? 'SWAT VAN RAMMED!'
                      : 'POLICE CRUISER SMASHED!';
              const smashDollars =
                uType === 'enforcer'
                  ? 25000
                  : uType === 'interceptor'
                    ? 14000
                    : uType === 'swat'
                      ? 15000
                      : 10000;
              result.cruisersSmashed.push({
                pos: u.pos.clone(),
                up: this._up.clone(),
                label: smashLabel,
                dollars: smashDollars,
              });
            }
          } else {
            if (!chromeInvincible) {
              result.damageToPlayer += specs.ramDmgSlow * heat.ramDamageScale;
              result.lastDamagingUnitType = uType;
            }
            result.shoveToPlayer.addScaledVector(this._away, uType === 'enforcer' ? -9.5 : -6.5);
            u.vel.addScaledVector(this._away, 10.0 * specs.shockwaveKnockbackScale);
            particles.emitSparks(u.pos.clone().addScaledVector(this._up, 0.9), this._away, this._up, 6);
          }
        }
      } else if (
        truckAltitude < 2.0 &&
        u.stunTimer <= 0 &&
        u.nearMissCooldown <= 0 &&
        u.ramCooldown <= 0 &&
        playerSpeed > 18.0 &&
        distSqToTruck >= 4.0 * 4.0 &&
        distSqToTruck <= 7.2 * 7.2
      ) {
        u.nearMissCooldown = 3.0;
        result.nearMissCount++;
      }
    }

    return result;
  }

  private destroyUnit(
    u: PoliceUnit,
    cause: CruiserWreckCause,
    up: THREE.Vector3,
    particles: ParticleSystem,
    result: PoliceUpdateResult,
  ): void {
    u.destroyed = true;
    u.hp = 0;
    u.wreckTimer = 0;
    u.wreckSpinVel = (Math.random() < 0.5 ? -1 : 1) * (4.2 + Math.random() * 2.5);
    u.wreckRoll = (Math.random() < 0.5 ? -1 : 1) * (1.25 + Math.random() * 1.1);
    u.wreckPitch = (Math.random() - 0.5) * 0.35;
    u.wreckSmokeTimer = 0;
    if (u.redMat) u.redMat.emissiveIntensity = 0;
    if (u.blueMat) u.blueMat.emissiveIntensity = 0;

    particles.emitExplosion(u.pos.clone().addScaledVector(up, 1.0), up);
    particles.emitSparks(u.pos.clone().addScaledVector(up, 0.9), u.forward.clone().negate(), up, 14);

    const uType = getUnitType(u);
    let label = '';
    let dollars = 15000;
    if (uType === 'enforcer') {
      if (cause === 'spike') {
        label = 'ENFORCER SPIKED!';
        dollars = 52000;
      } else if (cause === 'building') {
        label = 'ENFORCER WALL-WRECKED!';
        dollars = 58000;
      } else if (cause === 'flood') {
        label = 'ENFORCER WASHED AWAY!';
        dollars = 62000;
      } else if (cause === 'gantry') {
        label = 'ENFORCER GANTRY CRUSH!';
        dollars = 72000;
      } else if (cause === 'billboard') {
        label = 'ENFORCER BILLBOARDED!';
        dollars = 55000;
      } else if (cause === 'beacon') {
        label = 'ENFORCER BEACON BLINDED!';
        dollars = 60000;
      } else if (cause === 'container') {
        label = 'ENFORCER CONTAINER CRUSH!';
        dollars = 62000;
      } else if (cause === 'log') {
        label = "ENFORCER LOGGED 'EM!";
        dollars = 58000;
      } else if (cause === 'trailer') {
        label = 'ENFORCER TRAILER WHIPPED!';
        dollars = 70000;
      } else if (cause === 'airslam') {
        label = 'ENFORCER TOP ROPE!';
        dollars = 75000;
      } else {
        label = 'ENFORCER TOTALED!';
        dollars = 50000;
      }
    } else if (uType === 'interceptor') {
      if (cause === 'spike') {
        label = 'INTERCEPTOR SPIKED!';
        dollars = 22000;
      } else if (cause === 'building') {
        label = 'INTERCEPTOR WALL-WRECKED!';
        dollars = 25000;
      } else if (cause === 'flood') {
        label = 'INTERCEPTOR WASHED AWAY!';
        dollars = 26000;
      } else if (cause === 'gantry') {
        label = 'INTERCEPTOR GANTRY CRUSH!';
        dollars = 30000;
      } else if (cause === 'billboard') {
        label = 'INTERCEPTOR BILLBOARDED!';
        dollars = 24000;
      } else if (cause === 'beacon') {
        label = 'INTERCEPTOR BEACON BLINDED!';
        dollars = 26000;
      } else if (cause === 'container') {
        label = 'INTERCEPTOR CONTAINER CRUSH!';
        dollars = 26000;
      } else if (cause === 'log') {
        label = "INTERCEPTOR LOGGED 'EM!";
        dollars = 24000;
      } else if (cause === 'trailer') {
        label = 'INTERCEPTOR TRAILER WHIPPED!';
        dollars = 32000;
      } else if (cause === 'airslam') {
        label = 'INTERCEPTOR TOP ROPE!';
        dollars = 34000;
      } else {
        label = 'INTERCEPTOR TOTALED!';
        dollars = 22000;
      }
    } else if (cause === 'spike') {
      label = u.isSwat ? 'SWAT VAN SPIKED!' : 'COP SPIKED THEMSELVES!';
      dollars = u.isSwat ? 20000 : 15000;
    } else if (cause === 'building') {
      label = u.isSwat ? 'SWAT VAN WALL-WRECKED!' : 'CRUISER SLAMMED INTO WALL!';
      dollars = u.isSwat ? 24000 : 18000;
    } else if (cause === 'flood') {
      label = u.isSwat ? 'SWAT VAN WASHED AWAY!' : 'CRUISER WASHED AWAY!';
      dollars = u.isSwat ? 28000 : 20000;
    } else if (cause === 'gantry') {
      label = u.isSwat ? 'SWAT VAN GANTRY CRUSH!' : 'GANTRY CRUSH!';
      dollars = u.isSwat ? 30000 : 24000;
    } else if (cause === 'billboard') {
      label = u.isSwat ? 'SWAT VAN BILLBOARDED!' : 'BILLBOARDED!';
      dollars = u.isSwat ? 25000 : 18000;
    } else if (cause === 'beacon') {
      label = u.isSwat ? 'SWAT VAN BEACON BLINDED!' : 'BEACON BLINDED!';
      dollars = u.isSwat ? 28000 : 22000;
    } else if (cause === 'container') {
      label = u.isSwat ? 'SWAT VAN CONTAINER CRUSH!' : 'CONTAINER CRUSH!';
      dollars = u.isSwat ? 26000 : 20000;
    } else if (cause === 'log') {
      label = u.isSwat ? "SWAT VAN LOGGED 'EM!" : "LOGGED 'EM!";
      dollars = u.isSwat ? 24000 : 18000;
    } else if (cause === 'trailer') {
      label = u.isSwat ? 'SWAT VAN TRAILER WHIPPED!' : 'TRAILER WHIP!!';
      dollars = u.isSwat ? 36000 : 28000;
    } else if (cause === 'airslam') {
      label = u.isSwat ? 'SWAT VAN TOP ROPE!' : 'FROM THE TOP ROPE!!';
      dollars = u.isSwat ? 40000 : 32000;
    } else {
      label = u.isSwat ? 'SWAT VAN TOTALED!' : 'CRUISER TOTALED!';
      dollars = u.isSwat ? 28000 : 20000;
    }

    result.cruisersDestroyed.push({
      pos: u.pos.clone(),
      up: up.clone(),
      label,
      dollars,
      cause,
      unitType: uType,
      isSwat: u.isSwat,
    });
  }

  private spawnUnit(
    truckPos: THREE.Vector3,
    truckForward: THREE.Vector3,
    unitType: PoliceUnitType,
    slotIdx = this.units.length,
    pushToUnits = true,
  ): PoliceUnit {
    const baseTemplate = this.template ?? new THREE.Group();
    let chosenTemplate = baseTemplate;
    let usingFallback = false;
    if (unitType === 'enforcer') {
      if (this.enforcerTemplate) chosenTemplate = this.enforcerTemplate;
      else if (this.swatTemplate) {
        chosenTemplate = this.swatTemplate;
        usingFallback = true;
      } else {
        usingFallback = true;
      }
    } else if (unitType === 'interceptor') {
      if (this.interceptorTemplate) chosenTemplate = this.interceptorTemplate;
      else usingFallback = true;
    } else if (unitType === 'swat') {
      if (this.swatTemplate) chosenTemplate = this.swatTemplate;
      else usingFallback = true;
    }

    const mesh = chosenTemplate.clone(true);
    let redMat: THREE.MeshStandardMaterial | null = null;
    let blueMat: THREE.MeshStandardMaterial | null = null;
    const clonedMats: THREE.Material[] = [];

    if (usingFallback && unitType === 'swat') {
      mesh.scale.set(1.22, 1.32, 1.25);
    } else if (usingFallback && unitType === 'enforcer') {
      mesh.scale.set(1.36, 1.44, 1.4);
    }

    mesh.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        // Only cast shadows from major hull meshes (skips ~28 tiny strobes/mirrors/lug nuts!)
        m.castShadow = SHADOW_BODY_NAMES.has(m.name);
        m.receiveShadow = m.castShadow;
        // Clone emissive lightbar materials per unit so strobes phase independently!
        const mat = m.material as THREE.MeshStandardMaterial;
        if (mat?.name === 'LightbarRed' || mat?.name === 'LightRed') {
          redMat = mat.clone();
          clonedMats.push(redMat);
          m.material = redMat;
        } else if (mat?.name === 'LightbarBlue' || mat?.name === 'LightBlue') {
          blueMat = mat.clone();
          clonedMats.push(blueMat);
          m.material = blueMat;
        } else if (usingFallback && unitType === 'swat' && mat?.name === 'PoliceWhite') {
          const dark = mat.clone();
          dark.color.setHex(0x161b24);
          this.applyMaterialQuality(dark);
          clonedMats.push(dark);
          m.material = dark;
        }
      }
    });

    const isSwat = unitType === 'swat';
    const baseHp = unitType === 'enforcer' ? 280 : unitType === 'swat' ? 165 : unitType === 'interceptor' ? 80 : 100;
    const unit: PoliceUnit = {
      mesh,
      pos: new THREE.Vector3(),
      forward: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      flankSide: slotIdx % 3 === 0 ? 0 : slotIdx % 3 === 1 ? -1 : 1,
      stunTimer: 0,
      rubbleSlowTimer: 0,
      ramCooldown: 0,
      trailerHitCooldown: 0,
      nearMissCooldown: 1.5,
      unitType,
      isSwat,
      hp: baseHp,
      destroyed: false,
      wreckTimer: 0,
      wreckSpinVel: 0,
      wreckRoll: 0,
      wreckPitch: 0,
      wreckSmokeTimer: 0,
      lastAttackerTimer: 0,
      redMat,
      blueMat,
      clonedMats,
      strobePhase: slotIdx * 1.4,
    };
    this.repositionNearHorizon(unit, truckPos, truckForward, slotIdx);
    this.scene.add(mesh);
    if (pushToUnits) {
      this.units.push(unit);
    }
    return unit;
  }

  private repositionNearHorizon(
    unit: PoliceUnit,
    truckPos: THREE.Vector3,
    truckForward: THREE.Vector3,
    idx: number,
  ): void {
    unit.rubbleSlowTimer = 0;
    const up = truckPos.clone().normalize();
    const fwd = parallelTransportForward(truckForward, up);
    const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
    const uType = getUnitType(unit);
    if (uType === 'enforcer') {
      // Heavy Enforcers deploy ahead in paired 2-truck roadblocks spanning the highway.
      const pairSide = idx % 4 === 2 ? -1 : 1;
      const aheadDist = 66 + (idx % 2) * 4;
      unit.pos
        .copy(truckPos)
        .addScaledVector(fwd, aheadDist)
        .addScaledVector(right, pairSide * 4.8)
        .normalize()
        .multiplyScalar(PLANET_RADIUS);
      const uUp = unit.pos.clone().normalize();
      unit.forward.copy(parallelTransportForward(fwd.clone().negate(), uUp));
      unit.vel.copy(unit.forward).multiplyScalar(14);
      const basis = surfaceBasis(unit.pos, unit.forward);
      unit.mesh.position.copy(unit.pos);
      unit.mesh.quaternion.copy(basis.quaternion);
      return;
    }
    // Spawn either trailing behind the curve or forming a roadblock ahead!
    const ahead = idx % 4 === 2;
    const backDist = ahead ? 58 + (idx % 3) * 10 : -(34 + (idx % 5) * 9);
    const sideOffset = ((idx % 5) - 2) * 5.2;
    unit.pos
      .copy(truckPos)
      .addScaledVector(fwd, backDist)
      .addScaledVector(right, sideOffset)
      .normalize()
      .multiplyScalar(PLANET_RADIUS);
    const uUp = unit.pos.clone().normalize();
    unit.forward.copy(parallelTransportForward(ahead ? fwd.clone().negate() : fwd, uUp));
    unit.vel.copy(unit.forward).multiplyScalar(18);
    const basis = surfaceBasis(unit.pos, unit.forward);
    unit.mesh.position.copy(unit.pos);
    unit.mesh.quaternion.copy(basis.quaternion);
  }

  private deploySpikeStrip(truckPos: THREE.Vector3, truckForward: THREE.Vector3): void {
    const up = truckPos.clone().normalize();
    const fwd = parallelTransportForward(truckForward, up);
    const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
    const laneOffset = (Math.random() - 0.5) * 6.0;
    const pos = truckPos
      .clone()
      .addScaledVector(fwd, 46.0)
      .addScaledVector(right, laneOffset)
      .normalize()
      .multiplyScalar(PLANET_RADIUS);

    const g = new THREE.Group();
    const bar = new THREE.Mesh(this.spikeBarGeo, this.spikeBarMat);
    bar.position.y = 0.12;
    g.add(bar);
    for (let sx = -3.1; sx <= 3.1; sx += 0.62) {
      const sp = new THREE.Mesh(this.spikeGeo, this.spikeMat);
      sp.position.set(sx, 0.36, 0);
      g.add(sp);
    }
    const basis = surfaceBasis(pos, parallelTransportForward(fwd, pos.clone().normalize()));
    g.position.copy(pos);
    g.quaternion.copy(basis.quaternion);
    this.scene.add(g);
    this.spikeStrips.push({ mesh: g, pos, age: 0 });
  }
}
