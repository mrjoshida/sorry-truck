import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { PLANET_GRAVITY, PLANET_RADIUS, greatCircleDistance } from './PlanetMath';

export type PropKind =
  | 'cone'
  | 'mailbox'
  | 'hydrant'
  | 'streetlight'
  | 'bench'
  | 'stall'
  | 'gaspump'
  | 'dumpster'
  | 'sign';

export interface PropHitEvent {
  kind: PropKind;
  dollars: number;
  label: string;
  position: THREE.Vector3;
  up: THREE.Vector3;
  dominoChain?: boolean;
}

interface PropRecord {
  id: number;
  kind: PropKind;
  dollars: number;
  label: string;
  radius: number;
  mesh: THREE.Object3D;
  restPos: THREE.Vector3;
  restQuat: THREE.Quaternion;
  state: 'intact' | 'flying' | 'respawning';
  body: RAPIER.RigidBody | null;
  timer: number;
  dominoChainDepth: number;
}

export class PropPhysicsPool {
  private readonly props: PropRecord[] = [];
  private readonly world: RAPIER.World;
  private readonly rapier: typeof RAPIER;
  private readonly maxActiveBodies = 48;
  private activeBodies = 0;

  constructor(world: RAPIER.World, rapier: typeof RAPIER) {
    this.world = world;
    this.rapier = rapier;
  }

  register(
    kind: PropKind,
    dollars: number,
    label: string,
    radius: number,
    mesh: THREE.Object3D,
  ): void {
    this.props.push({
      id: this.props.length,
      kind,
      dollars,
      label,
      radius,
      mesh,
      restPos: mesh.position.clone(),
      restQuat: mesh.quaternion.clone(),
      state: 'intact',
      body: null,
      timer: 0,
      dominoChainDepth: 0,
    });
  }

  /** Radially blast intact props within radius (used by Air Slam, explosions, and pole arcs). */
  triggerBlast(
    origin: THREE.Vector3,
    radius: number,
    impulseSpeed: number,
    onHit: (ev: PropHitEvent) => void,
    labelOverride?: string,
    maxChainDepth = 1,
  ): number {
    let hitCount = 0;
    const queue: Array<{ center: THREE.Vector3; rad: number; speed: number; depth: number; label?: string }> = [
      { center: origin.clone(), rad: radius, speed: impulseSpeed, depth: 0, label: labelOverride },
    ];
    while (queue.length > 0) {
      const wave = queue.shift()!;
      const rSq = wave.rad * wave.rad;
      for (const p of this.props) {
        if (p.state !== 'intact') continue;
        const dSq = p.restPos.distanceToSquared(wave.center);
        if (dSq > rSq) continue;
        const outward = p.restPos.clone().sub(wave.center);
        if (outward.lengthSq() < 1e-4) outward.set(1, 0, 0);
        outward.normalize().multiplyScalar(wave.speed);
        this.launchProp(p, wave.center, outward, wave.depth + 1);
        onHit({
          kind: p.kind,
          dollars: p.dollars,
          label: wave.label ?? (p.kind === 'gaspump' ? 'GAS PUMP CHAIN!' : p.label),
          position: p.restPos.clone(),
          up: p.restPos.clone().normalize(),
          dominoChain: false,
        });
        hitCount++;
        if (p.kind === 'gaspump' && wave.depth < maxChainDepth) {
          queue.push({
            center: p.restPos.clone(),
            rad: 12.0,
            speed: 22,
            depth: wave.depth + 1,
          });
        }
      }
    }
    return hitCount;
  }

  getGasPumpPositions(): THREE.Vector3[] {
    const out: THREE.Vector3[] = [];
    for (const p of this.props) {
      if (p.kind === 'gaspump' && p.state === 'intact') {
        out.push(p.restPos);
      }
    }
    return out;
  }

  /** Update intact prop distance culling without running collision/physics (used on title screen & frame 0). */
  updateVisibilityOnly(truckPos: THREE.Vector3): void {
    const cullSq = 78 * 78;
    for (const p of this.props) {
      if (p.state === 'intact') {
        p.mesh.visible = p.restPos.distanceToSquared(truckPos) < cullSq;
      }
    }
  }

