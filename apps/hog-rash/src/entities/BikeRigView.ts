import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadSharedGltf } from '@sorry-truck/shared/assets/AssetLoader';
import { getBikeDef, getWeaponDef, type BikeId, type WeaponId } from '../meta';
import type { AttackKind, CombatPhase } from '../game/CombatSystem';

export type RiderVariantPrefix = 'Rider_Player' | 'Rider_Rival' | 'Rider_Patrol';

export interface HogRashAssetBank {
  bikes: Record<BikeId, GLTF>;
  riders: GLTF;
  weapons: GLTF;
  highwayProps: GLTF;
  civilianCars: GLTF;
  stateInterceptor: GLTF;
}

export async function loadHogRashAssetBank(
  onProgress?: (label: string, ratio: number) => void,
): Promise<HogRashAssetBank> {
  const entries: Array<[string, string]> = [
    ['the-pack', '/assets/models/the_pack_chopper.glb'],
    ['pit-viper', '/assets/models/pit_viper_bike.glb'],
    ['sorrry-hog', '/assets/models/sorrry_hog.glb'],
    ['riders', '/assets/models/combat_riders.glb'],
    ['weapons', '/assets/models/weapons.glb'],
    ['highwayProps', '/assets/models/highway_props.glb'],
    ['civilianCars', '/assets/models/civilian_cars.glb'],
    ['stateInterceptor', '/assets/models/state_interceptor.glb'],
  ];
  const loaded = new Map<string, GLTF>();
  let done = 0;
  await Promise.all(
    entries.map(async ([key, path]) => {
      const gltf = await loadSharedGltf(path);
      loaded.set(key, gltf);
      done += 1;
      onProgress?.(`Loading ${key}...`, done / entries.length);
    }),
  );
  return {
    bikes: {
      'the-pack': loaded.get('the-pack')!,
      'pit-viper': loaded.get('pit-viper')!,
      'sorrry-hog': loaded.get('sorrry-hog')!,
    },
    riders: loaded.get('riders')!,
    weapons: loaded.get('weapons')!,
    highwayProps: loaded.get('highwayProps')!,
    civilianCars: loaded.get('civilianCars')!,
    stateInterceptor: loaded.get('stateInterceptor')!,
  };
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size * 0.5);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.78)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.42)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSlashArcTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 64;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1); // 0 = inner, 1 = outer tip
    // Bright crisp outer blade rim tapering softly inward
    const radial = Math.pow(v, 0.72) * Math.sin(Math.min(1, v * 1.15) * Math.PI * 0.94);
    const hotEdge = Math.exp(-Math.pow((v - 0.86) / 0.11, 2));
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1); // 0 = tail, 1 = leading head
      const sweepFade = Math.pow(u, 1.55) * (1 - Math.max(0, (u - 0.92) / 0.08) * 0.5);
      const streak = 0.82 + 0.18 * Math.sin(v * 26);
      const a = Math.max(0, Math.min(1, (radial * 0.85 + hotEdge * 0.7) * sweepFade * streak));
      const whiteMix = Math.max(0, Math.min(1, hotEdge * 0.92 + Math.pow(u, 3.2) * 0.65));
      const idx = (y * w + x) * 4;
      img.data[idx] = 255;
      img.data[idx + 1] = Math.round(234 + whiteMix * 21);
      img.data[idx + 2] = Math.round(188 + whiteMix * 67);
      img.data[idx + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSlashArcGeometry(innerR = 0.78, outerR = 2.28, arcRad = (155 * Math.PI) / 180, segs = 22): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const startAngle = -arcRad * 0.5;
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const a = startAngle + u * arcRad;
    // Sweep around +X right flank: rear-right (+Z, +X) -> right (+X, 0) -> front-right (-Z, +X)
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    positions.push(cos * innerR, 0, -sin * innerR);
    uvs.push(u, 0);
    positions.push(cos * outerR, 0, -sin * outerR);
    uvs.push(u, 1);
  }
  for (let i = 0; i < segs; i++) {
    const b = i * 2;
    indices.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
  }
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

let sharedShadowTex: THREE.CanvasTexture | null = null;
let sharedSlashTex: THREE.CanvasTexture | null = null;
function getContactShadowTex(): THREE.CanvasTexture {
  if (!sharedShadowTex) sharedShadowTex = createContactShadowTexture();
  return sharedShadowTex;
}
function getSlashArcTex(): THREE.CanvasTexture {
  if (!sharedSlashTex) sharedSlashTex = createSlashArcTexture();
  return sharedSlashTex;
}

