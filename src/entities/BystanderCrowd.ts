import * as THREE from 'three';
import { PLANET_RADIUS, parallelTransportForward, surfaceBasis, surfacePoint, surfaceTransformMatrix } from '../world/PlanetMath';

interface Bystander {
  group: THREE.Group;
  armL: THREE.Mesh;
  armR: THREE.Mesh;
  homePos: THREE.Vector3;
  pos: THREE.Vector3;
  homeForward: THREE.Vector3;
  panicTimer: number;
  hopPhase: number;
  scatterDir: THREE.Vector3;
  hasPhone: boolean;
}

const JACKET_COLORS = [0xc93b2b, 0x2b6cb0, 0xd69e2e, 0x2f855a, 0x6b46c1, 0x4a5568, 0xb83280, 0xdd6b20];
const CULL_DIST_SQ = 92 * 92;
const SIM_DIST_SQ = 62 * 62;

/**
 * Stylized winter-jacket bystanders grouped under one root node (for easy Reflector skip),
 * using shared materials, zero shadow casting on tiny limbs, back-hemisphere culling,
 * and scratch vectors to keep GC allocations near zero.
 */
export class BystanderCrowd {
  readonly group = new THREE.Group();
  private readonly bystanders: Bystander[] = [];
  private readonly _up = new THREE.Vector3();
  private readonly _away = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group.name = 'BystanderCrowdGroup';
    scene.add(this.group);

    const headGeo = new THREE.SphereGeometry(0.20, 8, 6);
    const torsoGeo = new THREE.BoxGeometry(0.46, 0.62, 0.28);
    const legGeo = new THREE.BoxGeometry(0.16, 0.56, 0.18);
    const armGeo = new THREE.BoxGeometry(0.13, 0.50, 0.13);
    armGeo.translate(0, -0.22, 0);
    const beanieGeo = new THREE.SphereGeometry(0.215, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55);
    const phoneGeo = new THREE.BoxGeometry(0.11, 0.18, 0.025);

