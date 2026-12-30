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

let sharedShadowTex: THREE.CanvasTexture | null = null;
function getContactShadowTex(): THREE.CanvasTexture {
  if (!sharedShadowTex) sharedShadowTex = createContactShadowTexture();
  return sharedShadowTex;
}

export function disposeSharedShadowTex(): void {
  sharedShadowTex?.dispose();
  sharedShadowTex = null;
}

function enableShadowFlags(root: THREE.Object3D, cast = true, receive = true): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = cast;
      obj.receiveShadow = receive;
    }
  });
}

function cloneWeaponMesh(weaponsGltf: GLTF, weaponId: WeaponId): THREE.Object3D | null {
  const def = getWeaponDef(weaponId);
  const src = weaponsGltf.scene.getObjectByName(def.nodeName);
  if (!src) return null;
  const clone = src.clone(true);
  clone.position.set(0, 0, 0);
  clone.rotation.set(0, 0, 0);
  clone.scale.setScalar(1.0);
  enableShadowFlags(clone, false, false);
  return clone;
}

export class BikeRigView {
  public readonly root = new THREE.Group();
  public readonly bikeId: BikeId;
  public readonly variant: RiderVariantPrefix;

  private readonly wheelFL: THREE.Object3D | null;
  private readonly wheelFR: THREE.Object3D | null;
  private readonly wheelPivotFL: THREE.Object3D | null;
  private readonly exhaustTipL: THREE.Object3D | null;
  private readonly exhaustTipR: THREE.Object3D | null;
  private readonly jawPivot: THREE.Object3D | null;
  private readonly weaponSocketR: THREE.Object3D | null;
  private readonly weaponSocketL: THREE.Object3D | null;
  private readonly fallbackWeaponPivotR: THREE.Group | null;
  private readonly fallbackWeaponPivotL: THREE.Group | null;
  private readonly weaponModels = new Map<WeaponId, THREE.Object3D>();
  private readonly mixer: THREE.AnimationMixer | null = null;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private activeActionName = '';
  private currentWeaponId: WeaponId | null = null;
  private currentWeaponSide: 'R' | 'L' = 'R';
  private readonly glowHalo: THREE.Mesh;
  private readonly contactShadow: THREE.Mesh;
  private readonly damageStage1: THREE.Object3D | null;
  private readonly damageStage2: THREE.Object3D | null;
  private readonly headlightsBroken: THREE.Object3D | null;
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
    enableShadowFlags(bikeClone, true, true);

    // Hide optional damage overlays by default so intact bikes render spotless
    this.damageStage1 = bikeClone.getObjectByName('DamageStage1') ?? null;
    this.damageStage2 = bikeClone.getObjectByName('DamageStage2') ?? null;
    this.headlightsBroken = bikeClone.getObjectByName('HeadlightsBroken') ?? null;
    if (this.damageStage1) this.damageStage1.visible = false;
    if (this.damageStage2) this.damageStage2.visible = false;
    if (this.headlightsBroken) this.headlightsBroken.visible = false;

    this.root.add(bikeClone);
    this.root.scale.setScalar(scale);

    // Crisp dark elliptical contact shadow anchored directly beneath bike tires (prevents floating look)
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

