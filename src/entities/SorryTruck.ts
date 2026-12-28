import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { versionedAssetUrl } from '../core/BuildVersion';
import type { GraphicsQuality } from '../core/GraphicsQuality';
import type RAPIER from '@dimforge/rapier3d-compat';
import {
  PLANET_RADIUS,
  parallelTransportForward,
  surfaceBasis,
  surfacePoint,
} from '../world/PlanetMath';
import type { StaticBuildingCollider } from '../world/DistrictSpawner';
import { computeWallSlideResponse, resolveTruckCapsuleBuilding } from '../world/CollisionMath';
import type { ParticleSystem } from '../render/ParticleSystem';
import { buildPitViperTruckModel } from './PitViperTruckModel';

export type TruckVariant = 'skull' | 'pit-viper';

export const TRUCK_VARIANT_STORAGE_KEY = 'sorry_truck_rig';

export function isValidTruckVariant(value: unknown): value is TruckVariant {
  return value === 'skull' || value === 'pit-viper';
}

export function loadSavedTruckVariant(): TruckVariant {
  try {
    const raw = localStorage.getItem(TRUCK_VARIANT_STORAGE_KEY);
    return isValidTruckVariant(raw) ? raw : 'skull';
  } catch {
    return 'skull';
  }
}

export function saveTruckVariant(variant: TruckVariant): void {
  try {
    localStorage.setItem(TRUCK_VARIANT_STORAGE_KEY, variant);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export interface DriveInput {
  throttle: number; // -1..1
  steer: number; // -1..1 (positive = right)
  drift: boolean;
}

export interface TruckPowerupState {
  speedMultiplier?: number;
  turboEspresso?: boolean;
  chromeInvincible?: boolean;
}

export interface BuildingBounceInfo {
  collider: StaticBuildingCollider;
  buildingId?: number;
  hitPos: THREE.Vector3;
  tangentPush: THREE.Vector3;
  impactSpeed: number;
}

export class SorryTruck {
  readonly group = new THREE.Group();
  private jawPivot: THREE.Object3D | null = null;
  private sunglassesRoot: THREE.Object3D | null = null;
  private damageStage1: THREE.Object3D | null = null;
  private damageStage2: THREE.Object3D | null = null;
  private tireFL: THREE.Object3D | null = null;
  private tireFR: THREE.Object3D | null = null;
  private rimFL: THREE.Object3D | null = null;
  private rimFR: THREE.Object3D | null = null;
  private wheelPivotFL: THREE.Object3D | null = null;
  private wheelPivotFR: THREE.Object3D | null = null;
  private headlightsIntact: THREE.Object3D | null = null;
  private headlightsBroken: THREE.Object3D | null = null;
  private wheelNodes: THREE.Object3D[] = [];
  private glowMats: Array<{
    mat: THREE.MeshStandardMaterial;
    origColor: THREE.Color;
    origEmissive: THREE.Color;
  }> = [];
  private stackTipL: THREE.Object3D | null = null;
  private stackTipR: THREE.Object3D | null = null;
  private readonly variantModels = new Map<TruckVariant, THREE.Object3D>();
  private activeVariant: TruckVariant = 'skull';
  private graphicsQuality: GraphicsQuality = 'classic';
  private pitViperGlbRequested = false;

  // Star Fox / Doom Facecam wince & impact state
  private winceTimer = 0;
  private winceSeverity = 0;
  private currentHealth01 = 1;
  private simTime = 0;

  // Vertical stunt-ramp jump physics
  private altitude = 0;
  private altVel = 0;
  private airborneTime = 0;

  // Shockwave visual ring triggered on SPACE ("I'M SORRRY!")
  private readonly shockwaveRing: THREE.Mesh;
  private shockwaveAge = 99;

  // Spherical arcade physics state (rock-solid over poles, zero upside-down softlocks!)
  private pos = surfacePoint(0, 0, 0);
  private forward = new THREE.Vector3(0, 0, 1); // Starts heading East along Equatorial Highway!
  private velocity = new THREE.Vector3();
  private speed = 0;
  private bodyRoll = 0;
  private wheelSpin = 0;
  private steerVisualAngle = 0;
  private extraSpinYawRad = 0;
  private smokeTimer = 0;
  private sparkTimer = 0;
  private wallSparkTimer = 0;
  private backfireTimer = 0;
  private hornBounceTimer = 0;
  private bustedPoseActive = false;
  private chromeInvincibleActive = false;
  private headlightsIntactState = true;

  // Kinematic Rapier collider so dynamic props & police cars feel physical truck mass
  private body: RAPIER.RigidBody | null = null;

  constructor(scene: THREE.Scene) {
    this.group.name = 'SorryTruckPlayer';
    scene.add(this.group);

    // Expanding comic neon-green/red apology shockwave ring around cab
    const ringGeo = new THREE.RingGeometry(1.8, 2.5, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x39ff14,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
      toneMapped: false,
      depthWrite: false,
    });
    this.shockwaveRing = new THREE.Mesh(ringGeo, ringMat);
    this.shockwaveRing.position.y = 0.6;
    this.group.add(this.shockwaveRing);
  }

  private prepareModel(model: THREE.Object3D): void {
    model.scale.setScalar(0.95);
    model.traverse((obj) => {
      // Enable Layer 1 so the layer-scoped Facecam inset renders ONLY the hero truck + sky + lights!
      obj.layers.enable(1);
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
  }

  private bindActiveModelNodes(model: THREE.Object3D): void {
    this.jawPivot = null;
    this.sunglassesRoot = null;
    this.damageStage1 = null;
    this.damageStage2 = null;
    this.tireFL = null;
    this.tireFR = null;
    this.rimFL = null;
    this.rimFR = null;
    this.wheelPivotFL = null;
    this.wheelPivotFR = null;
    this.headlightsIntact = null;
    this.headlightsBroken = null;
    this.stackTipL = null;
    this.stackTipR = null;
    this.wheelNodes = [];
    this.glowMats = [];

    model.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const rawMat of materials) {
          const mat = rawMat as THREE.MeshStandardMaterial;
          if (mat && (mat.name === 'SunglassesLens' || mat.name === 'GlowingEyePupil')) {
            if (!this.glowMats.some((entry) => entry.mat === mat)) {
              this.glowMats.push({
                mat,
                origColor: mat.color.clone(),
                origEmissive: mat.emissive.clone(),
              });
            }
          }
        }
      }
      if (obj.name === 'JawPivot') this.jawPivot = obj;
      if (obj.name === 'SunglassesRoot') this.sunglassesRoot = obj;
      if (obj.name === 'DamageStage1') this.damageStage1 = obj;
      if (obj.name === 'DamageStage2') this.damageStage2 = obj;
      if (obj.name === 'TireFL') this.tireFL = obj;
      if (obj.name === 'TireFR') this.tireFR = obj;
      if (obj.name === 'RimFL') this.rimFL = obj;
      if (obj.name === 'RimFR') this.rimFR = obj;
      if (obj.name === 'WheelPivotFL') this.wheelPivotFL = obj;
      if (obj.name === 'WheelPivotFR') this.wheelPivotFR = obj;
      if (obj.name === 'HeadlightsIntact') this.headlightsIntact = obj;
      if (obj.name === 'HeadlightsBroken') this.headlightsBroken = obj;
      if (obj.name === 'StackTipL') this.stackTipL = obj;
      if (obj.name === 'StackTipR') this.stackTipR = obj;
      if (obj.name.startsWith('Wheel') && !obj.name.startsWith('WheelPivot')) {
        this.wheelNodes.push(obj);
      }
    });
  }

  private applyModelGraphicsQuality(model: THREE.Object3D): void {
    const isUltra = this.graphicsQuality === 'ultra';
    model.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const raw = (obj as THREE.Mesh).material;
      for (const m of Array.isArray(raw) ? raw : [raw]) {
        const mat = m as THREE.MeshStandardMaterial;
        if (!mat || !mat.isMeshStandardMaterial) continue;
        const nm = mat.name;
        if (nm === 'TireRubber' || nm === 'MouthCavity' || nm === 'DamageScorch') continue;
        if (isUltra) {
          mat.envMapIntensity =
            nm.includes('Chrome') || nm.includes('Brushed') || nm.includes('Aluminum') || nm === 'SteelRim' || nm === 'SteelRimFL' || nm === 'SteelRimFR'
              ? 2.25
              : nm === 'TruckBlue' || nm === 'SunglassesLens' || nm === 'AeroBlueStripe' || nm === 'AeroOrangeAccent'
                ? 2.0
                : 1.45;
          if (nm === 'TruckBlue') mat.roughness = 0.16;
          if (nm === 'Chrome' || nm === 'AeroChrome') mat.roughness = 0.08;
        } else {
          mat.envMapIntensity = 1.0;
          if (nm === 'TruckBlue') mat.roughness = 0.24;
          if (nm === 'Chrome' || nm === 'AeroChrome') mat.roughness = 0.10;
        }
      }
    });
  }

  setGraphicsQuality(quality: GraphicsQuality): void {
    this.graphicsQuality = quality;
    for (const model of this.variantModels.values()) {
      this.applyModelGraphicsQuality(model);
    }
  }

  private ensureVariantModel(variant: TruckVariant): THREE.Object3D | undefined {
    const existing = this.variantModels.get(variant);
    if (existing) return existing;
    if (variant === 'pit-viper') {
      const pitViperModel = buildPitViperTruckModel();
      this.prepareModel(pitViperModel);
      this.applyModelGraphicsQuality(pitViperModel);
      this.variantModels.set('pit-viper', pitViperModel);
      this.group.add(pitViperModel);
      if (!this.pitViperGlbRequested && typeof window !== 'undefined') {
        this.pitViperGlbRequested = true;
        const loader = new GLTFLoader();
        loader
          .loadAsync(versionedAssetUrl('/assets/models/pit_viper_truck.glb'))
          .then((gltf) => {
            const sculpted = gltf.scene;
            this.prepareModel(sculpted);
            this.applyModelGraphicsQuality(sculpted);
            const old = this.variantModels.get('pit-viper');
            if (old) this.group.remove(old);
            this.variantModels.set('pit-viper', sculpted);
            sculpted.visible = this.activeVariant === 'pit-viper';
            this.group.add(sculpted);
            if (this.activeVariant === 'pit-viper') {
              this.setVariant('pit-viper');
            }
          })
          .catch(() => {
            // Keep procedural fallback if GLB is unavailable
          });
      }
      return pitViperModel;
    }
    return undefined;
  }

  async load(
    world: RAPIER.World,
    rapier: typeof RAPIER,
    initialVariant: TruckVariant = loadSavedTruckVariant(),
  ): Promise<void> {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(versionedAssetUrl('/assets/models/sorry_truck.glb'));
    const skullModel = gltf.scene;
    this.prepareModel(skullModel);
    this.applyModelGraphicsQuality(skullModel);
    this.variantModels.set('skull', skullModel);
    this.group.add(skullModel);

    this.setVariant(initialVariant);

    // Create kinematic Rapier rigid body synced every step
    this.body = world.createRigidBody(rapier.RigidBodyDesc.kinematicPositionBased());
    world.createCollider(rapier.ColliderDesc.cuboid(1.45, 1.85, 3.1), this.body);

    this.reset();
  }

  getVariant(): TruckVariant {
    return this.activeVariant;
  }

  setVariant(variant: TruckVariant): void {
    this.activeVariant = variant;
    const activeModel = this.ensureVariantModel(variant);
    for (const [id, model] of this.variantModels) {
      model.visible = id === variant;
    }
    if (activeModel) {
      this.bindActiveModelNodes(activeModel);
    }
    const ringMat = this.shockwaveRing.material as THREE.MeshBasicMaterial;
    ringMat.color.setHex(variant === 'pit-viper' ? 0xff2bd6 : 0x39ff14);

    // Sync current visual state onto the newly active rig
    if (this.damageStage1) this.damageStage1.visible = this.currentHealth01 < 0.70 || this.bustedPoseActive;
    if (this.damageStage2) this.damageStage2.visible = this.currentHealth01 < 0.40 || this.bustedPoseActive;
    if (this.headlightsIntact) this.headlightsIntact.visible = this.headlightsIntactState;
    if (this.headlightsBroken) this.headlightsBroken.visible = !this.headlightsIntactState;
    this.setBareRims(this.currentHealth01 < 0.55 || this.bustedPoseActive);
    this.setSunglassesHealth(this.bustedPoseActive ? 0.10 : this.currentHealth01);
  }

  teleportTo(lat: number, lon: number, headingRad = 0): void {
    this.pos.copy(surfacePoint(lat, lon, 0));
    const up = this.pos.clone().normalize();
    const refDir = new THREE.Vector3(Math.sin(headingRad), 0, Math.cos(headingRad));
    this.forward.copy(parallelTransportForward(refDir, up));
    this.velocity.set(0, 0, 0);
    this.speed = 0;
    this.altitude = 0;
    this.altVel = 0;
    this.syncTransform();
  }

  teleportFacing(lat: number, lon: number, targetLat: number, targetLon: number): void {
    this.pos.copy(surfacePoint(lat, lon, 0));
    const up = this.pos.clone().normalize();
    const target = surfacePoint(targetLat, targetLon, 0);
    const toTarget = target.sub(this.pos);
    toTarget.addScaledVector(up, -toTarget.dot(up));
    if (toTarget.lengthSq() > 1e-6) {
      this.forward.copy(toTarget.normalize());
    } else {
      this.forward.copy(parallelTransportForward(new THREE.Vector3(0, 0, 1), up));
    }
    this.velocity.set(0, 0, 0);
    this.speed = 0;
    this.altitude = 0;
    this.altVel = 0;
    this.syncTransform();
  }

  reset(): void {
    this.bustedPoseActive = false;
    this.pos.copy(surfacePoint(0, 0, 0));
    const up = this.pos.clone().normalize();
    // Face +lon (East) along the 4-lane Equatorial Highway toward Gas Station Corner!
    this.forward.copy(parallelTransportForward(new THREE.Vector3(0, 0, 1), up));
    this.velocity.set(0, 0, 0);
    this.speed = 0;
    this.bodyRoll = 0;
    this.steerVisualAngle = 0;
    this.extraSpinYawRad = 0;
    this.shockwaveAge = 99;
    this.winceTimer = 0;
    this.winceSeverity = 0;
    this.backfireTimer = 0;
    this.hornBounceTimer = 0;
    this.chromeInvincibleActive = false;
    this.headlightsIntactState = true;
    this.currentHealth01 = 1;
    this.altitude = 0;
    this.altVel = 0;
    this.airborneTime = 0;
    if (this.damageStage1) this.damageStage1.visible = false;
    if (this.damageStage2) this.damageStage2.visible = false;
    if (this.headlightsIntact) this.headlightsIntact.visible = true;
    if (this.headlightsBroken) this.headlightsBroken.visible = false;
    if (this.wheelPivotFL) this.wheelPivotFL.rotation.y = 0;
    if (this.wheelPivotFR) this.wheelPivotFR.rotation.y = 0;
    if (this.sunglassesRoot) this.sunglassesRoot.rotation.set(0, 0, 0);
    this.setBareRims(false);
    this.setSunglassesHealth(1);
    this.syncTransform();
  }

  triggerApologyVisual(): void {
    this.shockwaveAge = 0;
    // Tiny comedic adrenaline burst forward!
    if (!this.bustedPoseActive && this.speed > 4) {
      this.velocity.addScaledVector(this.forward, 3.5);
    }
  }

  /** Burst bright orange/yellow backfire flames + sparks out of both vertical chrome stacks! */
  triggerBackfire(particles: ParticleSystem): void {
    if (this.bustedPoseActive) return;
    const up = this.pos.clone().normalize();
    const blastDir = up.clone().multiplyScalar(0.85).addScaledVector(this.forward, -0.35).normalize();
    const worldTip = new THREE.Vector3();
    for (const tip of [this.stackTipL, this.stackTipR]) {
      if (tip) {
        tip.getWorldPosition(worldTip);
        particles.emitFlame(worldTip, blastDir, up);
        particles.emitFlame(worldTip, blastDir, up);
        particles.emitSparks(worldTip, blastDir, up, 3);
      }
    }
  }

  /** Funny springy cab roll & pitch hop when honking the air horn (KeyH). */
  triggerHornBounce(): void {
    if (this.bustedPoseActive) return;
    this.hornBounceTimer = 0.45;
  }

  /** Trigger a dramatic skull wince (shades tilt, recoil jitter, eye flash) on collisions & damage. */
  triggerWince(severity = 0.7): void {
    this.winceSeverity = Math.max(this.winceSeverity, THREE.MathUtils.clamp(severity, 0.35, 1.0));
    this.winceTimer = Math.max(this.winceTimer, 0.42);
  }

  isWincing(): boolean {
    return this.winceTimer > 0.02;
  }

  getWince01(): number {
    return this.winceTimer > 0 ? Math.min(1, this.winceTimer / 0.42) * this.winceSeverity : 0;
  }

  /** Compute a tight front-3/4 close-up camera locked onto the skull cab's face for the Doom/Star Fox Facecam. */
  getFacecamTransform(outPos: THREE.Vector3, outLook: THREE.Vector3, outUp: THREE.Vector3): void {
    const up = this.pos.clone().normalize();
    const fwd = parallelTransportForward(this.forward, up);
    const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
    const wince = this.getWince01();
    const jitterX = wince > 0.01 ? (Math.random() - 0.5) * 0.24 * wince : 0;
    const jitterY = wince > 0.01 ? (Math.random() - 0.5) * 0.20 * wince : 0;

    outPos
      .copy(this.pos)
      .addScaledVector(fwd, 5.75)
      .addScaledVector(right, 1.48 + jitterX)
      .addScaledVector(up, 2.08 + jitterY);
    outLook
      .copy(this.pos)
      .addScaledVector(fwd, 1.65)
      .addScaledVector(up, 1.72);
    outUp.copy(up);
  }

  applyExternalShove(impulseDir: THREE.Vector3, strength: number): void {
    if (this.bustedPoseActive) return;
    const up = this.pos.clone().normalize();
    const tangent = impulseDir.clone().addScaledVector(up, -impulseDir.dot(up));
    if (tangent.lengthSq() > 1e-5) {
      this.velocity.addScaledVector(tangent.normalize(), strength);
    }
  }

  /** Soft trunk bounce when bumping a tree below felling speed. */
  applyTreePush(pushOut: THREE.Vector3, slowImpactSpeed: number): void {
    if (this.bustedPoseActive || pushOut.lengthSq() < 1e-6) return;
    const up = this.pos.clone().normalize();
    const tangent = pushOut.clone().addScaledVector(up, -pushOut.dot(up));
    if (tangent.lengthSq() < 1e-6) return;
    tangent.normalize();
    const nudge = Math.min(0.65, Math.max(0.28, slowImpactSpeed * 0.06));
    this.pos.addScaledVector(tangent, nudge).normalize().multiplyScalar(PLANET_RADIUS + this.altitude);
    const radial = this.velocity.dot(tangent);
    if (radial < 0) {
      this.velocity.addScaledVector(tangent, -1.45 * radial);
    } else {
      this.velocity.addScaledVector(tangent, Math.max(2.2, slowImpactSpeed * 0.55));
    }
    this.velocity.multiplyScalar(0.72);
    this.speed = this.velocity.length();
    this.triggerWince(Math.min(0.6, Math.max(0.35, slowImpactSpeed / 14)));
    this.syncTransform();
  }

  setBustedDitchPose(): void {
    this.bustedPoseActive = true;
    this.velocity.set(0, 0, 0);
    this.speed = 0;
    this.setBareRims(true);
    this.setSunglassesHealth(0.08);
    // Tilt crookedly into the roadside ditch!
    this.bodyRoll = 0.24;
    this.syncTransform(true);
  }

  setBareRims(bare: boolean): void {
    if (this.tireFL) this.tireFL.visible = !bare;
    if (this.tireFR) this.tireFR.visible = !bare;
    for (const rim of [this.rimFL, this.rimFR]) {
      if (rim && (rim as THREE.Mesh).isMesh) {
        const mat = (rim as THREE.Mesh).material as THREE.MeshStandardMaterial;
        if (mat) {
          mat.emissive = new THREE.Color(bare ? 0xff4500 : 0x000000);
          mat.emissiveIntensity = bare ? 2.4 : 0;
        }
      }
    }
  }

  setSunglassesHealth(health01: number): void {
    const h = THREE.MathUtils.clamp(health01, 0.06, 1.0);
    const wince = this.getWince01();
    for (const entry of this.glowMats) {
      const { mat, origColor, origEmissive } = entry;
      const base =
        mat.name === 'GlowingEyePupil'
          ? 9.5
          : this.activeVariant === 'pit-viper'
            ? 0.58
            : 1.3;
      if (this.chromeInvincibleActive && !this.bustedPoseActive) {
        // Golden molten invincible shimmer tuned to preserve skull & headlight contrast
        const pulse = 1.0 + 0.18 * Math.sin(this.simTime * 16);
        mat.color.setHex(0xfacc15);
        mat.emissive.setHex(0xd97706);
        mat.emissiveIntensity = base * pulse * (mat.name === 'GlowingEyePupil' ? 0.95 : 1.25);
      } else if (wince > 0.05 && mat.name === 'GlowingEyePupil') {
        // Brief white-amber shock flash when slammed!
        mat.color.setHex(0xffe066);
        mat.emissive.setHex(0xffae00);
        mat.emissiveIntensity = base * 1.6;
      } else if (mat.name === 'GlowingEyePupil') {
        mat.color.setHex(0x47ff26);
        mat.emissive.setHex(0x47ff26);
        mat.emissiveIntensity = base * h;
      } else {
        mat.color.copy(origColor);
        mat.emissive.copy(origEmissive);
        mat.emissiveIntensity = base * h;
      }
    }
  }

  /** Drive the articulated Blender JawPivot open (0 = closed grin, 1 = wide screaming mouth showing pink tongue!). */
  setJawOpen(open01: number): void {
    if (!this.jawPivot) return;
    const clamped = THREE.MathUtils.clamp(open01, 0, 1);
    // Negative X rotation swings the lower mandible downward cleanly in glTF Y-up space
    this.jawPivot.rotation.x = -clamped * 0.62;
  }

  launchJump(upSpeed: number): void {
    if (this.bustedPoseActive || this.altitude > 0.4) return;
    this.altVel = upSpeed;
    this.altitude = 0.25;
    this.airborneTime = 0;
  }

  getAltitude(): number {
    return this.altitude;
  }

  update(
    dt: number,
    input: DriveInput,
    buildings: StaticBuildingCollider[],
    particles: ParticleSystem,
    health01: number,
    onBuildingBounce?: (info: BuildingBounceInfo) => void,
    extraSpinYawRad = 0,
    buffs?: TruckPowerupState,
  ): { isDrifting: boolean; bareRims: boolean; landedBigAir: boolean } {
    this.simTime += dt;
    this.extraSpinYawRad = extraSpinYawRad;
    const speedMult = Math.max(1.0, buffs?.speedMultiplier ?? 1.0);
    const turboEspresso = Boolean(buffs?.turboEspresso);
    this.chromeInvincibleActive = Boolean(buffs?.chromeInvincible);
    const bareRims = health01 < 0.55;
    this.currentHealth01 = health01;
    if (this.winceTimer > 0) {
      this.winceTimer = Math.max(0, this.winceTimer - dt);
    }
    if (this.hornBounceTimer > 0) {
      this.hornBounceTimer = Math.max(0, this.hornBounceTimer - dt);
    }
    if (this.backfireTimer > 0) {
      this.backfireTimer = Math.max(0, this.backfireTimer - dt);
    }
    if (this.damageStage1) this.damageStage1.visible = health01 < 0.70 || this.bustedPoseActive;
    if (this.damageStage2) this.damageStage2.visible = health01 < 0.40 || this.bustedPoseActive;
    // Headlights intact vs shattered below 40% with brief damage flicker around 35-45%
    const lightsBroken =
      this.bustedPoseActive ||
      health01 < 0.35 ||
      (health01 <= 0.45 && Math.sin(this.simTime * 38) <= (health01 < 0.40 ? 0.35 : -0.35));
    this.headlightsIntactState = !lightsBroken;
    if (this.headlightsIntact) this.headlightsIntact.visible = !lightsBroken;
    if (this.headlightsBroken) this.headlightsBroken.visible = lightsBroken;

    // Deterministic accumulated simTime wince tilt (no performance.now() drift!)
    if (this.sunglassesRoot) {
      const crookedRest = health01 < 0.40 || this.bustedPoseActive ? -0.14 : 0.0;
      const winceTilt = this.getWince01() * 0.28 * (Math.sin(this.simTime * 50) >= 0 ? 1 : -1);
      this.sunglassesRoot.rotation.z = crookedRest + winceTilt;
      this.sunglassesRoot.rotation.x = this.getWince01() * 0.10;
    }

    this.setBareRims(bareRims);
    this.setSunglassesHealth(this.bustedPoseActive ? 0.10 : this.currentHealth01);

    // Animate apology shockwave ring
    if (this.shockwaveAge < 0.65) {
      this.shockwaveAge += dt;
      const t = Math.min(1, this.shockwaveAge / 0.65);
      const scale = 1 + t * 7.5;
      this.shockwaveRing.scale.set(scale, scale, scale);
      (this.shockwaveRing.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.85;
    } else {
      (this.shockwaveRing.material as THREE.MeshBasicMaterial).opacity = 0;
    }

    const up = this.pos.clone().normalize();

    if (this.bustedPoseActive) {
      // Gentle white radiator steam rising from the crooked busted hood!
      this.smokeTimer += dt;
      if (this.smokeTimer > 0.14) {
        this.smokeTimer = 0;
        const hoodPos = this.pos.clone().addScaledVector(this.forward, 2.2).addScaledVector(up, 2.0);
        particles.emitExhaustSmoke(hoodPos, up, false);
      }
      return { isDrifting: false, bareRims: true, landedBigAir: false };
    }

    // 1. Arcade steering around local planet normal
    const right = new THREE.Vector3().crossVectors(this.forward, up).normalize();
    const fwdSpeed = this.velocity.dot(this.forward);
    const latSpeed = this.velocity.dot(right);
    const isDrifting = input.drift && Math.abs(fwdSpeed) > 8.0;

    const maxSpeed = 35.0 * speedMult;
    const accel = (input.throttle >= 0 ? 28.0 : 22.0) * speedMult;
    const nextFwdSpeed = THREE.MathUtils.clamp(
      fwdSpeed + input.throttle * accel * dt,
      -14.0,
      maxSpeed,
    );

    // Steering responsiveness scales cleanly with motion (supports tight drift whip!)
    const steerScale = Math.min(1.0, Math.abs(fwdSpeed) / 5.5 + 0.15);
    const turnRate = (isDrifting ? 2.55 : 1.75) * steerScale;
    const reverseSign = fwdSpeed < -0.8 ? -1 : 1;
    const yawDelta = -input.steer * turnRate * reverseSign * dt;
    this.forward.applyAxisAngle(up, yawDelta);
    this.forward = parallelTransportForward(this.forward, up);

    const newRight = new THREE.Vector3().crossVectors(this.forward, up).normalize();
    // Lateral grip (snappy normally, slidey when handbrake drifting or on bare steel rims!)
    const grip = isDrifting ? 2.1 : bareRims ? 4.4 : 7.2;
    const nextLatSpeed = latSpeed * Math.exp(-grip * dt);
    const drag = Math.abs(input.throttle) < 0.05 ? 1.15 : 0.25;
    const dampedFwd = nextFwdSpeed * Math.exp(-drag * dt);

    this.velocity
      .copy(this.forward)
      .multiplyScalar(dampedFwd)
      .addScaledVector(newRight, nextLatSpeed);

    // 2. Advance along Small Earth sphere, step vertical jump physics, & parallel-transport forward vector
    let landedBigAir = false;
    if (this.altitude > 0 || this.altVel > 0) {
      this.airborneTime += dt;
      this.altVel -= 24.0 * dt;
      this.altitude += this.altVel * dt;
      if (this.altitude <= 0) {
        this.altitude = 0;
        this.altVel = 0;
        if (this.airborneTime > 0.55) {
          landedBigAir = true;
        }
        this.airborneTime = 0;
      }
    }

    this.pos.addScaledVector(this.velocity, dt);
    this.pos.normalize().multiplyScalar(PLANET_RADIUS + this.altitude);
    const nextUp = this.pos.clone().normalize();
    this.forward = parallelTransportForward(this.forward, nextUp);

    // Keep velocity strictly tangent to the sphere surface
    this.velocity.addScaledVector(nextUp, -this.velocity.dot(nextUp));

    if (this.wallSparkTimer > 0) this.wallSparkTimer = Math.max(0, this.wallSparkTimer - dt);

    // 3. 2-sphere capsule vs tangent-plane OBB building collision with smooth wall-scrape slide
    for (const b of buildings) {
      const hit = resolveTruckCapsuleBuilding(this.pos, this.forward, this.altitude, b);
      if (!hit) continue;

      const resp = computeWallSlideResponse(this.velocity, hit.tangentPush);
      if ((resp.impactSpeed > 6.5 || (Boolean(b.landmarkKind) && resp.impactSpeed > 5.0)) && onBuildingBounce) {
        onBuildingBounce({
          collider: b,
          buildingId: b.buildingId,
          hitPos: hit.hitPos,
          tangentPush: hit.tangentPush,
          impactSpeed: resp.impactSpeed,
        });
      }
      if (b.demolished) {
        // Building just collapsed on this blow: plow straight through the rubble!
        this.velocity.multiplyScalar(0.86);
        continue;
      }

      this.pos.addScaledVector(hit.tangentPush, hit.pen + 0.06);
      this.pos.normalize().multiplyScalar(PLANET_RADIUS + this.altitude);
      this.velocity.copy(resp.velocity);
      this.velocity.addScaledVector(nextUp, -this.velocity.dot(nextUp));

      // Corner nose deflection yaw on glancing front-bumper scrapes (time-scaled to avoid chatter!)
      if (hit.lever > 0 && !resp.isHardSlam && this.velocity.length() > 8) {
        const side = Math.sign(newRight.dot(hit.tangentPush));
        if (side !== 0) {
          this.forward.applyAxisAngle(nextUp, -side * Math.min(0.018, 0.9 * dt));
          this.forward = parallelTransportForward(this.forward, nextUp);
        }
      }

      if (!resp.isHardSlam && this.velocity.length() > 7 && this.wallSparkTimer <= 0) {
        this.wallSparkTimer = 0.05;
        particles.emitSparks(hit.hitPos, this.forward.clone().negate(), nextUp, 2);
      }
    }

    this.speed = this.velocity.length();
    this.wheelSpin += fwdSpeed * dt * 1.9;
    const targetSteerAngle = THREE.MathUtils.clamp(-input.steer * 0.48, -0.52, 0.52);
    this.steerVisualAngle = THREE.MathUtils.lerp(
      this.steerVisualAngle,
      targetSteerAngle,
      1 - Math.exp(-12 * dt),
    );
    const targetRoll = THREE.MathUtils.clamp(-input.steer * (isDrifting ? 0.19 : 0.09) * (this.speed / 24), -0.22, 0.22);
    this.bodyRoll = THREE.MathUtils.lerp(this.bodyRoll, targetRoll, 1 - Math.exp(-8 * dt));

    this.syncTransform();

    // Steer front WheelPivots on Y-axis & roll child Wheel* meshes on X-axis
    if (this.wheelPivotFL) this.wheelPivotFL.rotation.y = this.steerVisualAngle;
    if (this.wheelPivotFR) this.wheelPivotFR.rotation.y = this.steerVisualAngle;
    for (const w of this.wheelNodes) {
      w.rotation.x = -this.wheelSpin;
    }

    // 4. Emit glowing orange rim sparks, wheel flames, & exhaust smoke!
    const backDir = this.forward.clone().negate();
    this.sparkTimer += dt;
    if ((bareRims && this.speed > 6) || (isDrifting && this.speed > 10)) {
      const interval = bareRims ? 0.025 : 0.045;
      if (this.sparkTimer >= interval) {
        this.sparkTimer = 0;
        const fl = this.pos
          .clone()
          .addScaledVector(this.forward, 1.45)
          .addScaledVector(newRight, -1.15)
          .addScaledVector(nextUp, 0.22);
        const fr = this.pos
          .clone()
          .addScaledVector(this.forward, 1.45)
          .addScaledVector(newRight, 1.15)
          .addScaledVector(nextUp, 0.22);
        particles.emitSparks(fl, backDir, nextUp, bareRims ? 3 : 2);
        particles.emitSparks(fr, backDir, nextUp, bareRims ? 3 : 2);
        if (bareRims && this.speed > 16) {
          particles.emitFlame(fl, backDir, nextUp);
          particles.emitFlame(fr, backDir, nextUp);
        }
      }
    }

    this.smokeTimer += dt;
    if (this.smokeTimer > (this.speed > 10 ? 0.07 : 0.22)) {
      this.smokeTimer = 0;
      const worldTip = new THREE.Vector3();
      for (const tip of [this.stackTipL, this.stackTipR]) {
        if (tip) {
          tip.getWorldPosition(worldTip);
          particles.emitExhaustSmoke(worldTip, nextUp, true);
        }
      }
    }

    if ((turboEspresso && this.backfireTimer <= 0) || (this.speed > 31.5 && input.throttle > 0.5 && this.backfireTimer <= 0)) {
      this.backfireTimer = turboEspresso ? 0.09 : 0.36;
      this.triggerBackfire(particles);
    }

    return { isDrifting, bareRims, landedBigAir };
  }

  private syncTransform(ditchTilt = false): void {
    const basis = surfaceBasis(this.pos, this.forward);
    this.group.position.copy(this.pos);
    this.group.quaternion.copy(basis.quaternion);
    if (!ditchTilt && Math.abs(this.extraSpinYawRad) > 0.0005) {
      const spinQ = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        this.extraSpinYawRad,
      );
      this.group.quaternion.multiply(spinQ);
    }
    const hornEnv = !ditchTilt && this.hornBounceTimer > 0 ? this.hornBounceTimer / 0.45 : 0;
    const hornBounce = hornEnv > 0 ? Math.sin((1 - hornEnv) * Math.PI * 5) * hornEnv : 0;
    const displayRoll = this.bodyRoll + hornBounce * 0.14;
    if (Math.abs(displayRoll) > 0.001) {
      const rollQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), displayRoll);
      this.group.quaternion.multiply(rollQ);
    }
    if (!ditchTilt && (this.altitude > 0.05 || hornEnv > 0)) {
      const pitchAmt =
        (this.altitude > 0.05 ? THREE.MathUtils.clamp(this.altVel * 0.026, -0.22, 0.34) : 0) +
        Math.abs(hornBounce) * 0.09;
      const pitchQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitchAmt);
      this.group.quaternion.multiply(pitchQ);
    }
    if (ditchTilt) {
      // Slight nose-down dip into the highway ditch!
      const pitchQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.14);
      this.group.quaternion.multiply(pitchQ);
    }
    if (this.body) {
      this.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y, z: this.pos.z });
      const q = this.group.quaternion;
      this.body.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    }
  }

  getPosition(): THREE.Vector3 {
    return this.pos.clone();
  }

  getForward(): THREE.Vector3 {
    return this.forward.clone();
  }

  getVelocity(): THREE.Vector3 {
    return this.velocity.clone();
  }

  getSpeed(): number {
    return this.speed;
  }

  isHeadlightsIntact(): boolean {
    return this.headlightsIntactState;
  }
}