export function disposeSharedShadowTex(): void {
  sharedShadowTex?.dispose();
  sharedShadowTex = null;
  sharedSlashTex?.dispose();
  sharedSlashTex = null;
}

function easeOutCubic(t: number): number {
  const k = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - k, 3);
}

function easeInOutQuad(t: number): number {
  const k = Math.max(0, Math.min(1, t));
  return k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function enableShadowFlags(root: THREE.Object3D, cast = true, receive = true): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = cast;
      obj.receiveShadow = receive;
    }
  });
}

const SLASH_ACCENT_HEX: Record<WeaponId, number> = {
  chain: new THREE.Color(getWeaponDef('chain').accent).getHex(),
  bat: new THREE.Color(getWeaponDef('bat').accent).getHex(),
  crowbar: new THREE.Color(getWeaponDef('crowbar').accent).getHex(),
  wrench: new THREE.Color(getWeaponDef('wrench').accent).getHex(),
  rebar: new THREE.Color(getWeaponDef('rebar').accent).getHex(),
  cone: new THREE.Color(getWeaponDef('cone').accent).getHex(),
};

function cloneWeaponMesh(
  weaponsGltf: GLTF,
  weaponId: WeaponId,
  clonedMatsOut: THREE.MeshStandardMaterial[],
): THREE.Object3D | null {
  const def = getWeaponDef(weaponId);
  const src = weaponsGltf.scene.getObjectByName(def.nodeName);
  if (!src) return null;
  const clone = src.clone(true);
  clone.position.set(0, 0, 0);
  clone.rotation.set(0, 0, 0);
  clone.scale.setScalar(1.0);
  if (weaponId === 'bat') {
    clone.traverse((o) => {
      if (
        o instanceof THREE.Mesh &&
        !o.name.toLowerCase().includes('grip') &&
        o.material instanceof THREE.MeshStandardMaterial
      ) {
        const m = o.material.clone();
        m.color.setHex(0xdce3ec);
        m.metalness = 0.85;
        m.roughness = 0.24;
        o.material = m;
        clonedMatsOut.push(m);
      }
    });
  }
  enableShadowFlags(clone, false, false);
  return clone;
}

export class BikeRigView {
  public readonly root = new THREE.Group();
  public readonly bikeId: BikeId;
  public readonly variant: RiderVariantPrefix;

  private readonly chassis: THREE.Object3D;
  private readonly wheelFL: THREE.Object3D | null;
  private readonly wheelFR: THREE.Object3D | null;
  private readonly wheelPivotFL: THREE.Object3D | null;
  private readonly exhaustTipL: THREE.Object3D | null;
  private readonly exhaustTipR: THREE.Object3D | null;
  private readonly jawPivot: THREE.Object3D | null;

  // Skinned rider sockets & AnimationMixer (pit-viper, sorrry-hog, rivals, patrols, bosses)
  private readonly weaponSocketR: THREE.Object3D | null;
  private readonly weaponSocketL: THREE.Object3D | null;
  private readonly mixer: THREE.AnimationMixer | null = null;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private readonly clipDurations = new Map<string, number>();
  private activeActionName = '';
  private lastSwingSeq = 0;

  // Articulated built-in skeleton pivots on the_pack_chopper.glb
  private readonly armPivotR: THREE.Object3D | null;
  private readonly armPivotL: THREE.Object3D | null;
  private readonly legPivotR: THREE.Object3D | null;
  private readonly legPivotL: THREE.Object3D | null;
  private readonly packSocketR: THREE.Object3D | null;
  private readonly packSocketL: THREE.Object3D | null;

  private readonly weaponModels = new Map<WeaponId, THREE.Object3D>();
  private readonly clonedWeaponMats: THREE.MeshStandardMaterial[] = [];
  private currentWeaponId: WeaponId | null = null;
  private currentWeaponSide: 'R' | 'L' = 'R';

  private readonly glowHalo: THREE.Mesh;
  private readonly contactShadow: THREE.Mesh;
  private readonly slashArc: THREE.Mesh;
  private readonly surgeRing: THREE.Mesh;
  private readonly damageStage1: THREE.Object3D | null;
  private readonly damageStage2: THREE.Object3D | null;
  private readonly headlightsIntact: THREE.Object3D | null;
  private readonly headlightsBroken: THREE.Object3D | null;
  private readonly rearDamageGlow: THREE.Mesh;
  private damageRatio01 = 1;
  private damagePulseTime = 0;
  private readonly hitEmissiveRestore: Array<{ mat: THREE.MeshStandardMaterial; hex: number; intensity: number }> = [];

