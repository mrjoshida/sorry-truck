import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PLANET_GRAVITY, PLANET_RADIUS, surfaceBasis } from './PlanetMath';
import {
  ROAD_SCENIC_HALF_WIDTH,
  ROAD_SCENIC_SHOULDER_WIDTH,
  ROUNDABOUT_OUTER_RADIUS,
  getRoundaboutCenters,
  getScenicBeltwayNormals,
  getScenicBeltwayPoint,
  isNearRoad,
} from './RoadNetwork';

export const GUARDRAIL_DRAW_CALL_COUNT = 3;
export const GUARDRAIL_SMASH_MIN_SPEED = 5;
export const GUARDRAIL_DOLLARS = 400;
export const GUARDRAIL_LABEL = 'GUARDRAIL!';
export const GUARDRAIL_HIT_RADIUS = 3.1;
export const GUARDRAIL_DEBRIS_POOL_SIZE = 144;
export const GUARDRAIL_PLANKS_PER_SMASH = 6;

const GUARDRAIL_FLOOR_RADIUS = PLANET_RADIUS + 0.09;
const HARBOR_WATER_COS = Math.cos(0.205);
const HARBOR_CENTER = (() => {
  const lat = -0.62;
  const lon = -1.04;
  const c = Math.cos(lat);
  return new THREE.Vector3(c * Math.cos(lon), Math.sin(lat), c * Math.sin(lon)).normalize();
})();

export type GuardrailStyle = 'steel' | 'coastal' | 'farm';

export interface GuardrailSmashEvent {
  pos: THREE.Vector3;
  up: THREE.Vector3;
  dollars: number;
  label: string;
}

interface GuardrailSegment {
  pos: THREE.Vector3;
  up: THREE.Vector3;
  along: THREE.Vector3;
  normalOut: THREE.Vector3;
  baseMatrix: THREE.Matrix4;
  color: THREE.Color;
  style: GuardrailStyle;
  intact: boolean;
}

interface PlankDebris {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  angVel: THREE.Vector3;
  scale: THREE.Vector3;
  life: number;
  maxLife: number;
}

function colorizeGeo(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  const count = g.getAttribute('position').count;
  const col = new THREE.Color(hex);
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = col.r;
    arr[i * 3 + 1] = col.g;
    arr[i * 3 + 2] = col.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function buildPostPairGeometry(): THREE.BufferGeometry {
  const parts = [
    colorizeGeo(new THREE.BoxGeometry(0.18, 1.08, 0.18).translate(-1.38, 0.54, 0), 0x5c3c24),
    colorizeGeo(new THREE.BoxGeometry(0.18, 1.08, 0.18).translate(1.38, 0.54, 0), 0x5c3c24),
    colorizeGeo(new THREE.BoxGeometry(0.24, 0.16, 0.24).translate(-1.38, 0.08, 0), 0x3b424c),
    colorizeGeo(new THREE.BoxGeometry(0.24, 0.16, 0.24).translate(1.38, 0.08, 0), 0x3b424c),
    colorizeGeo(new THREE.BoxGeometry(0.20, 0.12, 0.24).translate(-1.38, 0.78, 0.04), 0x848f9c),
    colorizeGeo(new THREE.BoxGeometry(0.20, 0.12, 0.24).translate(1.38, 0.78, 0.04), 0x848f9c),
  ];
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('HighwayGuardrails: failed to merge guardrail post geometry');
  }
  return merged;
}

function buildRailBeamGeometry(): THREE.BufferGeometry {
  const upper = new THREE.BoxGeometry(3.65, 0.24, 0.11).translate(0, 0.78, 0.09);
  const lower = new THREE.BoxGeometry(3.65, 0.18, 0.09).translate(0, 0.42, 0.09);
  const merged = mergeGeometries([upper.toNonIndexed(), lower.toNonIndexed()], false);
  upper.dispose();
  lower.dispose();
  if (!merged) {
    throw new Error('HighwayGuardrails: failed to merge guardrail rail geometry');
  }
  return merged;
}

function unitToLatLon(u: THREE.Vector3): { lat: number; lon: number } {
  return {
    lat: Math.asin(THREE.MathUtils.clamp(u.y, -1, 1)),
    lon: Math.atan2(u.z, u.x),
  };
}