    const skinMat = new THREE.MeshStandardMaterial({ color: 0xe3b899, roughness: 0.78 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x283240, roughness: 0.88 });
    const beanieMat = new THREE.MeshStandardMaterial({ color: 0x1e242b, roughness: 0.92 });
    const phoneMat = new THREE.MeshBasicMaterial({ color: 0xaef0ff, toneMapped: false });
    const jacketMats = JACKET_COLORS.map(
      (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05 }),
    );

    const spots: Array<[number, number]> = [];
    for (let i = 0; i < 10; i++) spots.push([i % 2 === 0 ? 0.115 : 0.125, 0.52 + i * 0.025]);
    for (let i = 0; i < 18; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      spots.push([side * 0.112, 1.44 + i * 0.068]);
    }
    for (let i = 0; i < 10; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      spots.push([side * 0.118, -2.52 + i * 0.075]);
    }
    for (let i = 0; i < 7; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      spots.push([0.44 + i * 0.11, side * 0.105]);
    }

    spots.forEach(([lat, lon], idx) => {
      const jacketMat = jacketMats[idx % jacketMats.length];
      const g = new THREE.Group();
      const legL = new THREE.Mesh(legGeo, pantsMat);
      legL.position.set(-0.12, 0.28, 0);
      const legR = new THREE.Mesh(legGeo, pantsMat);
      legR.position.set(0.12, 0.28, 0);

      const torso = new THREE.Mesh(torsoGeo, jacketMat);
      torso.position.y = 0.86;

      const head = new THREE.Mesh(headGeo, skinMat);
      head.position.y = 1.38;

      const beanie = new THREE.Mesh(beanieGeo, beanieMat);
      beanie.position.y = 1.42;

      const armL = new THREE.Mesh(armGeo, jacketMat);
      armL.position.set(-0.30, 1.12, 0);
      const armR = new THREE.Mesh(armGeo, jacketMat);
      armR.position.set(0.30, 1.12, 0);

      const hasPhone = idx % 5 === 0 || idx % 5 === 2;
      if (hasPhone) {
        const phone = new THREE.Mesh(phoneGeo, phoneMat);
        phone.position.set(0, -0.44, -0.09);
        armR.add(phone);
        armR.rotation.x = 1.25;
      }

      g.add(legL, legR, torso, head, beanie, armL, armR);

      const heading = lat >= 0 ? Math.PI : 0;
      const m = surfaceTransformMatrix(lat, lon, heading, 0);
      const homePos = surfacePoint(lat, lon, 0);
      const basisFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(m));

      g.position.copy(homePos);
      g.quaternion.setFromRotationMatrix(m);
      this.group.add(g);

      this.bystanders.push({
        group: g,
        armL,
        armR,
        homePos,
        pos: homePos.clone(),
        homeForward: basisFwd,
        panicTimer: 0,
        hopPhase: idx * 0.9,
        scatterDir: new THREE.Vector3(),
        hasPhone,
      });
    });
  }

  scatterFrom(origin: THREE.Vector3, radius = 30): void {
    const rSq = radius * radius;
    for (const b of this.bystanders) {
      if (b.pos.distanceToSquared(origin) < rSq) {
        this._up.copy(b.pos).normalize();
        this._away.copy(b.pos).sub(origin);
        this._away.addScaledVector(this._up, -this._away.dot(this._up));
        if (this._away.lengthSq() < 1e-4) this._away.set(1, 0, 0);
        b.scatterDir.copy(this._away.normalize());
        b.panicTimer = 3.2;
      }
    }
  }

  update(dt: number, truckPos: THREE.Vector3, timeSec: number): void {
    const lerpAlpha = 1 - Math.exp(-1.8 * dt);
    for (const b of this.bystanders) {
      const distSq = b.pos.distanceToSquared(truckPos);
      const visible = distSq < CULL_DIST_SQ;
      b.group.visible = visible;
      if (!visible || (distSq > SIM_DIST_SQ && b.panicTimer <= 0)) {
        continue;
      }

      this._up.copy(b.pos).normalize();
      if (distSq < 24 * 24) {
        if (b.panicTimer <= 0.4) {
          this._away.copy(b.pos).sub(truckPos);
          this._away.addScaledVector(this._up, -this._away.dot(this._up));
          if (this._away.lengthSq() > 1e-4) b.scatterDir.copy(this._away.normalize());
        }
        b.panicTimer = Math.max(b.panicTimer, 2.2);
      }

      if (b.panicTimer > 0) {
        b.panicTimer = Math.max(0, b.panicTimer - dt);
        b.hopPhase += dt * 15;
        const moveDist = b.pos.distanceToSquared(b.homePos) < 42.25 ? 5.2 * dt : 0;
        b.pos.addScaledVector(b.scatterDir, moveDist).normalize().multiplyScalar(PLANET_RADIUS);
        const hopAlt = Math.abs(Math.sin(b.hopPhase)) * 0.65;
        this._up.copy(b.pos).normalize();
        b.pos.addScaledVector(this._up, hopAlt);

        const basis = surfaceBasis(b.pos, b.scatterDir);
        b.group.position.copy(b.pos);
        b.group.quaternion.copy(basis.quaternion);
        b.armL.rotation.x = 2.6 + Math.sin(b.hopPhase) * 0.55;
        b.armR.rotation.x = 2.6 - Math.sin(b.hopPhase) * 0.55;
      } else {
        b.pos.lerp(b.homePos, lerpAlpha).normalize().multiplyScalar(PLANET_RADIUS);
        this._up.copy(b.pos).normalize();
        const fwd = parallelTransportForward(b.homeForward, this._up);
        const basis = surfaceBasis(b.pos, fwd);
        b.group.position.copy(b.pos);
        b.group.quaternion.copy(basis.quaternion);
        b.armL.rotation.x = Math.sin(timeSec * 1.8 + b.hopPhase) * 0.1;
        b.armR.rotation.x = b.hasPhone
          ? 1.25 + Math.sin(timeSec * 3.0 + b.hopPhase) * 0.08
          : -Math.sin(timeSec * 1.8 + b.hopPhase) * 0.1;
      }
    }
  }
}
