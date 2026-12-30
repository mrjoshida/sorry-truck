import * as THREE from 'three';

interface ParticleSlot {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  size: number;
  gravity: number;
  color: THREE.Color;
}

const MAX_PARTICLES = 256;
const MAX_SMOKE = 48;

/**
 * Flat-world (+Y up) instanced spark, exhaust, dust, and impact burst pool.
 * Renders sparks in 1 additive draw call and optional normal-blended smoke puffs in 1 draw call.
 */
export class FlatParticles {
  public readonly mesh: THREE.InstancedMesh;
  public readonly smokeMesh: THREE.InstancedMesh;
  private readonly slots: ParticleSlot[] = [];
  private readonly smokeSlots: ParticleSlot[] = [];
  private cursor = 0;
  private smokeCursor = 0;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpHot = new THREE.Color(0xfff1cc);
  private readonly tmpLook = new THREE.Vector3();

  constructor() {
    const geom = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.80,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.InstancedMesh(geom, mat, MAX_PARTICLES);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const smokeGeom = new THREE.DodecahedronGeometry(0.5, 0);
    const smokeMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.smokeMesh = new THREE.InstancedMesh(smokeGeom, smokeMat, MAX_SMOKE);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.smokeMesh.visible = false;

    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.slots.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.5,
        size: 0.1,
        gravity: 18,
        color: new THREE.Color(0xffffff),
      });
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, this.tmpColor.setHex(0xffffff));
    }
    for (let i = 0; i < MAX_SMOKE; i++) {
      this.smokeSlots.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.7,
        size: 0.25,
        gravity: -2.2,
        color: new THREE.Color(0x2a2d32),
      });
      this.smokeMesh.setMatrixAt(i, this.dummy.matrix);
      this.smokeMesh.setColorAt(i, this.tmpColor.setHex(0x2a2d32));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
  }

  emitSmoke(
    origin: THREE.Vector3,
    hexColor: number,
    size = 0.34,
    maxLife = 0.62,
    driftZ = 7.5,
  ): void {
    const slot = this.smokeSlots[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE;
    slot.active = true;
    slot.pos.copy(origin);
    slot.vel.set(
      (Math.random() - 0.5) * 1.4,
      1.2 + Math.random() * 1.4,
      driftZ + Math.random() * 2.5,
    );
    slot.life = 0;
    slot.maxLife = Math.max(0.1, maxLife);
    slot.size = size;
    slot.gravity = -1.6;
    slot.color.setHex(hexColor);
    this.smokeMesh.visible = true;
  }

  emit(
    origin: THREE.Vector3,
    velocity: THREE.Vector3,
    hexColor: number,
    size: number,
    maxLife: number,
    gravity = 18,
  ): void {
    const slot = this.slots[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;
    slot.active = true;
    slot.pos.copy(origin);
    slot.vel.copy(velocity);
    slot.life = 0;
    slot.maxLife = Math.max(0.05, maxLife);
    slot.size = size;
    slot.gravity = gravity;
    slot.color.setHex(hexColor);
  }

  burst(
    origin: THREE.Vector3,
    count: number,
    hexColor: number,
    speedMin: number,
    speedMax: number,
    size: number,
    maxLife: number,
    gravity = 18,
    baseVelZ = 0,
  ): void {
    const vel = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = speedMin + Math.random() * (speedMax - speedMin);
      vel.set(
        Math.cos(a) * spd,
        (0.35 + Math.random() * 0.95) * spd,
        Math.sin(a) * spd + baseVelZ,
      );
      this.emit(origin, vel, hexColor, size * (0.7 + Math.random() * 0.65), maxLife * (0.7 + Math.random() * 0.55), gravity);
    }
  }

  update(dtRaw: number): void {
    const dt = Math.max(0, Math.min(0.05, dtRaw));
    let dirty = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.slots[i];
      if (!p.active) continue;
      dirty = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      p.vel.y -= p.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      const t = 1 - p.life / p.maxLife;
      const s = p.size * (0.35 + t * 0.75);
      this.dummy.position.copy(p.pos);
      this.tmpLook.copy(p.pos).add(p.vel);
      this.dummy.lookAt(this.tmpLook);
      const speed = p.vel.length();
      const width = s * 0.13;
      const streak = s * (1.7 + Math.min(3.2, speed * 0.17));
      this.dummy.scale.set(width, width, streak);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.tmpColor.copy(p.color).lerp(this.tmpHot, Math.max(0, t * 0.45)).multiplyScalar(t * t * 1.15);
      this.mesh.setColorAt(i, this.tmpColor);
    }
    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }

    let smokeDirty = false;
    let activeSmoke = 0;
    for (let i = 0; i < MAX_SMOKE; i++) {
      const sp = this.smokeSlots[i];
      if (!sp.active) continue;
      smokeDirty = true;
      sp.life += dt;
      if (sp.life >= sp.maxLife) {
        sp.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.smokeMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      activeSmoke += 1;
      sp.vel.y -= sp.gravity * dt;
      sp.pos.addScaledVector(sp.vel, dt);
      const frac = sp.life / sp.maxLife;
      const t = 1 - frac;
      const s = sp.size * (0.65 + frac * 1.35) * Math.min(1, t * 2.2);
      this.dummy.position.copy(sp.pos);
      this.dummy.rotation.set(sp.life * 1.4, sp.life * 0.9, 0);
      this.dummy.scale.setScalar(s);
      this.dummy.updateMatrix();
      this.smokeMesh.setMatrixAt(i, this.dummy.matrix);
      this.tmpColor.copy(sp.color);
      this.smokeMesh.setColorAt(i, this.tmpColor);
    }
    if (smokeDirty) {
      this.smokeMesh.instanceMatrix.needsUpdate = true;
      if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
    }
    this.smokeMesh.visible = activeSmoke > 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    if (Array.isArray(this.mesh.material)) {
      this.mesh.material.forEach((m) => m.dispose());
    } else {
      this.mesh.material.dispose();
    }
    this.smokeMesh.geometry.dispose();
    if (Array.isArray(this.smokeMesh.material)) {
      this.smokeMesh.material.forEach((m) => m.dispose());
    } else {
      this.smokeMesh.material.dispose();
    }
  }
}