/**
 * Instanced coastal/ridgeway guardrails and farm split-rail fences along scenic curves.
 * Strictly 3 InstancedMesh draw calls total (posts + rails + tumbling splinter plank pool),
 * all shadow-caster free (`castShadow = false`) for lean frame cost.
 */
export class HighwayGuardrails {
  readonly group = new THREE.Group();
  private readonly postsMesh: THREE.InstancedMesh;
  private readonly railsMesh: THREE.InstancedMesh;
  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly segments: GuardrailSegment[] = [];
  private readonly debris: PlankDebris[] = [];
  private readonly zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly emptyEvents: GuardrailSmashEvent[] = [];
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpScale = new THREE.Vector3();
  private intactCount = 0;
  private debrisCursor = 0;
  private activeDebrisCount = 0;
  private prngState = 0x51a7c3d9;

  constructor(scene?: THREE.Scene) {
    this.group.name = 'HighwayGuardrails';
    this.buildSegments();

    const postGeo = buildPostPairGeometry();
    const postMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.08,
    });
    this.postsMesh = new THREE.InstancedMesh(postGeo, postMat, this.segments.length);
    this.postsMesh.name = 'Instanced_GuardrailPosts';
    this.postsMesh.castShadow = false;
    this.postsMesh.receiveShadow = true;
    this.postsMesh.frustumCulled = false;

    const railGeo = buildRailBeamGeometry();
    const railMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.56,
      metalness: 0.24,
    });
    this.railsMesh = new THREE.InstancedMesh(railGeo, railMat, this.segments.length);
    this.railsMesh.name = 'Instanced_GuardrailRails';
    this.railsMesh.castShadow = false;
    this.railsMesh.receiveShadow = true;
    this.railsMesh.frustumCulled = false;

    const plankGeo = new THREE.BoxGeometry(1.18, 0.16, 0.10);
    const plankMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.82,
      metalness: 0.08,
    });
    this.debrisMesh = new THREE.InstancedMesh(plankGeo, plankMat, GUARDRAIL_DEBRIS_POOL_SIZE);
    this.debrisMesh.name = 'Instanced_GuardrailDebris';
    this.debrisMesh.castShadow = false;
    this.debrisMesh.receiveShadow = false;
    this.debrisMesh.frustumCulled = false;

    for (let i = 0; i < GUARDRAIL_DEBRIS_POOL_SIZE; i++) {
      this.debris.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
        scale: new THREE.Vector3(1, 1, 1),
        life: 0,
        maxLife: 2.2,
      });
      this.debrisMesh.setMatrixAt(i, this.zeroMatrix);
      this.debrisMesh.setColorAt(i, new THREE.Color(0x9b6b43));
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;

    for (let i = 0; i < this.segments.length; i++) {
      const seg = this.segments[i];
      this.postsMesh.setMatrixAt(i, seg.baseMatrix);
      this.railsMesh.setMatrixAt(i, seg.baseMatrix);
      this.railsMesh.setColorAt(i, seg.color);
    }
    this.postsMesh.instanceMatrix.needsUpdate = true;
    this.railsMesh.instanceMatrix.needsUpdate = true;
    if (this.railsMesh.instanceColor) this.railsMesh.instanceColor.needsUpdate = true;
    this.intactCount = this.segments.length;

    this.group.add(this.postsMesh, this.railsMesh, this.debrisMesh);
    if (scene) {
      scene.add(this.group);
    }
  }

  private rand(): number {
    this.prngState = (Math.imul(this.prngState, 1664525) + 1013904223) >>> 0;
    return this.prngState / 0xffffffff;
  }

  private buildSegments(): void {
    const beltwayNormals = getScenicBeltwayNormals();
    const roundabouts = getRoundaboutCenters();
    const minRbDistSq = (ROUNDABOUT_OUTER_RADIUS + 2.8) * (ROUNDABOUT_OUTER_RADIUS + 2.8);
    const shoulderOffset = ROAD_SCENIC_HALF_WIDTH + ROAD_SCENIC_SHOULDER_WIDTH + 0.55;
    const stepAngle = 4.25 / PLANET_RADIUS;

    const steelColor = new THREE.Color(0xb8c3cf);
    const coastalColor = new THREE.Color(0xa6b8bd);
    const farmColor = new THREE.Color(0x8f5b34);
    const placedPos: THREE.Vector3[] = [];

    const addRun = (
      beltIdx: number,
      startAngle: number,
      count: number,
      side: 1 | -1,
      style: GuardrailStyle,
      extraOffset = 0,
    ): void => {
      for (let i = 0; i < count; i++) {
        const ang = startAngle + i * stepAngle;
        const p = getScenicBeltwayPoint(beltIdx, ang);
        const pNext = getScenicBeltwayPoint(beltIdx, ang + 0.02);
        const fwd = pNext.sub(p);
        fwd.addScaledVector(p, -fwd.dot(p));
        if (fwd.lengthSq() < 1e-8) fwd.crossVectors(beltwayNormals[beltIdx], p);
        fwd.normalize();
        const right = new THREE.Vector3().crossVectors(fwd, p).normalize();

        const segUnit = p
          .multiplyScalar(PLANET_RADIUS)
          .addScaledVector(right, side * (shoulderOffset + extraOffset))
          .normalize();
        const { lat, lon } = unitToLatLon(segUnit);
        if (isNearRoad(lat, lon, 0.35)) continue;
        if (segUnit.dot(HARBOR_CENTER) > HARBOR_WATER_COS) continue;

        const worldPos = segUnit.clone().multiplyScalar(PLANET_RADIUS);
        let tooCloseToRb = false;
        for (const rb of roundabouts) {
          const dx = worldPos.x - rb.x * PLANET_RADIUS;
          const dy = worldPos.y - rb.y * PLANET_RADIUS;
          const dz = worldPos.z - rb.z * PLANET_RADIUS;
          if (dx * dx + dy * dy + dz * dz < minRbDistSq) {
            tooCloseToRb = true;
            break;
          }
        }
        if (tooCloseToRb) continue;

        let overlapping = false;
        for (const prev of placedPos) {
          if (prev.distanceToSquared(worldPos) < 3.4 * 3.4) {
            overlapping = true;
            break;
          }
        }
        if (overlapping) continue;
        placedPos.push(worldPos);

        const up = segUnit.clone();
        // Align local +X along curve tangent `fwd` so rails follow the road smoothly.
        const fwdHint = new THREE.Vector3().crossVectors(up, fwd).normalize();
        const basis = surfaceBasis(worldPos, fwdHint);
        const baseMatrix = new THREE.Matrix4().compose(
          worldPos,
          basis.quaternion,
          new THREE.Vector3(1, 1, 1),
        );
        const baseColor = style === 'farm' ? farmColor : style === 'coastal' ? coastalColor : steelColor;
        const tint = baseColor.clone().offsetHSL(0, 0, (i % 3 - 1) * 0.025);

        this.segments.push({
          pos: worldPos,
          up,
          along: fwd.clone(),
          normalOut: right.clone().multiplyScalar(side),
          baseMatrix,
          color: tint,
          style,
          intact: true,
        });
      }
    };

    // Scenic Ridgeway steel/timber outer-curve guardrails
    addRun(0, 0.36, 7, 1, 'steel');
    addRun(0, 0.56, 6, -1, 'steel');
    addRun(0, 1.56, 7, -1, 'steel');
    addRun(0, 2.08, 6, 1, 'steel');
    addRun(0, 2.66, 6, -1, 'steel');
    addRun(0, 3.56, 7, 1, 'steel');
    addRun(0, 4.18, 6, 1, 'steel');
    addRun(0, 5.22, 7, -1, 'steel');
    addRun(0, 5.72, 6, 1, 'steel');

    // Coastal Switchback cliffside guardrails hugging Harbor Bay & headlands
    addRun(1, 0.42, 7, -1, 'coastal');
    addRun(1, 0.94, 7, 1, 'coastal');
    addRun(1, 1.72, 6, -1, 'coastal');
    addRun(1, 2.34, 7, 1, 'coastal');
    addRun(1, 3.48, 6, 1, 'coastal');
    addRun(1, 4.46, 7, -1, 'coastal');
    addRun(1, 5.38, 6, -1, 'coastal');

    // Farm split-rail segments lining the 3 rustic farm verges
    addRun(0, 1.06, 6, 1, 'farm', 0.95);
    addRun(1, 3.70, 6, -1, 'farm', 0.95);
    addRun(0, 4.48, 6, -1, 'farm', 0.95);
  }

  private spawnSplinters(seg: GuardrailSegment, truckSpeed: number): void {
    const pushSpeed = Math.min(24, Math.max(8, truckSpeed * 0.72));
    for (let k = 0; k < GUARDRAIL_PLANKS_PER_SMASH; k++) {
      const idx = this.debrisCursor;
      this.debrisCursor = (this.debrisCursor + 1) % GUARDRAIL_DEBRIS_POOL_SIZE;
      const d = this.debris[idx];
      if (!d.active) this.activeDebrisCount++;

      d.active = true;
      d.life = 0;
      d.maxLife = 1.9 + this.rand() * 0.9;
      const alongOff = (this.rand() - 0.5) * 3.1;
      const upOff = 0.35 + this.rand() * 0.7;
      d.pos
        .copy(seg.pos)
        .addScaledVector(seg.along, alongOff)
        .addScaledVector(seg.up, upOff);

      const outKick = (this.rand() * 0.65 + 0.35) * pushSpeed;
      const sideKick = (this.rand() - 0.5) * 11;
      const upKick = 5.5 + this.rand() * 7.5;
      d.vel
        .copy(seg.normalOut)
        .multiplyScalar(outKick)
        .addScaledVector(seg.along, sideKick)
        .addScaledVector(seg.up, upKick);

      d.rot.set(this.rand() * Math.PI, this.rand() * Math.PI, this.rand() * Math.PI);
      d.angVel.set(
        (this.rand() - 0.5) * 14,
        (this.rand() - 0.5) * 14,
        (this.rand() - 0.5) * 14,
      );
      d.scale.set(0.65 + this.rand() * 0.65, 0.75 + this.rand() * 0.5, 0.8 + this.rand() * 0.4);

      const plankCol = seg.style === 'farm'
        ? (k % 2 === 0 ? 0x8f5b34 : 0x5c3c24)
        : (k % 2 === 0 ? seg.color.getHex() : 0x6b472b);
      this.debrisMesh.setColorAt(idx, new THREE.Color(plankCol));
    }
    if (this.debrisMesh.instanceColor) {
      this.debrisMesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Detect high-speed plow-throughs (`truckSpeed > 5`), splinter struck guardrails,
   * and integrate tumbling wooden/steel plank debris under radial planet gravity.
   */
  update(dt: number, truckPos: THREE.Vector3, truckSpeed: number): GuardrailSmashEvent[] {
    let events: GuardrailSmashEvent[] | null = null;
    let instanceDirty = false;
    const hitDistSq = GUARDRAIL_HIT_RADIUS * GUARDRAIL_HIT_RADIUS;

    if (truckSpeed > GUARDRAIL_SMASH_MIN_SPEED) {
      for (let i = 0; i < this.segments.length; i++) {
        const seg = this.segments[i];
        if (!seg.intact) continue;
        if (seg.pos.distanceToSquared(truckPos) <= hitDistSq) {
          seg.intact = false;
          this.intactCount--;
          this.postsMesh.setMatrixAt(i, this.zeroMatrix);
          this.railsMesh.setMatrixAt(i, this.zeroMatrix);
          instanceDirty = true;
          this.spawnSplinters(seg, truckSpeed);
          if (!events) events = [];
          events.push({
            pos: seg.pos.clone(),
            up: seg.up.clone(),
            dollars: GUARDRAIL_DOLLARS,
            label: GUARDRAIL_LABEL,
          });
        }
      }
    }

    if (instanceDirty) {
      this.postsMesh.instanceMatrix.needsUpdate = true;
      this.railsMesh.instanceMatrix.needsUpdate = true;
    }

    if (this.activeDebrisCount > 0 && dt > 0) {
      const stepDt = Math.min(dt, 0.05);
      let debrisDirty = false;
      for (let i = 0; i < GUARDRAIL_DEBRIS_POOL_SIZE; i++) {
        const d = this.debris[i];
        if (!d.active) continue;
        d.life += stepDt;
        if (d.life >= d.maxLife) {
          d.active = false;
          this.activeDebrisCount--;
          this.debrisMesh.setMatrixAt(i, this.zeroMatrix);
          debrisDirty = true;
          continue;
        }

        const r = d.pos.length();
        if (r > 1e-4) {
          const invR = 1 / r;
          const nx = d.pos.x * invR;
          const ny = d.pos.y * invR;
          const nz = d.pos.z * invR;
          d.vel.x -= nx * PLANET_GRAVITY * stepDt;
          d.vel.y -= ny * PLANET_GRAVITY * stepDt;
          d.vel.z -= nz * PLANET_GRAVITY * stepDt;
          d.pos.x += d.vel.x * stepDt;
          d.pos.y += d.vel.y * stepDt;
          d.pos.z += d.vel.z * stepDt;

          const nr = d.pos.length();
          if (nr < GUARDRAIL_FLOOR_RADIUS && nr > 1e-4) {
            const fInv = 1 / nr;
            const bx = d.pos.x * fInv;
            const by = d.pos.y * fInv;
            const bz = d.pos.z * fInv;
            d.pos.set(bx * GUARDRAIL_FLOOR_RADIUS, by * GUARDRAIL_FLOOR_RADIUS, bz * GUARDRAIL_FLOOR_RADIUS);
            const vn = d.vel.x * bx + d.vel.y * by + d.vel.z * bz;
            if (vn < 0) {
              d.vel.x -= 1.38 * vn * bx;
              d.vel.y -= 1.38 * vn * by;
              d.vel.z -= 1.38 * vn * bz;
              d.vel.multiplyScalar(0.76);
              d.angVel.multiplyScalar(0.72);
            }
          }
        }

        d.rot.x += d.angVel.x * stepDt;
        d.rot.y += d.angVel.y * stepDt;
        d.rot.z += d.angVel.z * stepDt;
        this.tmpQuat.setFromEuler(d.rot);

        const fade = d.life > d.maxLife * 0.72
          ? Math.max(0.01, 1 - (d.life - d.maxLife * 0.72) / (d.maxLife * 0.28))
          : 1;
        this.tmpScale.set(d.scale.x * fade, d.scale.y * fade, d.scale.z * fade);
        this.tmpMat.compose(d.pos, this.tmpQuat, this.tmpScale);
        this.debrisMesh.setMatrixAt(i, this.tmpMat);
        debrisDirty = true;
      }
      if (debrisDirty) {
        this.debrisMesh.instanceMatrix.needsUpdate = true;
      }
    }

    return events ?? this.emptyEvents;
  }

  reset(): void {
    for (let i = 0; i < this.segments.length; i++) {
      const seg = this.segments[i];
      seg.intact = true;
      this.postsMesh.setMatrixAt(i, seg.baseMatrix);
      this.railsMesh.setMatrixAt(i, seg.baseMatrix);
    }
    this.postsMesh.instanceMatrix.needsUpdate = true;
    this.railsMesh.instanceMatrix.needsUpdate = true;
    this.intactCount = this.segments.length;

    for (let i = 0; i < GUARDRAIL_DEBRIS_POOL_SIZE; i++) {
      this.debris[i].active = false;
      this.debrisMesh.setMatrixAt(i, this.zeroMatrix);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    this.activeDebrisCount = 0;
    this.debrisCursor = 0;
  }

  getDrawCallCount(): number {
    return GUARDRAIL_DRAW_CALL_COUNT;
  }

  getIntactCount(): number {
    return this.intactCount;
  }

  getTotalCount(): number {
    return this.segments.length;
  }

  getSegmentPosition(index: number): THREE.Vector3 | null {
    const seg = this.segments[index];
    return seg ? seg.pos.clone() : null;
  }

  dispose(): void {
    this.postsMesh.geometry.dispose();
    (this.postsMesh.material as THREE.Material).dispose();
    this.railsMesh.geometry.dispose();
    (this.railsMesh.material as THREE.Material).dispose();
    this.debrisMesh.geometry.dispose();
    (this.debrisMesh.material as THREE.Material).dispose();
  }
}
