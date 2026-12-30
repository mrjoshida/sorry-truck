import * as THREE from 'three';
import { PLANET_GRAVITY, PLANET_RADIUS } from './PlanetMath';

export interface DebrisBurstOptions {
  palette?: readonly number[];
  speedMin?: number;
  speedMax?: number;
  scaleMin?: number;
  scaleMax?: number;
  lifeMin?: number;
  lifeMax?: number;
  inheritVel?: THREE.Vector3;
}

interface DebrisChunk {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  angVel: THREE.Vector3;
  scale: THREE.Vector3;
  age: number;
  life: number;
  bounced: boolean;
}

const DEFAULT_PALETTE = [0xd9d2c5, 0x8d5b3e, 0x475569, 0xfacc15];
const POOL_SIZE = 180;
const FADE_SEC = 0.45;

/**
 * Single-draw-call pooled 3D tumbling debris chunks under Small Earth spherical
 * gravity. Zero per-frame heap allocations; hides the InstancedMesh when idle.
 */
export class BreakableDebrisPool {
  readonly mesh: THREE.InstancedMesh;
  private readonly chunks: DebrisChunk[] = [];
  private cursor = 0;
  private activeCount = 0;
  private colorsDirty = false;

  private readonly _up = new THREE.Vector3();
  private readonly _tangentA = new THREE.Vector3();
  private readonly _tangentB = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _curScale = new THREE.Vector3();
  private readonly _mat = new THREE.Matrix4();
  private readonly _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly _color = new THREE.Color();

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.14,
      flatShading: true,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, POOL_SIZE);
    this.mesh.name = 'BreakableDebrisPool';
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;

    for (let i = 0; i < POOL_SIZE; i++) {
      this.chunks.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
        scale: new THREE.Vector3(1, 1, 1),
        age: 0,
        life: 1,
        bounced: false,
      });
      this.mesh.setMatrixAt(i, this._zeroMat);
      this.mesh.setColorAt(i, this._color.setHex(DEFAULT_PALETTE[0]));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    scene.add(this.mesh);
  }

  burst(
    origin: THREE.Vector3,
    up: THREE.Vector3,
    count: number,
    opts?: DebrisBurstOptions,
  ): void {
    const n = Math.max(0, Math.min(POOL_SIZE, Math.floor(count)));
    if (n === 0) return;

    const palette = opts?.palette && opts.palette.length > 0 ? opts.palette : DEFAULT_PALETTE;
    const speedMin = opts?.speedMin ?? 8.0;
    const speedMax = opts?.speedMax ?? 22.0;
    const scaleMin = opts?.scaleMin ?? 0.24;
    const scaleMax = opts?.scaleMax ?? 0.78;
    const lifeMin = opts?.lifeMin ?? 1.5;
    const lifeMax = opts?.lifeMax ?? 2.4;

    this._up.copy(up);
    if (this._up.lengthSq() < 1e-6) this._up.set(0, 1, 0);
    else this._up.normalize();

    if (Math.abs(this._up.y) < 0.9) this._tangentA.set(0, 1, 0).cross(this._up);
    else this._tangentA.set(1, 0, 0).cross(this._up);
    this._tangentA.normalize();
    this._tangentB.crossVectors(this._up, this._tangentA).normalize();

    for (let i = 0; i < n; i++) {
      const idx = this.cursor;
      this.cursor = (this.cursor + 1) % POOL_SIZE;
      const c = this.chunks[idx];
      if (!c.active) {
        c.active = true;
        this.activeCount++;
      }

      const angle = Math.random() * Math.PI * 2;
      const horizSpeed = speedMin + Math.random() * (speedMax - speedMin);
      const upSpeed = 6.5 + Math.random() * 14.0;
      const spread = 0.25 + Math.random() * 1.1;

      c.pos
        .copy(origin)
        .addScaledVector(this._tangentA, Math.cos(angle) * spread)
        .addScaledVector(this._tangentB, Math.sin(angle) * spread)
        .addScaledVector(this._up, 0.25 + Math.random() * 0.95);

      c.vel
        .set(0, 0, 0)
        .addScaledVector(this._tangentA, Math.cos(angle) * horizSpeed)
        .addScaledVector(this._tangentB, Math.sin(angle) * horizSpeed)
        .addScaledVector(this._up, upSpeed);
      if (opts?.inheritVel) {
        c.vel.addScaledVector(opts.inheritVel, 0.35);
      }

      c.rot.set(
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
      );
      c.angVel.set(
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16,
      );

      const base = scaleMin + Math.random() * (scaleMax - scaleMin);
      c.scale.set(
        base * (0.65 + Math.random() * 0.9),
        base * (0.35 + Math.random() * 0.8),
        base * (0.65 + Math.random() * 1.1),
      );
      c.age = 0;
      c.life = lifeMin + Math.random() * (lifeMax - lifeMin);
      c.bounced = false;

      const hex = palette[i % palette.length];
      this._color.setHex(hex);
      this.mesh.setColorAt(idx, this._color);
      this.colorsDirty = true;
    }

    this.mesh.visible = this.activeCount > 0;
  }

  update(dt: number): void {
    if (this.activeCount <= 0) {
      if (this.mesh.visible) this.mesh.visible = false;
      return;
    }

    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    const gravMag = PLANET_GRAVITY * 0.85;
    let dirty = false;

    for (let i = 0; i < POOL_SIZE; i++) {
      const c = this.chunks[i];
      if (!c.active) continue;

      c.age += safeDt;
      if (c.age >= c.life) {
        c.active = false;
        this.activeCount = Math.max(0, this.activeCount - 1);
        this.mesh.setMatrixAt(i, this._zeroMat);
        dirty = true;
        continue;
      }

      const len = c.pos.length();
      if (len > 1e-4) {
        this._up.copy(c.pos).divideScalar(len);
      } else {
        this._up.set(0, 1, 0);
      }

      c.vel.addScaledVector(this._up, -gravMag * safeDt);
      c.pos.addScaledVector(c.vel, safeDt);

      const newLen = c.pos.length();
      const floorR = PLANET_RADIUS + 0.18;
      if (newLen < floorR) {
        if (newLen > 1e-4) c.pos.multiplyScalar(floorR / newLen);
        const vn = c.vel.dot(this._up);
        if (vn < 0) {
          const bounce = c.bounced ? 0.18 : 0.42;
          c.vel.addScaledVector(this._up, -(1 + bounce) * vn);
          c.vel.multiplyScalar(c.bounced ? 0.65 : 0.82);
          c.angVel.multiplyScalar(0.68);
          c.bounced = true;
        }
      }

      c.rot.x += c.angVel.x * safeDt;
      c.rot.y += c.angVel.y * safeDt;
      c.rot.z += c.angVel.z * safeDt;

      const rem = c.life - c.age;
      const shrink = rem < FADE_SEC ? Math.max(0.001, rem / FADE_SEC) : 1.0;
      this._curScale.copy(c.scale).multiplyScalar(shrink);
      this._quat.setFromEuler(c.rot);
      this._mat.compose(c.pos, this._quat, this._curScale);
      this.mesh.setMatrixAt(i, this._mat);
      dirty = true;
    }

    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
    if (this.colorsDirty && this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
      this.colorsDirty = false;
    }
    this.mesh.visible = this.activeCount > 0;
  }

  reset(): void {
    for (let i = 0; i < POOL_SIZE; i++) {
      this.chunks[i].active = false;
      this.mesh.setMatrixAt(i, this._zeroMat);
    }
    this.cursor = 0;
    this.activeCount = 0;
    this.colorsDirty = false;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = false;
  }

  getActiveCount(): number {
    return this.activeCount;
  }

  getDrawCallCount(): number {
    return this.mesh.visible ? 1 : 0;
  }
}
