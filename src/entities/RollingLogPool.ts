import * as THREE from 'three';
import { PLANET_GRAVITY, PLANET_RADIUS } from '../world/PlanetMath';

interface ActiveLog {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rotAxis: THREE.Vector3;
  quat: THREE.Quaternion;
  spinRate: number;
  baseScale: number;
  age: number;
  maxAge: number;
}

export const MAX_ROLLING_LOGS = 10;
export const LOG_DROP_COOLDOWN_S = 1.6;
export const LOG_HIT_RADIUS_M = 2.95;

/**
 * Single-draw-call pooled InstancedMesh of Douglas-fir timber logs dropped behind
 * the truck when drifting in TIMBER HAULER job form.
 */
export class RollingLogPool {
  private mesh: THREE.InstancedMesh;
  private readonly logs: ActiveLog[] = [];
  private nextSlot = 0;
  private cooldown = 0;

  private readonly _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly _mat = new THREE.Matrix4();
  private readonly _scale = new THREE.Vector3(1, 1, 1);
  private readonly _up = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _spinQ = new THREE.Quaternion();

  constructor(private readonly scene: THREE.Scene) {
    const geo = new THREE.CylinderGeometry(0.24, 0.24, 2.05, 10);
    geo.rotateZ(Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x6b4423,
      roughness: 0.88,
      metalness: 0.04,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_ROLLING_LOGS);
    this.mesh.name = 'RollingTimberLogs';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_ROLLING_LOGS; i++) {
      this.mesh.setMatrixAt(i, this._zeroMat);
      this.logs.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rotAxis: new THREE.Vector3(1, 0, 0),
        quat: new THREE.Quaternion(),
        spinRate: 0,
        baseScale: 1,
        age: 0,
        maxAge: 5.5,
      });
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.mesh);
  }

  setTemplate(geometry: THREE.BufferGeometry, material: THREE.Material): void {
    const next = new THREE.InstancedMesh(geometry, material, MAX_ROLLING_LOGS);
    next.name = 'RollingTimberLogs';
    next.frustumCulled = false;
    next.castShadow = false;
    next.receiveShadow = false;
    next.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_ROLLING_LOGS; i++) {
      next.setMatrixAt(i, this._zeroMat);
    }
    next.instanceMatrix.needsUpdate = true;
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    if (this.mesh.material instanceof THREE.Material) this.mesh.material.dispose();
    this.mesh = next;
    this.scene.add(this.mesh);
  }

  getVisible(): boolean {
    return this.mesh.visible;
  }

  setVisible(visible: boolean): void {
    this.mesh.visible = visible;
  }

  reset(): void {
    this.cooldown = 0;
    for (let i = 0; i < this.logs.length; i++) {
      this.logs[i].active = false;
      this.mesh.setMatrixAt(i, this._zeroMat);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dropLog(
    truckPos: THREE.Vector3,
    truckFwd: THREE.Vector3,
    truckVel: THREE.Vector3,
    force = false,
  ): boolean {
    if (!force && this.cooldown > 0) return false;
    this.cooldown = LOG_DROP_COOLDOWN_S;
    this._up.copy(truckPos).normalize();
    const origin = truckPos
      .clone()
      .addScaledVector(truckFwd, -3.5)
      .addScaledVector(this._up, 1.35);
    return this.spawnLogAt(origin, truckFwd, truckVel, 1.0);
  }

  /** Shed heavy timber logs from a specific world point (e.g., swinging Timber Boss trailer tail). */
  dropLogFromPoint(
    origin: THREE.Vector3,
    forwardDir: THREE.Vector3,
    inheritVel: THREE.Vector3,
    force = false,
    scale = 1.22,
  ): boolean {
    if (!force && this.cooldown > 0) return false;
    this.cooldown = LOG_DROP_COOLDOWN_S * 0.72;
    return this.spawnLogAt(origin, forwardDir, inheritVel, scale);
  }

  private spawnLogAt(
    origin: THREE.Vector3,
    forwardDir: THREE.Vector3,
    inheritVel: THREE.Vector3,
    baseScale: number,
  ): boolean {
    const slot = this.logs[this.nextSlot];
    this.nextSlot = (this.nextSlot + 1) % this.logs.length;

    this._up.copy(origin).normalize();
    this._right.crossVectors(forwardDir, this._up).normalize();
    slot.active = true;
    slot.age = 0;
    slot.maxAge = 5.5;
    slot.baseScale = Math.max(0.6, Math.min(1.6, baseScale));
    slot.pos.copy(origin);
    slot.vel
      .copy(forwardDir)
      .multiplyScalar(-Math.max(8, inheritVel.length() * 0.35))
      .addScaledVector(this._right, (Math.random() - 0.5) * 7.5)
      .addScaledVector(this._up, 4.4);
    slot.rotAxis.copy(this._right);
    const basis = new THREE.Matrix4().makeBasis(this._right, this._up, forwardDir.clone().negate());
    slot.quat.setFromRotationMatrix(basis);
    slot.spinRate = 9.0 + Math.random() * 4.0;
    return true;
  }

  getActivePositions(): THREE.Vector3[] {
    const out: THREE.Vector3[] = [];
    for (const l of this.logs) {
      if (l.active) out.push(l.pos);
    }
    return out;
  }

  getDrawCallCount(): number {
    return 1;
  }

  update(dt: number, onCheckHitPolice?: (pos: THREE.Vector3) => boolean): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - safeDt);

    let dirty = false;
    for (let i = 0; i < this.logs.length; i++) {
      const l = this.logs[i];
      if (!l.active) continue;
      dirty = true;
      l.age += safeDt;
      if (l.age >= l.maxAge) {
        l.active = false;
        this.mesh.setMatrixAt(i, this._zeroMat);
        continue;
      }

      this._up.copy(l.pos).normalize();
      l.vel.addScaledVector(this._up, -PLANET_GRAVITY * 0.85 * safeDt);
      l.pos.addScaledVector(l.vel, safeDt);
      const len = l.pos.length();
      const groundR = PLANET_RADIUS + 0.25;
      if (len < groundR && len > 1e-3) {
        l.pos.multiplyScalar(groundR / len);
        const vn = l.vel.dot(this._up);
        if (vn < 0) {
          l.vel.addScaledVector(this._up, -vn * 1.45);
          l.vel.multiplyScalar(0.84);
        }
      }

      this._spinQ.setFromAxisAngle(l.rotAxis, l.spinRate * safeDt);
      l.quat.premultiply(this._spinQ).normalize();
      const shrink = l.age > l.maxAge - 0.6 ? Math.max(0.05, (l.maxAge - l.age) / 0.6) : 1.0;
      this._scale.setScalar(shrink * l.baseScale);
      this._mat.compose(l.pos, l.quat, this._scale);
      this.mesh.setMatrixAt(i, this._mat);

      if (onCheckHitPolice && onCheckHitPolice(l.pos)) {
        // Bounce the log dramatically off the wrecked cruiser
        l.vel.addScaledVector(this._up, 6.5);
      }
    }

    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