  /**
   * Check smash collisions against the player truck (or chain-reaction blasts),
   * wake dynamic Rapier spherical bodies, and step radial gravity on flying props.
   */
  update(
    dt: number,
    truckPos: THREE.Vector3,
    truckVel: THREE.Vector3,
    truckRadius: number,
    onHit: (ev: PropHitEvent) => void,
  ): void {
    const speed = truckVel.length();
    const pendingBlasts: THREE.Vector3[] = [];
    const activeFlyers: Array<{ pos: THREE.Vector3; vel: THREE.Vector3; depth: number }> = [];

    for (const p of this.props) {
      if (p.state === 'intact') {
        const dSq = p.restPos.distanceToSquared(truckPos);
        p.mesh.visible = dSq < 78 * 78;
        const hitDist = truckRadius + p.radius;
        if (dSq < hitDist * hitDist && speed > 2.2) {
          this.launchProp(p, truckPos, truckVel, 0);
          const up = p.restPos.clone().normalize();
          onHit({
            kind: p.kind,
            dollars: p.dollars,
            label: p.label,
            position: p.restPos.clone(),
            up,
          });
          if (p.kind === 'gaspump') {
            pendingBlasts.push(p.restPos.clone());
          }
        }
      } else if (p.state === 'flying') {
        p.timer += dt;
        if (p.body) {
          const t = p.body.translation();
          const pos = new THREE.Vector3(t.x, t.y, t.z);
          const distFromCenter = pos.length();
          if (distFromCenter > 1) {
            // Spherical radial gravity pulling flying debris back onto Small Earth!
            const grav = pos.clone().normalize().multiplyScalar(-PLANET_GRAVITY * p.body.mass() * 0.72);
            p.body.resetForces(true);
            p.body.addForce({ x: grav.x, y: grav.y, z: grav.z }, true);
          }
          // Prevent sinking inside sphere
          if (distFromCenter < PLANET_RADIUS + 0.25) {
            const clamped = pos.normalize().multiplyScalar(PLANET_RADIUS + 0.3);
            p.body.setTranslation({ x: clamped.x, y: clamped.y, z: clamped.z }, true);
          }
          const r = p.body.rotation();
          p.mesh.position.set(t.x, t.y, t.z);
          p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
          if (p.timer < 2.2 && p.dominoChainDepth < 3 && activeFlyers.length < 16) {
            const lv = p.body.linvel();
            activeFlyers.push({
              pos,
              vel: new THREE.Vector3(lv.x, lv.y, lv.z),
              depth: p.dominoChainDepth,
            });
          }
        }
        if (p.timer > 4.5) {
          this.despawnBody(p);
          p.mesh.visible = false;
          p.state = 'respawning';
          p.timer = 0;
          p.dominoChainDepth = 0;
        }
      } else if (p.state === 'respawning') {
        p.timer += dt;
        // Gracefully respawn intact prop once player is on the far side of the globe!
        if (p.timer > 14.0 && greatCircleDistance(truckPos, p.restPos) > 70) {
          p.mesh.position.copy(p.restPos);
          p.mesh.quaternion.copy(p.restQuat);
          p.mesh.visible = true;
          p.state = 'intact';
          p.timer = 0;
          p.dominoChainDepth = 0;
        }
      }
    }

    // Domino chain collisions: fast flying props knocking intact neighbors within 2.6m!
    const dominoRadiusSq = 2.6 * 2.6;
    const maxDominoPerStep = 6;
    let dominoHits = 0;
    for (const flyer of activeFlyers) {
      if (dominoHits >= maxDominoPerStep) break;
      if (flyer.vel.lengthSq() < 25) continue;
      for (const p of this.props) {
        if (dominoHits >= maxDominoPerStep) break;
        if (p.state !== 'intact') continue;
        if (p.restPos.distanceToSquared(flyer.pos) > dominoRadiusSq) continue;
        this.launchProp(p, flyer.pos, flyer.vel, flyer.depth + 1);
        onHit({
          kind: p.kind,
          dollars: Math.round(p.dollars * 1.5),
          label: 'DOMINO CHAIN!',
          position: p.restPos.clone(),
          up: p.restPos.clone().normalize(),
          dominoChain: true,
        });
        if (p.kind === 'gaspump') {
          pendingBlasts.push(p.restPos.clone());
        }
        dominoHits++;
      }
    }

    // Gas-pump chain-reaction blasts knock nearby props & neighbor pumps sky-high!
    for (const blastOrigin of pendingBlasts) {
      this.triggerBlast(blastOrigin, 12.0, 22, onHit);
    }
  }

  private launchProp(
    p: PropRecord,
    impactOrigin: THREE.Vector3,
    impactVel: THREE.Vector3,
    dominoChainDepth = 0,
  ): void {
    p.state = 'flying';
    p.timer = 0;
    p.dominoChainDepth = dominoChainDepth;

    if (this.activeBodies >= this.maxActiveBodies) {
      p.mesh.visible = false;
      p.state = 'respawning';
      return;
    }

    const up = p.restPos.clone().normalize();
    const away = p.restPos.clone().sub(impactOrigin);
    if (away.lengthSq() < 1e-4) away.set(1, 0, 0);
    away.normalize();

    const bodyDesc = this.rapier.RigidBodyDesc.dynamic()
      .setTranslation(p.restPos.x, p.restPos.y, p.restPos.z)
      .setRotation({ x: p.restQuat.x, y: p.restQuat.y, z: p.restQuat.z, w: p.restQuat.w })
      .setLinearDamping(0.25)
      .setAngularDamping(0.35);
    const body = this.world.createRigidBody(bodyDesc);
    const colDesc = this.rapier.ColliderDesc.ball(Math.max(0.45, p.radius * 0.7))
      .setDensity(0.6)
      .setRestitution(0.45);
    this.world.createCollider(colDesc, body);

    const launchVel = impactVel
      .clone()
      .multiplyScalar(0.92)
      .addScaledVector(away, 10 + Math.random() * 8)
      .addScaledVector(up, 11 + Math.random() * 9);
    body.setLinvel({ x: launchVel.x, y: launchVel.y, z: launchVel.z }, true);
    body.setAngvel(
      {
        x: (Math.random() - 0.5) * 14,
        y: (Math.random() - 0.5) * 14,
        z: (Math.random() - 0.5) * 14,
      },
      true,
    );

    p.body = body;
    this.activeBodies++;
  }

  private despawnBody(p: PropRecord): void {
    if (p.body) {
      this.world.removeRigidBody(p.body);
      p.body = null;
      this.activeBodies = Math.max(0, this.activeBodies - 1);
    }
  }

  resetAll(): void {
    for (const p of this.props) {
      this.despawnBody(p);
      p.mesh.position.copy(p.restPos);
      p.mesh.quaternion.copy(p.restQuat);
      p.mesh.visible = true;
      p.state = 'intact';
      p.timer = 0;
      p.dominoChainDepth = 0;
    }
  }
}
