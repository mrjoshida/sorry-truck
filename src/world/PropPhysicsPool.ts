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
  | 'dumpster';

export interface PropHitEvent {
  kind: PropKind;
  dollars: number;
  label: string;
  position: THREE.Vector3;
  up: THREE.Vector3;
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
    });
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

    for (const p of this.props) {
      if (p.state === 'intact') {
        const dSq = p.restPos.distanceToSquared(truckPos);
        p.mesh.visible = dSq < 78 * 78;
        const hitDist = truckRadius + p.radius;
        if (dSq < hitDist * hitDist && speed > 2.2) {
          this.launchProp(p, truckPos, truckVel);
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
        }
        if (p.timer > 4.5) {
          this.despawnBody(p);
          p.mesh.visible = false;
          p.state = 'respawning';
          p.timer = 0;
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
        }
      }
    }

    // Gas-pump chain-reaction blasts knock nearby props & neighbor pumps sky-high!
    for (const blastOrigin of pendingBlasts) {
      for (const p of this.props) {
        if (p.state === 'intact' && p.restPos.distanceTo(blastOrigin) < 12.0) {
          const outward = p.restPos.clone().sub(blastOrigin).normalize().multiplyScalar(22);
          this.launchProp(p, blastOrigin, outward);
          onHit({
            kind: p.kind,
            dollars: p.dollars,
            label: p.kind === 'gaspump' ? 'GAS PUMP CHAIN!' : p.label,
            position: p.restPos.clone(),
            up: p.restPos.clone().normalize(),
          });
        }
      }
    }
  }

  private launchProp(p: PropRecord, impactOrigin: THREE.Vector3, impactVel: THREE.Vector3): void {
    p.state = 'flying';
    p.timer = 0;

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
    }
  }
}
