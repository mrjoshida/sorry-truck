import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  PLANET_RADIUS,
  parallelTransportForwardInto,
  writeSurfaceQuaternion,
} from '../world/PlanetMath';
import {
  attachTrailerBehindTruck,
  createInitialTrailerHitchState,
  stepTrailerHitch,
  type TrailerHitchState,
} from '../world/TrailerHitchPhysics';

export const TRAILER_MAX_HP = 100;
export const TRAILER_HIT_IFRAME_SEC = 0.65;
export const TRAILER_DETACH_DURATION_SEC = 2.6;

export interface TrailerReplayPose {
  visible: boolean;
  pos: [number, number, number];
  forward: [number, number, number];
  wheelSpin: number;
  wreckRoll?: number;
  wreckPitch?: number;
  wreckScale?: number;
  loadVisible?: boolean;
  wreckProgress01?: number;
  wreckSideSign?: number;
}

export interface TrailerSavedVisualPose {
  visible: boolean;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  scale: THREE.Vector3;
  wheelRotX: number;
  loadVisible: boolean;
  loadPos: THREE.Vector3;
  loadRot: THREE.Euler;
  loadScale: THREE.Vector3;
  axleRearPos: THREE.Vector3;
  axleRearRot: THREE.Euler;
}

interface TrailerWreckParticles {
  emitExhaustSmoke: (pos: THREE.Vector3, up: THREE.Vector3, dark?: boolean) => void;
  emitFlame: (pos: THREE.Vector3, dir: THREE.Vector3, up: THREE.Vector3) => void;
  emitSparks: (pos: THREE.Vector3, dir: THREE.Vector3, up: THREE.Vector3, count?: number) => void;
}