    // Clone materials on hit-flash targets for rivals/patrol/boss so flash never leaks to shared assets
    if (variant !== 'Rider_Player') {
      bikeClone.traverse((o) => {
        if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
          const cloned = o.material.clone();
          o.material = cloned;
          this.hitEmissiveRestore.push({
            mat: cloned,
            hex: cloned.emissive.getHex(),
            intensity: cloned.emissiveIntensity,
          });
        }
      });
    }

    this.wheelFL = bikeClone.getObjectByName('WheelFL') ?? null;
    this.wheelFR = bikeClone.getObjectByName('WheelFR') ?? null;
    this.wheelPivotFL = bikeClone.getObjectByName('WheelPivotFL') ?? null;
    this.exhaustTipL = bikeClone.getObjectByName('ExhaustTipL') ?? null;
    this.exhaustTipR = bikeClone.getObjectByName('ExhaustTipR') ?? null;
    this.jawPivot = bikeClone.getObjectByName('JawPivot') ?? null;

    const seatAnchor = bikeClone.getObjectByName('RiderSeatAnchor');

    // Telegraph ring shown when a rival winds up a heavy attack (weapon steal window!)
    const haloGeom = new THREE.RingGeometry(0.95, 1.32, 24);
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

    if (bikeDef.hasBuiltInRider) {
      // the_pack_chopper.glb already has its built-in flaming skeleton rider!
      // Mount dedicated animated weapon pivots outside the right/left shoulder so weapons never clip the tank.
      this.weaponSocketR = null;
      this.weaponSocketL = null;
      this.fallbackWeaponPivotR = new THREE.Group();
      this.fallbackWeaponPivotL = new THREE.Group();
      const seatPos = seatAnchor ? seatAnchor.position.clone() : new THREE.Vector3(0, 1.25, 0.35);
      this.fallbackWeaponPivotR.position.set(seatPos.x + 0.72, seatPos.y + 0.36, seatPos.z + 0.14);
      this.fallbackWeaponPivotL.position.set(seatPos.x - 0.72, seatPos.y + 0.36, seatPos.z + 0.14);
      bikeClone.add(this.fallbackWeaponPivotR, this.fallbackWeaponPivotL);
    } else {
      // pit-viper & sorrry-hog mount a skinned combat rider via SkeletonUtils.clone
      this.fallbackWeaponPivotR = null;
      this.fallbackWeaponPivotL = null;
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
      // Rider stands in bike seat anchor coordinates (+Y up, -Z forward matches bike)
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
      }
      this.playClip('RideIdle', 0.01);
    }

    // Pre-clone all 6 weapons scaled slightly up for crisp chase-cam combat readability
    for (const id of ['chain', 'bat', 'crowbar', 'wrench', 'rebar', 'cone'] as const) {
      const m = cloneWeaponMesh(bank.weapons, id);
      if (m) {
        m.visible = false;
        m.scale.setScalar(1.22);
        m.rotation.set(-Math.PI * 0.34, 0, 0);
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
        ? this.weaponSocketL ?? this.fallbackWeaponPivotL
        : this.weaponSocketR ?? this.fallbackWeaponPivotR;
    if (targetParent) {
      mesh.visible = true;
      mesh.position.set(0, 0, 0);
      mesh.rotation.set(
        this.weaponSocketR ? -Math.PI * 0.42 : -Math.PI * 0.62,
        side === 'L' ? 0.28 : -0.28,
        side === 'L' ? 0.42 : -0.42,
      );
      targetParent.add(mesh);
    }
  }

  playClip(name: string, fadeSec = 0.1): void {
    if (!this.mixer || this.activeActionName === name) return;
    const next = this.actions.get(name);
    if (!next) return;
    const prev = this.actions.get(this.activeActionName);
    next.reset().setEffectiveWeight(1).fadeIn(fadeSec).play();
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
  ): void {
    if (this.wheelFL) this.wheelFL.rotation.x = wheelSpinRad;
    if (this.wheelFR) this.wheelFR.rotation.x = wheelSpinRad;
    if (this.wheelPivotFL) this.wheelPivotFL.rotation.y = steerRad;
    if (this.jawPivot) this.jawPivot.rotation.x = jawOpen01 * 0.36;
    // Pin contact shadow to road height and subtly shrink/fade during stunt jumps
    this.contactShadow.position.y = Math.max(-4, -airborneY) + 0.03;
    const airScale = Math.max(0.45, 1 - airborneY * 0.12);
    this.contactShadow.scale.set(airScale, 1, airScale);
    (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.2, 0.9 - airborneY * 0.18);

    // Select weapon hand side matching active animation clip (left socket only for SwingLeft_Light)
    const isLeftSwing = attackKind === 'light_left' || attackKind === 'heavy_left' || attackKind === 'kick_left';
    const useLeftSocket =
      attackPhase !== 'idle' &&
      (this.mixer ? attackKind === 'light_left' : isLeftSwing);
    if (this.currentWeaponId) {
      this.setWeapon(this.currentWeaponId, useLeftSocket ? 'L' : 'R');
    }

    // Drive skinned rider NLA clips when mounted
    if (this.mixer) {
      if (hitFlashTimer > 0.08) {
        this.playClip('HitReact', 0.05);
      } else if (attackPhase !== 'idle' && attackKind) {
        if (attackKind === 'kick_left' || attackKind === 'kick_right') {
          this.playClip('KickRight', 0.06);
        } else if (attackKind === 'heavy_left' || attackKind === 'heavy_right') {
          this.playClip('SwingRight_Heavy', 0.07);
        } else if (isLeftSwing) {
          this.playClip('SwingLeft_Light', 0.06);
        } else {
          this.playClip('SwingRight_Light', 0.06);
        }
      } else if (leanRad > 0.14) {
        this.playClip('LeanLeft', 0.14);
      } else if (leanRad < -0.14) {
        this.playClip('LeanRight', 0.14);
      } else {
        this.playClip('RideIdle', 0.14);
      }
      this.mixer.update(dt);
    }

    // Animate procedural weapon arc on the_pack_chopper built-in rider (clean upright ready pose off shoulder!)
    if (this.fallbackWeaponPivotR && this.fallbackWeaponPivotL) {
      const targetPivot = isLeftSwing ? this.fallbackWeaponPivotL : this.fallbackWeaponPivotR;
      const otherPivot = isLeftSwing ? this.fallbackWeaponPivotR : this.fallbackWeaponPivotL;
      otherPivot.rotation.set(0.25, 0, isLeftSwing ? -0.58 : 0.58);
      const sgn = isLeftSwing ? -1 : 1;
      if (attackPhase === 'windup') {
        targetPivot.rotation.set(1.25, sgn * -0.55, sgn * -0.82);
      } else if (attackPhase === 'active') {
        targetPivot.rotation.set(-0.98, sgn * 0.45, sgn * 1.25);
      } else if (attackPhase === 'recovery') {
        targetPivot.rotation.set(-0.18, 0, sgn * 0.52);
      } else {
        // Ready carry slung cleanly outward & angled up behind shoulder (zero tank clipping!)
        targetPivot.rotation.set(0.28, sgn * 0.16, sgn * -0.55);
      }
    }

    // Telegraph ring glow on rival heavy windups
    const haloMat = this.glowHalo.material as THREE.MeshBasicMaterial;
    if (telegraphHeavy01 > 0.01) {
      this.glowHalo.visible = true;
      haloMat.opacity = 0.25 + telegraphHeavy01 * 0.6;
      const s = 0.92 + telegraphHeavy01 * 0.35;
      this.glowHalo.scale.set(s, s, 1);
    } else {
      haloMat.opacity = 0;
      this.glowHalo.visible = false;
    }

    // Brief white/orange hit flash on cloned enemy materials
    if (this.hitEmissiveRestore.length > 0) {
      const flashing = hitFlashTimer > 0.02;
      for (const rec of this.hitEmissiveRestore) {
        if (flashing) {
          rec.mat.emissive.setHex(0xff9b38);
          rec.mat.emissiveIntensity = 0.85;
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
    this.glowHalo.geometry.dispose();
    (this.glowHalo.material as THREE.Material).dispose();
    this.contactShadow.geometry.dispose();
    (this.contactShadow.material as THREE.Material).dispose();
    for (const rec of this.hitEmissiveRestore) {
      rec.mat.dispose();
    }
  }
}
