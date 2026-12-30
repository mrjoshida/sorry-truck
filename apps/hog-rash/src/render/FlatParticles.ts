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

/**
 * Flat-world (+Y up) instanced spark, exhaust, dust, and impact burst pool.
 * Uses a single InstancedMesh so all particles render in 1 draw call.
 */
export class FlatParticles {
  public readonly mesh: THREE.InstancedMesh;
  private readonly slots: ParticleSlot[] = [];
  private cursor = 0;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpHot = new THREE.Color(0xfff5d6);
  private readonly tmpLook = new THREE.Vector3();

  constructor() {
    const geom = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.InstancedMesh(geom, mat, MAX_PARTICLES);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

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
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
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
      const width = s * 0.34;
      const streak = s * (2.6 + Math.min(4.8, speed * 0.24));
      this.dummy.scale.set(width, width, streak);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.tmpColor.copy(p.color).lerp(this.tmpHot, Math.max(0, t * 0.72)).multiplyScalar(0.55 + t * 0.95);
      this.mesh.setColorAt(i, this.tmpColor);
    }
    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    if (Array.isArray(this.mesh.material)) {
      this.mesh.material.forEach((m) => m.dispose());
    } else {
      this.mesh.material.dispose();
    }
  }
}