function mergeNormalized(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepared = geos.map((g) => {
    const out = g.index ? g.toNonIndexed() : g;
    if (g.index) g.dispose();
    if (!out.getAttribute('normal')) out.computeVertexNormals();
    if (!out.getAttribute('uv')) {
      const count = out.getAttribute('position').count;
      out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    return out;
  });
  const merged = mergeGeometries(prepared, false);
  for (const p of prepared) p.dispose();
  if (!merged) {
    throw new Error('LoggingTrailer: failed to merge sub-geometries');
  }
  return merged;
}

function paintVerts(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  const c = new THREE.Color(hex);
  const n = g.getAttribute('position').count;
  const cols = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

function createFlannelBarkAtlas(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Top half (y=0..128): Douglas-fir bark & cut end-grain
  ctx.fillStyle = '#5c381e';
  ctx.fillRect(0, 0, size, 128);
  for (let x = 0; x < 180; x += 4) {
    const shade = (Math.sin(x * 0.35) * 0.5 + 0.5) * 28;
    ctx.fillStyle = `rgb(${Math.round(72 + shade)},${Math.round(44 + shade * 0.65)},${Math.round(22 + shade * 0.4)})`;
    ctx.fillRect(x, 0, 3, 128);
  }
  // Cut log end ring swatch
  ctx.fillStyle = '#b9884e';
  ctx.fillRect(180, 0, 76, 128);
  for (let r = 34; r > 4; r -= 5) {
    ctx.strokeStyle = r % 10 === 0 ? '#784c26' : '#d2a66d';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(218, 64, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Bottom half (y=128..256): Bold PNW red & black lumberjack buffalo plaid
  const cell = 32;
  for (let py = 0; py < 128; py += cell) {
    const by = ((py / cell) | 0) % 2 === 0;
    for (let px = 0; px < size; px += cell) {
      const bx = ((px / cell) | 0) % 2 === 0;
      if (bx && by) ctx.fillStyle = '#cf1e24';
      else if (bx || by) ctx.fillStyle = '#6c1218';
      else ctx.fillStyle = '#121014';
      ctx.fillRect(px, 128 + py, cell, cell);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function remapUvRect(
  geo: THREE.BufferGeometry,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
): THREE.BufferGeometry {
  const uv = geo.getAttribute('uv');
  if (!uv) return geo;
  for (let i = 0; i < uv.count; i++) {
    const u = ((uv.getX(i) % 1) + 1) % 1;
    const v = ((uv.getY(i) % 1) + 1) % 1;
    uv.setXY(i, u0 + u * (u1 - u0), v0 + v * (v1 - v0));
  }
  uv.needsUpdate = true;
  return geo;
}

function buildMergedAxleGeo(zOffset: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Cross axle shaft
  const shaft = new THREE.CylinderGeometry(0.11, 0.11, 2.28, 10);
  shaft.rotateZ(Math.PI / 2);
  parts.push(paintVerts(shaft, 0x262a33));

  for (const sx of [-1.06, 1.06]) {
    const tire = new THREE.CylinderGeometry(0.56, 0.56, 0.42, 16);
    tire.rotateZ(Math.PI / 2);
    tire.translate(sx, 0, 0);
    parts.push(paintVerts(tire, 0x16181e));

    const rim = new THREE.CylinderGeometry(0.32, 0.32, 0.45, 12);
    rim.rotateZ(Math.PI / 2);
    rim.translate(sx, 0, 0);
    parts.push(paintVerts(rim, 0xbec5d0));
  }
  const geo = mergeNormalized(parts);
  void zOffset;
  return geo;
}

/**
 * Articulated tandem-axle logging trailer unlocked with the 20-tree TIMBER BOSS upgrade.
 * Strictly 4 draw calls when attached (0 when detached, excluded from Layer 1 Cab Cam).
 */
export class LoggingTrailer {
  readonly group = new THREE.Group();

  private readonly chassisMesh: THREE.Mesh;
  private readonly loadMesh: THREE.Mesh;
  private readonly axleFront: THREE.Mesh;
  private readonly axleRear: THREE.Mesh;
  private readonly textures: THREE.Texture[] = [];

  private state: TrailerHitchState = createInitialTrailerHitchState();
  private attached = false;
  private hp = TRAILER_MAX_HP;
  private hitFlashTimer = 0;
  private damageIframeTimer = 0;

  // Multi-beat physical breakaway & tumble animation state (zero per-frame heap alloc)
  private wreckActive = false;
  private wreckTimer = 0;
  private wreckRoll = 0;
  private wreckPitch = 0;
  private wreckRollVel = 0;
  private wreckPitchVel = 0;
  private wreckYawVel = 0;
  private wreckAlt = 0;
  private wreckAltVel = 0;
  private wreckSideSign = 1;
  private wreckSmokeTimer = 0;
  private wreckSparkTimer = 0;
  private readonly wreckPos = new THREE.Vector3();
  private readonly wreckFwd = new THREE.Vector3();
  private readonly wreckVel = new THREE.Vector3();
  private readonly _wreckTiltEuler = new THREE.Euler();
  private readonly _wreckTiltQuat = new THREE.Quaternion();

  private readonly _pos = new THREE.Vector3();
  private readonly _fwd = new THREE.Vector3();
  private readonly _up = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _tail = new THREE.Vector3();

  constructor(private readonly scene: THREE.Scene) {
    this.group.name = 'TimberBossLoggingTrailer';
    this.group.visible = false;

    // 1. Merged steel chassis + drawbar tongue + fifth-wheel yoke + bolsters/stakes + fenders
    const chassisParts: THREE.BufferGeometry[] = [];
    // Main frame rails
    for (const sx of [-0.66, 0.66]) {
      chassisParts.push(new THREE.BoxGeometry(0.18, 0.22, 5.9).translate(sx, 0.88, 0.0));
    }
    // Crossmembers
    for (const sz of [-2.6, -1.3, 0.0, 1.3, 2.5]) {
      chassisParts.push(new THREE.BoxGeometry(1.56, 0.16, 0.18).translate(0, 0.86, sz));
    }
    // Drawbar tongue reaching forward to truck hitch pin (-Z forward in Three.js)
    chassisParts.push(new THREE.BoxGeometry(0.24, 0.20, 1.9).translate(0, 0.90, -3.15));
    chassisParts.push(new THREE.CylinderGeometry(0.26, 0.26, 0.18, 12).translate(0, 0.92, -3.32));
    // Twin heavy timber bunks & stakes
    for (const sz of [-1.45, 1.45]) {
      chassisParts.push(new THREE.BoxGeometry(2.38, 0.22, 0.24).translate(0, 1.06, sz));
      for (const sx of [-1.14, 1.14]) {
        chassisParts.push(new THREE.BoxGeometry(0.14, 1.68, 0.16).translate(sx, 1.90, sz));
      }
      // Chain binder bar across load
      chassisParts.push(new THREE.BoxGeometry(2.26, 0.06, 0.06).translate(0, 2.48, sz));
    }
    // Rear bumper bar
    chassisParts.push(new THREE.BoxGeometry(2.36, 0.22, 0.16).translate(0, 0.72, 2.94));
    // Tandem mudguards/fenders
    for (const sx of [-1.06, 1.06]) {
      chassisParts.push(new THREE.BoxGeometry(0.56, 0.10, 2.95).translate(sx, 1.18, 1.05));
    }
    const chassisGeo = mergeNormalized(chassisParts);
    const chassisMat = new THREE.MeshStandardMaterial({
      color: 0x20242c,
      metalness: 0.78,
      roughness: 0.42,
    });
    this.chassisMesh = new THREE.Mesh(chassisGeo, chassisMat);
    this.chassisMesh.name = 'Trailer_Chassis';
    this.chassisMesh.castShadow = true;
    this.chassisMesh.receiveShadow = true;

    // 2. Merged heavy timber load (6 thick logs + flannel side placards & mudflaps)
    const loadParts: THREE.BufferGeometry[] = [];
    const logSpecs: ReadonlyArray<[number, number, number, number, number]> = [
      [-0.64, 1.44, 0.0, 0.31, 5.45],
      [0.0, 1.46, 0.04, 0.34, 5.65],
      [0.64, 1.44, -0.02, 0.31, 5.38],
      [-0.33, 1.98, 0.02, 0.29, 5.48],
      [0.33, 1.98, -0.03, 0.29, 5.35],
      [0.0, 2.44, 0.0, 0.27, 5.20],
    ];
    for (const [lx, ly, lz, rad, len] of logSpecs) {
      const log = new THREE.CylinderGeometry(rad, rad * 0.96, len, 12);
      log.rotateX(Math.PI / 2);
      log.translate(lx, ly, lz);
      // CanvasTexture flips Y: top half (v in [0.52..0.98]) = bark [0..0.68], cut end = [0.72..0.98]
      remapUvRect(log, 0.02, 0.54, 0.66, 0.96);
      loadParts.push(log);
    }
    // Red/black buffalo plaid side placards + rear mudflaps (bottom half of atlas: v in [0.02..0.46])
    const flankL = remapUvRect(new THREE.BoxGeometry(0.08, 0.52, 2.75).translate(-1.21, 1.66, 0.0), 0.02, 0.02, 0.98, 0.46);
    const flankR = remapUvRect(new THREE.BoxGeometry(0.08, 0.52, 2.75).translate(1.21, 1.66, 0.0), 0.02, 0.02, 0.98, 0.46);
    const flapL = remapUvRect(new THREE.BoxGeometry(0.46, 0.50, 0.06).translate(-1.02, 0.42, 2.94), 0.02, 0.02, 0.48, 0.46);
    const flapR = remapUvRect(new THREE.BoxGeometry(0.46, 0.50, 0.06).translate(1.02, 0.42, 2.94), 0.02, 0.02, 0.48, 0.46);
    loadParts.push(flankL, flankR, flapL, flapR);

    const loadGeo = mergeNormalized(loadParts);
    const atlasTex = createFlannelBarkAtlas();
    if (atlasTex) this.textures.push(atlasTex);
    const loadMat = new THREE.MeshStandardMaterial({
      color: atlasTex ? 0xffffff : 0x6b4423,
      map: atlasTex ?? undefined,
      roughness: 0.84,
      metalness: 0.06,
    });
    this.loadMesh = new THREE.Mesh(loadGeo, loadMat);
    this.loadMesh.name = 'Trailer_TimberLoad';
    this.loadMesh.castShadow = true;
    this.loadMesh.receiveShadow = true;

    // 3 & 4. Merged tandem axles grounded strictly at y = 0 (radius 0.56 -> center y = 0.56)
    const axleMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.35,
    });
    this.axleFront = new THREE.Mesh(buildMergedAxleGeo(0.45), axleMat);
    this.axleFront.name = 'Trailer_AxleFront';
    this.axleFront.position.set(0, 0.56, 0.45);
    this.axleFront.castShadow = true;
    this.axleFront.receiveShadow = false;

    this.axleRear = new THREE.Mesh(buildMergedAxleGeo(1.75), axleMat);
    this.axleRear.name = 'Trailer_AxleRear';
    this.axleRear.position.set(0, 0.56, 1.75);
    this.axleRear.castShadow = true;
    this.axleRear.receiveShadow = false;

    this.group.add(this.chassisMesh, this.loadMesh, this.axleFront, this.axleRear);
    this.scene.add(this.group);
  }

  private resetChildTransforms(): void {
    this.group.scale.set(1, 1, 1);
    this.loadMesh.visible = true;
    this.loadMesh.position.set(0, 0, 0);
    this.loadMesh.rotation.set(0, 0, 0);
    this.loadMesh.scale.set(1, 1, 1);
    this.axleFront.position.set(0, 0.56, 0.45);
    this.axleFront.rotation.set(0, 0, 0);
    this.axleRear.position.set(0, 0.56, 1.75);
    this.axleRear.rotation.set(0, 0, 0);
  }

  isAttached(): boolean {
    return this.attached;
  }

  isWreckAnimating(): boolean {
    return this.wreckActive;
  }

  setAttached(
    attached: boolean,
    truckPos?: THREE.Vector3,
    truckForward?: THREE.Vector3,
    truckAltitude = 0,
  ): void {
    const wasAttached = this.attached;
    this.attached = attached;
    if (attached) {
      this.group.visible = true;
      if (!wasAttached && truckPos && truckForward) {
        if (this.hp <= 0 || this.wreckActive) {
          this.hp = TRAILER_MAX_HP;
          this.hitFlashTimer = 0;
          this.damageIframeTimer = 0;
          const mat = this.chassisMesh.material as THREE.MeshStandardMaterial;
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
        }
        this.wreckActive = false;
        this.wreckTimer = 0;
        this.resetChildTransforms();
        this.state = attachTrailerBehindTruck(
          [truckPos.x, truckPos.y, truckPos.z],
          [truckForward.x, truckForward.y, truckForward.z],
          truckAltitude,
        );
        this.syncTransform();
      }
      return;
    }
    this.wreckActive = false;
    this.wreckTimer = 0;
    this.group.visible = false;
    this.resetChildTransforms();
    this.hitFlashTimer = 0;
    const mat = this.chassisMesh.material as THREE.MeshStandardMaterial;
    mat.emissive.setHex(0x000000);
    mat.emissiveIntensity = 0;
  }

  /**
   * Uncouple the trailer dramatically into a physical breakaway tumble with bouncing,
   * side-roll, shearing rear axle, shedding timber load, sparks, and scorched fade-out.
   */
  triggerDetachWreck(truckVel: THREE.Vector3): void {
    this.wreckPos.set(
      this.state.trailerPos[0],
      this.state.trailerPos[1],
      this.state.trailerPos[2],
    );
    this.wreckFwd.set(
      this.state.trailerForward[0],
      this.state.trailerForward[1],
      this.state.trailerForward[2],
    );
    if (this.wreckPos.lengthSq() < 1e-4) {
      this.wreckPos.set(0, PLANET_RADIUS, 0);
    }
    this._up.copy(this.wreckPos).normalize();
    if (this.wreckFwd.lengthSq() < 1e-4) {
      this.wreckFwd.set(0, 0, 1);
    }
    parallelTransportForwardInto(this.wreckFwd, this._up, this.wreckFwd);
    this._right.crossVectors(this.wreckFwd, this._up);
    if (this._right.lengthSq() < 1e-4) this._right.set(1, 0, 0);
    else this._right.normalize();

    this.wreckSideSign = this.state.jackknifeAngleRad < -0.05 ? -1 : 1;
    this.wreckAlt = Math.max(0.15, this.state.trailerAlt);
    this.wreckAltVel = 9.2;
    this.wreckVel
      .copy(truckVel)
      .multiplyScalar(0.88)
      .addScaledVector(this._right, this.wreckSideSign * 11.5);
    this.wreckVel.addScaledVector(this._up, -this.wreckVel.dot(this._up));

    this.wreckYawVel = this.wreckSideSign * 2.6;
    this.wreckRoll = 0;
    this.wreckRollVel = this.wreckSideSign * 3.1;
    this.wreckPitch = -0.08;
    this.wreckPitchVel = -1.6;
    this.wreckSmokeTimer = 0;
    this.wreckSparkTimer = 0;
    this.wreckTimer = 0;
    this.attached = false;
    this.wreckActive = true;
    this.hitFlashTimer = 0;
    this.resetChildTransforms();
    this.group.visible = true;

    const mat = this.chassisMesh.material as THREE.MeshStandardMaterial;
    mat.emissive.setHex(0xff5512);
    mat.emissiveIntensity = 0.85;
  }

  updateWreck(dt: number, particles?: TrailerWreckParticles): void {
    if (!this.wreckActive) return;
    const safeDt = Math.min(0.05, Math.max(0, dt));
    this.wreckTimer += safeDt;
    if (this.wreckTimer >= TRAILER_DETACH_DURATION_SEC) {
      this.wreckActive = false;
      this.group.visible = false;
      this.resetChildTransforms();
      const mat = this.chassisMesh.material as THREE.MeshStandardMaterial;
      mat.emissive.setHex(0x000000);
      mat.emissiveIntensity = 0;
      return;
    }

    // 1. Vertical gravity bounce on the R=110m surface
    this.wreckAltVel -= 22.5 * safeDt;
    this.wreckAlt += this.wreckAltVel * safeDt;
    this._up.copy(this.wreckPos).normalize();
    if (this.wreckAlt <= 0) {
      this.wreckAlt = 0;
      if (this.wreckAltVel < -2.2) {
        this.wreckAltVel = -this.wreckAltVel * 0.36;
        this.wreckVel.multiplyScalar(0.82);
        this.wreckYawVel *= 0.78;
        this._tail.copy(this.wreckPos).addScaledVector(this._up, 0.35);
        this._right.copy(this.wreckFwd).negate();
        particles?.emitSparks(this._tail, this._right, this._up, 12);
      } else {
        this.wreckAltVel = 0;
      }
    }

    // 2. Spherical tangent skid & jackknife spin
    this.wreckVel.multiplyScalar(Math.exp(-1.25 * safeDt));
    this.wreckPos.addScaledVector(this.wreckVel, safeDt);
    this.wreckPos.normalize().multiplyScalar(PLANET_RADIUS + this.wreckAlt);
    this._up.copy(this.wreckPos).normalize();
    this.wreckFwd.applyAxisAngle(this._up, this.wreckYawVel * safeDt);
    parallelTransportForwardInto(this.wreckFwd, this._up, this.wreckFwd);
    this.wreckVel.addScaledVector(this._up, -this.wreckVel.dot(this._up));
    this.wreckYawVel *= Math.exp(-1.5 * safeDt);

    // 3. Roll onto side flank with nose-down snapped drawbar pitch
    const targetRoll = this.wreckSideSign * 1.48;
    const rollPull = (targetRoll - this.wreckRoll) * 6.5;
    this.wreckRollVel = (this.wreckRollVel + rollPull * safeDt) * Math.exp(-3.4 * safeDt);
    this.wreckRoll += this.wreckRollVel * safeDt;
    const targetPitch = -0.18;
    const pitchPull = (targetPitch - this.wreckPitch) * 6.0;
    this.wreckPitchVel = (this.wreckPitchVel + pitchPull * safeDt) * Math.exp(-3.8 * safeDt);
    this.wreckPitch += this.wreckPitchVel * safeDt;

    // 4. Staged breakaway details: timber load flies clear (0..0.65s), rear axle shears, smooth fade (2.0..2.6s)
    if (this.wreckTimer < 0.65) {
      const lt = this.wreckTimer / 0.65;
      this.loadMesh.visible = true;
      this.loadMesh.position.set(this.wreckSideSign * lt * 1.6, lt * 1.85, lt * 0.45);
      this.loadMesh.rotation.set(lt * 0.25, 0, -this.wreckSideSign * lt * 1.1);
      const lScale = Math.max(0.05, 1 - lt * 0.95);
      this.loadMesh.scale.setScalar(lScale);
    } else {
      this.loadMesh.visible = false;
    }

    const axleShift = Math.min(0.65, this.wreckTimer * 0.55);
    this.axleRear.position.set(0, 0.56, 1.75 + axleShift);
    this.axleRear.rotation.z = this.wreckSideSign * Math.min(0.32, this.wreckTimer * 0.35);
    const axleSpin = safeDt * 12 * Math.exp(-1.2 * this.wreckTimer);
    this.axleFront.rotation.x -= axleSpin;
    this.axleRear.rotation.x -= axleSpin * 0.8;

    const fadeStart = 2.0;
    if (this.wreckTimer > fadeStart) {
      const ft = (this.wreckTimer - fadeStart) / (TRAILER_DETACH_DURATION_SEC - fadeStart);
      this.group.scale.setScalar(Math.max(0.02, 1 - ft * 0.98));
    } else {
      this.group.scale.set(1, 1, 1);
    }

    // 5. Cool down scorched chassis glow
    const mat = this.chassisMesh.material as THREE.MeshStandardMaterial;
    if (this.wreckTimer < 0.8) {
      mat.emissive.setHex(0xff5512);
      mat.emissiveIntensity = 0.85 * (1 - this.wreckTimer / 0.8);
    } else {
      mat.emissive.setHex(0x000000);
      mat.emissiveIntensity = 0;
    }

    // 6. Smoke, flame licks & ground scrape sparks
    if (particles && this.wreckTimer < 2.0) {
      this.wreckSmokeTimer += safeDt;
      if (this.wreckSmokeTimer >= 0.14) {
        this.wreckSmokeTimer = 0;
        this._tail.copy(this.wreckPos).addScaledVector(this._up, 1.25);
        particles.emitExhaustSmoke(this._tail, this._up, true);
        if (this.wreckTimer < 1.35) {
          this._right.copy(this.wreckFwd).negate();
          particles.emitFlame(this._tail, this._right, this._up);
        }
      }
    }
    if (particles && this.wreckAlt < 0.35 && this.wreckVel.lengthSq() > 16) {
      this.wreckSparkTimer += safeDt;
      if (this.wreckSparkTimer >= 0.1) {
        this.wreckSparkTimer = 0;
        this._tail.copy(this.wreckPos).addScaledVector(this._up, 0.25);
        this._right.copy(this.wreckVel).negate();
        particles.emitSparks(this._tail, this._right, this._up, 5);
      }
    }

    // 7. Sync world transform
    this.group.position.copy(this.wreckPos);
    writeSurfaceQuaternion(this.wreckPos, this.wreckFwd, this.group.quaternion);
    this._wreckTiltEuler.set(this.wreckPitch, 0, this.wreckRoll);
    this._wreckTiltQuat.setFromEuler(this._wreckTiltEuler);
    this.group.quaternion.multiply(this._wreckTiltQuat);
  }

  repairFull(): void {
    this.hp = TRAILER_MAX_HP;
    this.hitFlashTimer = 0;
    this.damageIframeTimer = 0;
    const mat = this.chassisMesh.material as THREE.MeshStandardMaterial;
    mat.emissive.setHex(0x000000);
    mat.emissiveIntensity = 0;
  }

  getHealth(): number {
    return this.hp;
  }

  getHealth01(): number {
    return this.hp / TRAILER_MAX_HP;
  }

  applyDamage(amount: number, bypassIframes = false): boolean {
    if (!this.attached || !Number.isFinite(amount) || amount <= 0) return false;
    if (!bypassIframes && this.damageIframeTimer > 0) return false;
    this.hp = Math.max(0, this.hp - amount);
    if (!bypassIframes) {
      this.damageIframeTimer = TRAILER_HIT_IFRAME_SEC;
    }
    this.hitFlashTimer = 0.22;
    const mat = this.chassisMesh.material as THREE.MeshStandardMaterial;
    mat.emissive.setHex(0xff4500);
    mat.emissiveIntensity = 0.65;
    return this.hp <= 0;
  }

  reset(): void {
    this.attached = false;
    this.wreckActive = false;
    this.wreckTimer = 0;
    this.hp = TRAILER_MAX_HP;
    this.hitFlashTimer = 0;
    this.damageIframeTimer = 0;
    this.group.visible = false;
    this.resetChildTransforms();
    this.state = createInitialTrailerHitchState();
    const mat = this.chassisMesh.material as THREE.MeshStandardMaterial;
    mat.emissive.setHex(0x000000);
    mat.emissiveIntensity = 0;
  }

  update(
    dt: number,
    truckPos: THREE.Vector3,
    truckForward: THREE.Vector3,
    truckVel: THREE.Vector3,
    truckAltitude: number,
    isDrifting: boolean,
    steerInput: number,
  ): TrailerHitchState {
    if (!this.attached) return this.state;

    if (this.damageIframeTimer > 0) {
      this.damageIframeTimer = Math.max(0, this.damageIframeTimer - dt);
    }

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
      const mat = this.chassisMesh.material as THREE.MeshStandardMaterial;
      if (this.hitFlashTimer <= 0) {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      } else {
        mat.emissive.setHex(0xff4500);
        mat.emissiveIntensity = 0.65 * (this.hitFlashTimer / 0.22);
      }
    }

    this._up.copy(truckPos).normalize();
    this._right.crossVectors(truckForward, this._up).normalize();
    const latVel = truckVel.dot(this._right);

    this.state = stepTrailerHitch(this.state, {
      dt,
      truckPos: [truckPos.x, truckPos.y, truckPos.z],
      truckForward: [truckForward.x, truckForward.y, truckForward.z],
      truckSpeed: truckVel.length(),
      truckLateralVel: latVel,
      truckAltitude,
      isDrifting,
      steerInput,
    });
    this.syncTransform();
    return this.state;
  }

  private syncTransform(): void {
    this._pos.set(this.state.trailerPos[0], this.state.trailerPos[1], this.state.trailerPos[2]);
    this._fwd.set(
      this.state.trailerForward[0],
      this.state.trailerForward[1],
      this.state.trailerForward[2],
    );
    this.group.position.copy(this._pos);
    writeSurfaceQuaternion(this._pos, this._fwd, this.group.quaternion);
    this.axleFront.rotation.x = -this.state.wheelSpin;
    this.axleRear.rotation.x = -this.state.wheelSpin;
  }

  getCenterPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.state.trailerPos[0], this.state.trailerPos[1], this.state.trailerPos[2]);
  }

  getTailPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(
      this.state.trailerTailPos[0],
      this.state.trailerTailPos[1],
      this.state.trailerTailPos[2],
    );
  }

  getForward(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(
      this.state.trailerForward[0],
      this.state.trailerForward[1],
      this.state.trailerForward[2],
    );
  }

  getState(): TrailerHitchState & {
    attached: boolean;
    wreckActive: boolean;
    wreckProgress01: number;
    drawCalls: number;
    hp: number;
    maxHp: number;
  } {
    return {
      ...this.state,
      attached: this.attached,
      wreckActive: this.wreckActive,
      wreckProgress01: this.wreckActive
        ? Math.min(1, this.wreckTimer / TRAILER_DETACH_DURATION_SEC)
        : 0,
      drawCalls: this.getDrawCallCount(),
      hp: this.hp,
      maxHp: TRAILER_MAX_HP,
    };
  }

  getDrawCallCount(): number {
    if (!this.attached && !this.wreckActive) return 0;
    return this.loadMesh.visible ? 4 : 3;
  }

  captureReplayPose(): TrailerReplayPose {
    if (this.wreckActive) {
      return {
        visible: this.group.visible,
        pos: [this.wreckPos.x, this.wreckPos.y, this.wreckPos.z],
        forward: [this.wreckFwd.x, this.wreckFwd.y, this.wreckFwd.z],
        wheelSpin: this.state.wheelSpin,
        wreckRoll: this.wreckRoll,
        wreckPitch: this.wreckPitch,
        wreckScale: this.group.scale.x,
        loadVisible: this.loadMesh.visible,
        wreckProgress01: Math.min(1, this.wreckTimer / TRAILER_DETACH_DURATION_SEC),
        wreckSideSign: this.wreckSideSign,
      };
    }
    return {
      visible: this.attached && this.group.visible,
      pos: [this.state.trailerPos[0], this.state.trailerPos[1], this.state.trailerPos[2]],
      forward: [
        this.state.trailerForward[0],
        this.state.trailerForward[1],
        this.state.trailerForward[2],
      ],
      wheelSpin: this.state.wheelSpin,
    };
  }

  saveVisualPose(): TrailerSavedVisualPose {
    return {
      visible: this.group.visible,
      pos: this.group.position.clone(),
      quat: this.group.quaternion.clone(),
      scale: this.group.scale.clone(),
      wheelRotX: this.axleFront.rotation.x,
      loadVisible: this.loadMesh.visible,
      loadPos: this.loadMesh.position.clone(),
      loadRot: this.loadMesh.rotation.clone(),
      loadScale: this.loadMesh.scale.clone(),
      axleRearPos: this.axleRear.position.clone(),
      axleRearRot: this.axleRear.rotation.clone(),
    };
  }

  applyReplayPose(pose?: TrailerReplayPose): void {
    if (!pose || !pose.visible) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    this._pos.set(pose.pos[0], pose.pos[1], pose.pos[2]);
    this._fwd.set(pose.forward[0], pose.forward[1], pose.forward[2]);
    this.group.position.copy(this._pos);
    writeSurfaceQuaternion(this._pos, this._fwd, this.group.quaternion);
    if (pose.wreckRoll !== undefined || pose.wreckPitch !== undefined) {
      this._wreckTiltEuler.set(pose.wreckPitch ?? 0, 0, pose.wreckRoll ?? 0);
      this._wreckTiltQuat.setFromEuler(this._wreckTiltEuler);
      this.group.quaternion.multiply(this._wreckTiltQuat);
    }
    this.group.scale.setScalar(pose.wreckScale ?? 1);
    if (pose.wreckProgress01 !== undefined && pose.wreckProgress01 > 0) {
      const tSec = pose.wreckProgress01 * TRAILER_DETACH_DURATION_SEC;
      const side = pose.wreckSideSign ?? 1;
      if (tSec < 0.65) {
        const lt = tSec / 0.65;
        this.loadMesh.visible = pose.loadVisible ?? true;
        this.loadMesh.position.set(side * lt * 1.6, lt * 1.85, lt * 0.45);
        this.loadMesh.rotation.set(lt * 0.25, 0, -side * lt * 1.1);
        this.loadMesh.scale.setScalar(Math.max(0.05, 1 - lt * 0.95));
      } else {
        this.loadMesh.visible = false;
      }
      this.axleRear.position.set(0, 0.56, 1.75 + Math.min(0.65, tSec * 0.55));
      this.axleRear.rotation.z = side * Math.min(0.32, tSec * 0.35);
    } else {
      this.loadMesh.visible = pose.loadVisible ?? true;
      this.loadMesh.position.set(0, 0, 0);
      this.loadMesh.rotation.set(0, 0, 0);
      this.loadMesh.scale.set(1, 1, 1);
      this.axleRear.position.set(0, 0.56, 1.75);
      this.axleRear.rotation.set(0, 0, 0);
    }
    this.axleFront.rotation.x = -pose.wheelSpin;
    this.axleRear.rotation.x = -pose.wheelSpin;
  }

  restoreVisualPose(saved: TrailerSavedVisualPose): void {
    this.group.visible = saved.visible;
    this.group.position.copy(saved.pos);
    this.group.quaternion.copy(saved.quat);
    this.group.scale.copy(saved.scale);
    this.axleFront.rotation.x = saved.wheelRotX;
    this.loadMesh.visible = saved.loadVisible;
    this.loadMesh.position.copy(saved.loadPos);
    this.loadMesh.rotation.copy(saved.loadRot);
    this.loadMesh.scale.copy(saved.loadScale);
    this.axleRear.position.copy(saved.axleRearPos);
    this.axleRear.rotation.copy(saved.axleRearRot);
  }

  dispose(): void {
    this.scene.remove(this.group);
    this.chassisMesh.geometry.dispose();
    (this.chassisMesh.material as THREE.Material).dispose();
    this.loadMesh.geometry.dispose();
    (this.loadMesh.material as THREE.Material).dispose();
    this.axleFront.geometry.dispose();
    this.axleRear.geometry.dispose();
    (this.axleFront.material as THREE.Material).dispose();
    for (const tex of this.textures) tex.dispose();
    this.textures.length = 0;
  }
}