  constructor(
    bank: HogRashAssetBank,
    bikeId: BikeId,
    variant: RiderVariantPrefix,
    initialWeapon: WeaponId | null,
    scale = 1.0,
    showWindupHalo = false,
  ) {
    this.bikeId = bikeId;
    this.variant = variant;
    const bikeDef = getBikeDef(bikeId);
    const bikeClone = bank.bikes[bikeId].scene.clone(true);
    this.chassis = bikeClone;
    enableShadowFlags(bikeClone, true, true);

    // Hide optional damage overlays by default so intact bikes render spotless
    this.damageStage1 = bikeClone.getObjectByName('DamageStage1') ?? null;
    this.damageStage2 = bikeClone.getObjectByName('DamageStage2') ?? null;
    this.headlightsIntact = bikeClone.getObjectByName('HeadlightsIntact') ?? null;
    this.headlightsBroken = bikeClone.getObjectByName('HeadlightsBroken') ?? null;

    // Subtle rear red-orange engine glow so low HP reads instantly from chase view
    const glowGeom = new THREE.SphereGeometry(0.42, 10, 8);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xff3b00,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.rearDamageGlow = new THREE.Mesh(glowGeom, glowMat);
    this.rearDamageGlow.position.set(0, 0.72, 0.65);
    this.rearDamageGlow.visible = false;
    this.root.add(this.rearDamageGlow);
    this.setDamageRatio(1.0);

    this.root.add(bikeClone);
    this.root.scale.setScalar(scale);

    // Crisp dark elliptical contact shadow anchored directly beneath bike tires
    const shGeom = new THREE.PlaneGeometry(1.75, 4.15);
    shGeom.rotateX(-Math.PI / 2);
    const shMat = new THREE.MeshBasicMaterial({
      map: getContactShadowTex(),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.contactShadow = new THREE.Mesh(shGeom, shMat);
    this.contactShadow.position.set(0, 0.03, 0);
    this.root.add(this.contactShadow);

    const cloneHitFlashMaterials = (node: THREE.Object3D) => {
      node.traverse((o) => {
        if (o instanceof THREE.Mesh && o.visible && o.material instanceof THREE.MeshStandardMaterial) {
          const cloned = o.material.clone();
          o.material = cloned;
          this.hitEmissiveRestore.push({
            mat: cloned,
            hex: cloned.emissive.getHex(),
            intensity: cloned.emissiveIntensity,
          });
        }
      });
    };

    // Clone materials on hit-flash targets for rivals/patrol/boss so flash never leaks to shared assets
    if (variant !== 'Rider_Player') {
      cloneHitFlashMaterials(bikeClone);
    }

    this.wheelFL = bikeClone.getObjectByName('WheelFL') ?? null;
    this.wheelFR = bikeClone.getObjectByName('WheelFR') ?? null;
    this.wheelPivotFL = bikeClone.getObjectByName('WheelPivotFL') ?? null;
    this.exhaustTipL = bikeClone.getObjectByName('ExhaustTipL') ?? null;
    this.exhaustTipR = bikeClone.getObjectByName('ExhaustTipR') ?? null;
    this.jawPivot = bikeClone.getObjectByName('JawPivot') ?? null;

    const seatAnchor = bikeClone.getObjectByName('RiderSeatAnchor');

    // Ground ring for enemy gold windup, in-range lock highlight, or player post-hit grace shield
    const haloGeom = new THREE.RingGeometry(1.06, 1.30, 24);
    haloGeom.rotateX(-Math.PI / 2);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.glowHalo = new THREE.Mesh(haloGeom, haloMat);
    this.glowHalo.position.set(0, 0.08, 0);
    this.glowHalo.visible = showWindupHalo;
    this.root.add(this.glowHalo);

    // 3D melee slash arc ribbon (0 draw calls at rest, tight 118 degree crescent locked to attacking flank)
    const slashGeom = createSlashArcGeometry(0.84, 2.42, (118 * Math.PI) / 180, 20);
    const slashMat = new THREE.MeshBasicMaterial({
      map: getSlashArcTex(),
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.slashArc = new THREE.Mesh(slashGeom, slashMat);
    this.slashArc.position.set(0, 1.38, -0.15);
    this.slashArc.visible = false;
    this.root.add(this.slashArc);

    // Sleek hollow expanding apology surge shockwave ring (0 draw calls at rest!)
    const surgeGeom = new THREE.RingGeometry(0.86, 1.0, 48);
    surgeGeom.rotateX(-Math.PI / 2);
    const surgeMat = new THREE.MeshBasicMaterial({
      color: 0x86efac,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.surgeRing = new THREE.Mesh(surgeGeom, surgeMat);
    this.surgeRing.position.set(0, 0.24, 0);
    this.surgeRing.renderOrder = 10;
    this.surgeRing.visible = false;
    this.root.add(this.surgeRing);

    if (bikeDef.hasBuiltInRider) {
      // Articulated skeleton rider pivots on the_pack_chopper.glb
      this.weaponSocketR = null;
      this.weaponSocketL = null;
      this.armPivotR = bikeClone.getObjectByName('ArmPivotR') ?? null;
      this.armPivotL = bikeClone.getObjectByName('ArmPivotL') ?? null;
      this.legPivotR = bikeClone.getObjectByName('LegPivotR') ?? null;
      this.legPivotL = bikeClone.getObjectByName('LegPivotL') ?? null;
      this.packSocketR = bikeClone.getObjectByName('PackWeaponSocket_R') ?? null;
      this.packSocketL = bikeClone.getObjectByName('PackWeaponSocket_L') ?? null;
    } else {
      // pit-viper & sorrry-hog mount a skinned combat rider via SkeletonUtils.clone
      this.armPivotR = null;
      this.armPivotL = null;
      this.legPivotR = null;
      this.legPivotL = null;
      this.packSocketR = null;
      this.packSocketL = null;

      const riderClone = cloneSkinned(bank.riders.scene);
      riderClone.traverse((o) => {
        if (o instanceof THREE.SkinnedMesh || o instanceof THREE.Mesh) {
          if (o.name.startsWith('Rider_')) {
            o.visible = o.name.startsWith(variant);
          }
          o.castShadow = true;
          o.receiveShadow = true;
          o.frustumCulled = false;
        }
      });
      if (variant !== 'Rider_Player') {
        cloneHitFlashMaterials(riderClone);
      }

      riderClone.scale.setScalar(1.08);
      if (seatAnchor) {
        riderClone.position.set(0, -0.02, 0.04);
        seatAnchor.add(riderClone);
      } else {
        riderClone.position.set(0, 1.18, 0.52);
        bikeClone.add(riderClone);
      }

      this.weaponSocketR = riderClone.getObjectByName('WeaponSocket_R') ?? null;
      this.weaponSocketL = riderClone.getObjectByName('WeaponSocket_L') ?? null;

      this.mixer = new THREE.AnimationMixer(riderClone);
      for (const clip of bank.riders.animations) {
        const action = this.mixer.clipAction(clip);
        const isLoop = clip.name === 'RideIdle' || clip.name === 'LeanLeft' || clip.name === 'LeanRight';
        action.setLoop(isLoop ? THREE.LoopRepeat : THREE.LoopOnce, isLoop ? Infinity : 1);
        action.clampWhenFinished = !isLoop;
        this.actions.set(clip.name, action);
        this.clipDurations.set(clip.name, clip.duration);
      }
      this.playClip('RideIdle', 0.01);
    }

    // Pre-clone all 6 weapons scaled slightly up for crisp chase-cam combat readability
    for (const id of ['chain', 'bat', 'crowbar', 'wrench', 'rebar', 'cone'] as const) {
      const m = cloneWeaponMesh(bank.weapons, id, this.clonedWeaponMats);
      if (m) {
        m.visible = false;
        m.scale.setScalar(1.32);
        this.weaponModels.set(id, m);
      }
    }

    this.setWeapon(initialWeapon, 'R');
  }

  setWeapon(weaponId: WeaponId | null, side: 'R' | 'L' = 'R'): void {
    if (this.currentWeaponId === weaponId && this.currentWeaponSide === side) return;
    for (const w of this.weaponModels.values()) {
      w.visible = false;
      w.parent?.remove(w);
    }
    this.currentWeaponId = weaponId;
    this.currentWeaponSide = side;
    if (!weaponId) return;
    const mesh = this.weaponModels.get(weaponId);
    if (!mesh) return;
    const targetParent =
      side === 'L'
        ? this.weaponSocketL ?? this.packSocketL
        : this.weaponSocketR ?? this.packSocketR;
    if (targetParent) {
      mesh.visible = true;
      mesh.position.set(0, 0, 0);
      if (this.packSocketR) {
        // The Pack bony fist grip: angle upright & outward at rest so silhouette reads cleanly
        mesh.rotation.set(-0.35, 0, side === 'L' ? 0.52 : -0.52);
      } else {
        // Skinned rider Hand socket grip: project weapon outward & up along forearm sweep
        mesh.rotation.set(-Math.PI * 0.42, 0, side === 'L' ? 0.35 : -0.35);
      }
      targetParent.add(mesh);
    }
  }

  syncWeapon(weaponId: WeaponId | null): void {
    this.setWeapon(weaponId, this.currentWeaponSide);
  }

  setDamageRatio(hpRatio01: number): void {
    const r = Math.max(0, Math.min(1, Number.isFinite(hpRatio01) ? hpRatio01 : 1));
    this.damageRatio01 = r;
    const s1 = r <= 0.60;
    const s2 = r <= 0.30;
    if (this.damageStage1) this.damageStage1.visible = s1;
    if (this.damageStage2) this.damageStage2.visible = s2;
    if (this.headlightsBroken) this.headlightsBroken.visible = s2;
    if (this.headlightsIntact) this.headlightsIntact.visible = !s2;
    if (r > 0.35) {
      this.rearDamageGlow.visible = false;
      (this.rearDamageGlow.material as THREE.MeshBasicMaterial).opacity = 0;
    }
  }

  resetCombatAnim(): void {
    this.lastSwingSeq = 0;
    this.activeActionName = '';
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.playClip('RideIdle', 0.01, true, 1.0);
    }
    this.clearCombatOverlays();
    this.chassis.rotation.set(0, 0, 0);
  }

  clearCombatOverlays(): void {
    this.slashArc.visible = false;
    this.surgeRing.visible = false;
    this.glowHalo.visible = false;
    (this.glowHalo.material as THREE.MeshBasicMaterial).opacity = 0;
    for (const rec of this.hitEmissiveRestore) {
      rec.mat.emissive.setHex(rec.hex);
      rec.mat.emissiveIntensity = rec.intensity;
    }
  }

  playClip(name: string, fadeSec = 0.1, forceRestart = false, timeScale = 1.0): void {
    if (!this.mixer) return;
    if (!forceRestart && this.activeActionName === name) return;
    const next = this.actions.get(name);
    if (!next) return;
    const prev = this.actions.get(this.activeActionName);
    next.reset();
    next.paused = false;
    next.setEffectiveTimeScale(timeScale);
    next.setEffectiveWeight(1).fadeIn(fadeSec).play();
    if (prev && prev !== next) {
      prev.fadeOut(fadeSec);
    }
    this.activeActionName = name;
  }

  getExhaustWorldPos(side: 'L' | 'R', out: THREE.Vector3): THREE.Vector3 {
    const tip = side === 'L' ? this.exhaustTipL : this.exhaustTipR;
    if (tip) {
      tip.getWorldPosition(out);
      return out;
    }
    return this.root.getWorldPosition(out).add(new THREE.Vector3(side === 'L' ? -0.35 : 0.35, 0.72, 1.55));
  }

  update(
    dt: number,
    wheelSpinRad: number,
    steerRad: number,
    leanRad: number,
    attackKind: AttackKind | null,
    attackPhase: CombatPhase,
    hitFlashTimer: number,
    telegraphHeavy01: number,
    jawOpen01 = 0,
    airborneY = 0,
    phaseProgress01 = 0,
    _totalSwingDuration = 0.5,
    swingSeq = 0,
    inRangeLock01 = 0,
    invulnTimer = 0,
    sorryRing01 = 0,
  ): void {
    if (this.wheelFL) this.wheelFL.rotation.x = wheelSpinRad;
    if (this.wheelFR) this.wheelFR.rotation.x = wheelSpinRad;
    if (this.wheelPivotFL) this.wheelPivotFL.rotation.y = steerRad;
    if (this.jawPivot) this.jawPivot.rotation.x = jawOpen01 * 0.36;
    if (this.damageRatio01 <= 0.35) {
      this.damagePulseTime += dt;
      const flick = 0.55 + 0.45 * Math.sin(this.damagePulseTime * 19);
      this.rearDamageGlow.visible = true;
      (this.rearDamageGlow.material as THREE.MeshBasicMaterial).opacity = 0.16 + flick * 0.24;
      const gs = 0.85 + flick * 0.32;
      this.rearDamageGlow.scale.set(gs, gs * 0.72, gs);
    }

    // Pin contact shadow to road height and subtly shrink/fade during stunt jumps
    this.contactShadow.position.y = Math.max(-4, -airborneY) + 0.03;
    const airScale = Math.max(0.45, 1 - airborneY * 0.12);
    this.contactShadow.scale.set(airScale, 1, airScale);
    (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.2, 0.9 - airborneY * 0.18);

    const isLeftSwing =
      attackKind === 'light_left' ||
      attackKind === 'heavy_left' ||
      attackKind === 'kick_left' ||
      attackKind === 'steal_left';
    const isSteal = attackKind === 'steal_left' || attackKind === 'steal_right';
    const isHeavy = attackKind === 'heavy_left' || attackKind === 'heavy_right';
    const isKick = attackKind === 'kick_left' || attackKind === 'kick_right';
    const isSurge = attackKind === 'surge';
    const sgn = isLeftSwing ? -1 : 1;

    // Mount weapon in the active striking hand on ALL rigs (both light & heavy left use L socket!)
    const useLeftSocket = attackPhase !== 'idle' && isLeftSwing && !isKick && !isSurge;
    if (this.currentWeaponId) {
      this.setWeapon(this.currentWeaponId, useLeftSocket ? 'L' : 'R');
    }

    // Compute subtle dynamic chassis body-english roll/yaw into every swing & kick
    let bodyRoll = 0;
    let bodyYaw = 0;
    if (attackPhase !== 'idle' && !isSurge) {
      const p = phaseProgress01;
      const amp = isHeavy ? 1.3 : isKick ? 1.15 : 0.85;
      if (attackPhase === 'windup') {
        const e = easeInOutQuad(p);
        bodyRoll = sgn * 0.09 * e * amp;
        bodyYaw = sgn * 0.07 * e * amp;
      } else if (attackPhase === 'active') {
        const e = easeOutCubic(p);
        bodyRoll = lerp(sgn * 0.09, sgn * (isKick ? 0.16 : -0.14), e) * amp;
        bodyYaw = lerp(sgn * 0.07, sgn * -0.12, e) * amp;
      } else {
        const e = easeInOutQuad(p);
        bodyRoll = lerp(sgn * (isKick ? 0.16 : -0.14) * amp, 0, e);
        bodyYaw = lerp(sgn * -0.12 * amp, 0, e);
      }
    }
    this.chassis.rotation.set(0, bodyYaw, bodyRoll);

    // 1. Drive skinned rider NLA clips when mounted (pit-viper, sorrry-hog, rivals, patrols, bosses)
    if (this.mixer) {
      if (hitFlashTimer > 0.08 && attackPhase === 'idle') {
        this.playClip('HitReact', 0.05);
        this.mixer.update(dt);
      } else if (attackPhase !== 'idle' && attackKind && !isSurge) {
        const clipName = isKick
          ? isLeftSwing ? 'KickLeft' : 'KickRight'
          : isHeavy
            ? isLeftSwing ? 'SwingLeft_Heavy' : 'SwingRight_Heavy'
            : isLeftSwing ? 'SwingLeft_Light' : 'SwingRight_Light';
        const isNewSwing = swingSeq !== this.lastSwingSeq;
        const act = this.actions.get(clipName);
        if (act) {
          if (isNewSwing || this.activeActionName !== clipName) {
            this.mixer.stopAllAction();
            act.reset();
            act.enabled = true;
            act.setEffectiveWeight(1);
            act.setEffectiveTimeScale(1);
            act.play();
            act.paused = true;
            this.activeActionName = clipName;
            this.lastSwingSeq = swingSeq;
          }
          const clipDur = this.clipDurations.get(clipName) ?? 1.0;
          // Scrub pose directly to phase progress so active impact ALWAYS hits peak extension (even during hitstop!)
          const p = phaseProgress01;
          const clipFrac = attackPhase === 'windup'
            ? lerp(0.0, 0.30, easeOutCubic(p))
            : attackPhase === 'active'
              ? lerp(0.48, 0.66, easeOutCubic(p))
              : lerp(0.66, 1.0, easeInOutQuad(p));
          act.time = clipDur * clipFrac;
          this.mixer.update(0);
        } else {
          this.mixer.update(dt);
        }
      } else if (leanRad > 0.14) {
        this.playClip('LeanLeft', 0.14);
        this.mixer.update(dt);
      } else if (leanRad < -0.14) {
        this.playClip('LeanRight', 0.14);
        this.mixer.update(dt);
      } else {
        this.playClip('RideIdle', 0.14);
        this.mixer.update(dt);
      }
    }

    // 2. Drive articulated built-in skeleton pivots on the_pack_chopper.glb
    if (this.armPivotR && this.armPivotL && this.legPivotR && this.legPivotL) {
      this.armPivotR.rotation.set(0, 0, 0);
      this.armPivotL.rotation.set(0, 0, 0);
      this.legPivotR.rotation.set(0, 0, 0);
      this.legPivotL.rotation.set(0, 0, 0);

      const activeWeaponMesh = this.currentWeaponId ? this.weaponModels.get(this.currentWeaponId) : null;
      const restZ = this.currentWeaponSide === 'L' ? 0.52 : -0.52;

      if (attackPhase !== 'idle' && isKick) {
        const legPivot = isLeftSwing ? this.legPivotL : this.legPivotR;
        const p = phaseProgress01;
        if (attackPhase === 'windup') {
          const e = easeOutCubic(p);
          legPivot.rotation.set(0.22 * e, sgn * -0.28 * e, sgn * 0.22 * e);
        } else if (attackPhase === 'active') {
          const e = easeOutCubic(p);
          legPivot.rotation.set(lerp(0.22, 0.48, e), lerp(sgn * -0.28, sgn * -1.32, e), lerp(sgn * 0.22, sgn * 0.45, e));
        } else {
          const e = easeInOutQuad(p);
          legPivot.rotation.set(lerp(0.48, 0, e), lerp(sgn * -1.32, 0, e), lerp(sgn * 0.45, 0, e));
        }
        if (activeWeaponMesh) activeWeaponMesh.rotation.set(-0.35, 0, restZ);
      } else if (attackPhase !== 'idle' && !isSurge) {
        const armPivot = isLeftSwing ? this.armPivotL : this.armPivotR;
        const p = phaseProgress01;
        const windX = isHeavy ? 1.05 : 0.78;
        const windY = sgn * (isHeavy ? -2.35 : -2.05);
        const windZ = sgn * -0.25;
        const actX = isHeavy ? -0.28 : -0.16;
        const actY = sgn * -0.45;
        const actZ = sgn * 0.24;

        if (attackPhase === 'windup') {
          const e = easeOutCubic(p);
          armPivot.rotation.set(windX * e, windY * e, windZ * e);
          if (activeWeaponMesh) activeWeaponMesh.rotation.set(lerp(-0.35, -0.15, e), 0, restZ);
        } else if (attackPhase === 'active') {
          const e = easeOutCubic(p);
          armPivot.rotation.set(lerp(windX, actX, e), lerp(windY, actY, e), lerp(windZ, actZ, e));
          if (activeWeaponMesh) activeWeaponMesh.rotation.set(lerp(-0.15, -1.32, e), 0, lerp(restZ, sgn * -0.18, e));
        } else {
          const e = easeInOutQuad(p);
          armPivot.rotation.set(lerp(actX, 0, e), lerp(actY, 0, e), lerp(actZ, 0, e));
          if (activeWeaponMesh) activeWeaponMesh.rotation.set(lerp(-1.32, -0.35, e), 0, lerp(sgn * -0.18, restZ, e));
        }
      } else if (activeWeaponMesh) {
        activeWeaponMesh.rotation.set(-0.35, 0, restZ);
      }
    }

    // 3. Drive 3D slash arc ribbon & apology surge ring (visible ONLY during active / early recovery / post-steal!)
    const slashMat = this.slashArc.material as THREE.MeshBasicMaterial;
    const surgeMat = this.surgeRing.material as THREE.MeshBasicMaterial;
    if ((attackPhase === 'active' || (attackPhase === 'recovery' && phaseProgress01 < 0.42)) && !isSurge && attackKind) {
      this.slashArc.visible = true;
      const accentHex = isSteal
        ? 0xfacc15
        : isHeavy
          ? 0xffe484
          : isKick
            ? 0xdbeafe
            : SLASH_ACCENT_HEX[this.currentWeaponId ?? 'chain'];
      slashMat.color.setHex(accentHex);

      const scaleBase = isHeavy ? 1.24 : isKick ? 0.86 : isSteal ? 1.12 : 1.04;
      this.slashArc.scale.set(isLeftSwing ? -scaleBase : scaleBase, 1, scaleBase);
      if (attackPhase === 'active') {
        const e = easeOutCubic(phaseProgress01);
        this.slashArc.position.set(sgn * 0.22, isKick ? 0.92 : isHeavy ? 1.56 : 1.44, -0.05);
        this.slashArc.rotation.set(isHeavy ? 0.24 : 0.08, sgn * lerp(-0.28, 0.28, e), isHeavy ? sgn * -0.18 : 0);
        slashMat.opacity = 0.96 - e * 0.16;
      } else {
        const fade = 1 - phaseProgress01 / 0.42;
        this.slashArc.rotation.y = sgn * 0.30;
        slashMat.opacity = fade * 0.65;
      }
    } else {
      this.slashArc.visible = false;
    }

    if (sorryRing01 > 0.01) {
      this.surgeRing.visible = true;
      const sc = 1.15 + easeOutCubic(sorryRing01) * 3.85;
      this.surgeRing.scale.set(sc, sc, 1);
      surgeMat.opacity = Math.max(0, (1 - sorryRing01) * 0.80);
    } else if (attackPhase === 'active' && isSurge) {
      this.surgeRing.visible = true;
      const sc = 1.15 + easeOutCubic(phaseProgress01) * 3.6;
      this.surgeRing.scale.set(sc, sc, 1);
      surgeMat.opacity = Math.max(0, (1 - phaseProgress01) * 0.80);
    } else if (attackPhase === 'recovery' && isSurge && phaseProgress01 < 0.45) {
      this.surgeRing.visible = true;
      const sc = 4.75 + phaseProgress01 * 0.8;
      this.surgeRing.scale.set(sc, sc, 1);
      surgeMat.opacity = Math.max(0, (1 - phaseProgress01 / 0.45) * 0.22);
    } else {
      this.surgeRing.visible = false;
    }

    // 4. Ground ring: enemy heavy telegraph (gold), in-range lock (orange-red), or player invuln shield (cyan)
    const haloMat = this.glowHalo.material as THREE.MeshBasicMaterial;
    if (this.variant === 'Rider_Player' && invulnTimer > 0.05) {
      this.glowHalo.visible = true;
      haloMat.color.setHex(0x38bdf8);
      const pulse = 0.5 + 0.5 * Math.sin(invulnTimer * 28);
      haloMat.opacity = 0.22 + pulse * 0.34;
      this.glowHalo.scale.set(1.06 + pulse * 0.08, 1.06 + pulse * 0.08, 1);
    } else if (telegraphHeavy01 > 0.01) {
      this.glowHalo.visible = true;
      haloMat.color.setHex(0xfacc15);
      haloMat.opacity = 0.32 + telegraphHeavy01 * 0.58;
      const s = 0.96 + telegraphHeavy01 * 0.36;
      this.glowHalo.scale.set(s, s, 1);
    } else if (inRangeLock01 > 0.01) {
      this.glowHalo.visible = true;
      haloMat.color.setHex(0xff5a00);
      haloMat.opacity = 0.42 + 0.28 * inRangeLock01;
      const s = 1.04 + 0.08 * inRangeLock01;
      this.glowHalo.scale.set(s, s, 1);
    } else {
      haloMat.opacity = 0;
      this.glowHalo.visible = false;
    }

    // 5. Subtle pale-gold hit flash pulse preserving bike & rider silhouette contrast
    if (this.hitEmissiveRestore.length > 0) {
      const flashing = hitFlashTimer > 0.02;
      const pulse = flashing ? Math.min(1, hitFlashTimer / 0.24) : 0;
      for (const rec of this.hitEmissiveRestore) {
        if (flashing) {
          rec.mat.emissive.setHex(0xffd080);
          rec.mat.emissiveIntensity = rec.intensity + pulse * 0.24;
        } else {
          rec.mat.emissive.setHex(rec.hex);
          rec.mat.emissiveIntensity = rec.intensity;
        }
      }
    }
  }

  dispose(): void {
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer.uncacheRoot(this.mixer.getRoot());
    }
    for (const m of this.clonedWeaponMats) {
      m.dispose();
    }
    this.glowHalo.geometry.dispose();
    (this.glowHalo.material as THREE.Material).dispose();
    this.contactShadow.geometry.dispose();
    (this.contactShadow.material as THREE.Material).dispose();
    this.slashArc.geometry.dispose();
    (this.slashArc.material as THREE.Material).dispose();
    this.surgeRing.geometry.dispose();
    (this.surgeRing.material as THREE.Material).dispose();
    this.rearDamageGlow.geometry.dispose();
    (this.rearDamageGlow.material as THREE.Material).dispose();
    for (const rec of this.hitEmissiveRestore) {
      rec.mat.dispose();
    }
  }
}
