import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { versionedAssetUrl } from '../core/BuildVersion';
import {
  PLANET_GRAVITY,
  PLANET_RADIUS,
  parallelTransportForward,
  surfaceBasis,
  surfacePoint,
  surfaceTransformMatrix,
} from '../world/PlanetMath';

export type BystanderArchetype =
  | 'commuter'
  | 'filmer'
  | 'road_crew'
  | 'jogger'
  | 'news_crew';

export type BystanderBehavior = 'idle' | 'stroll' | 'film' | 'dive' | 'apology_react';

const ARCHETYPE_MESH_NAMES: Record<BystanderArchetype, string> = {
  commuter: 'Bystander_Commuter',
  filmer: 'Bystander_Filmer',
  road_crew: 'Bystander_RoadCrew',
  jogger: 'Bystander_Jogger',
  news_crew: 'Bystander_NewsCrew',
};

const ARCHETYPE_ORDER: readonly BystanderArchetype[] = [
  'commuter',
  'filmer',
  'road_crew',
  'jogger',
  'news_crew',
];

const CULL_DIST_SQ = 96 * 96;
const SIM_DIST_SQ = 68 * 68;
const MAX_FLYING_CUPS = 20;
const APOLOGY_REACT_SEC = 2.4;

interface BystanderAgent {
  archetype: BystanderArchetype;
  archetypeSlot: number;
  behavior: BystanderBehavior;
  homePos: THREE.Vector3;
  pos: THREE.Vector3;
  forward: THREE.Vector3;
  homeForward: THREE.Vector3;
  strollTangent: THREE.Vector3;
  strollPhase: number;
  strollAmp: number;
  strollSpeed: number;
  walkPhase: number;
  panicTimer: number;
  panicSpeedScale: number;
  reactTimer: number;
  appeasedCooldown: number;
  diveCooldown: number;
  diveDir: THREE.Vector3;
  flashTimer: number;
  phaseOffset: number;
  scale: number;
  cupLaunched: boolean;
}

interface FlyingCup {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  spin: THREE.Vector3;
  age: number;
  maxAge: number;
}

function createFallbackPersonGeo(): THREE.BufferGeometry {
  const geo = new THREE.CapsuleGeometry(0.24, 1.05, 3, 6);
  geo.translate(0, 0.78, 0);
  return geo;
}

function createFallbackCupGeo(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.085, 0.068, 0.22, 6);
  geo.translate(0, 0.11, 0);
  return geo;
}

function attachBystanderAnimShader(mat: THREE.MeshStandardMaterial): void {
  mat.customProgramCacheKey = () => 'bystander-instanced-anim-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute vec4 aAnim;
         varying float vBystanderFlash;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vBystanderFlash = aAnim.w;
         float walkP = aAnim.x;
         float panic01 = clamp(aAnim.y, 0.0, 1.0);
         float react01 = clamp(aAnim.z, 0.0, 1.0);
         float h01 = clamp((position.y - 0.1) / 1.55, 0.0, 1.0);
         // Subtle walk stride bob & shoulder sway
         transformed.y += abs(sin(walkP)) * 0.055 * (1.0 - panic01 * 0.4);
         transformed.z += sin(walkP) * (position.x > 0.0 ? 1.0 : -1.0) * 0.08 * (1.0 - h01) * (1.0 - panic01);
         // Panic tuck & forward flail when diving away from truck
         transformed.x += sin(walkP * 2.2) * 0.07 * panic01 * h01;
         transformed.z -= panic01 * h01 * 0.18;
         // Apology shrug bounce ("I'm Sorrry!" witness reaction)
         transformed.y += abs(sin(react01 * 9.4247)) * 0.11 * react01;
         transformed.x *= 1.0 + 0.08 * react01 * step(0.45, h01);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         varying float vBystanderFlash;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
         totalEmissiveRadiance += vec3(0.95, 0.98, 1.0) * clamp(vBystanderFlash, 0.0, 1.0) * 0.85;`,
      );
  };
}

/**
 * 5-archetype stylized PNW crowd rendered via InstancedMesh (6 draw calls total
 * for 65 animated people + 20 flying startled coffee cups, down from ~100 draw calls!).
 */
export class BystanderCrowd {
  readonly group = new THREE.Group();
  private readonly agents: BystanderAgent[] = [];
  private readonly cups: FlyingCup[] = [];
  private readonly archetypeMeshes = new Map<BystanderArchetype, THREE.InstancedMesh>();
  private readonly archetypeAnimAttrs = new Map<BystanderArchetype, THREE.InstancedBufferAttribute>();
  private readonly archetypeCounts = new Map<BystanderArchetype, number>();
  private cupMesh!: THREE.InstancedMesh;
  private sharedMat: THREE.MeshStandardMaterial;
  private cupMat: THREE.MeshStandardMaterial;
  private nextCupIdx = 0;

  // Scratch math objects (zero allocations per frame)
  private readonly _up = new THREE.Vector3();
  private readonly _away = new THREE.Vector3();
  private readonly _fwd = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _projected = new THREE.Vector3();
  private readonly _dummyPos = new THREE.Vector3();
  private readonly _dummyScale = new THREE.Vector3();
  private readonly _dummyQuat = new THREE.Quaternion();
  private readonly _tiltQuat = new THREE.Quaternion();
  private readonly _axisX = new THREE.Vector3(1, 0, 0);
  private readonly _mat4 = new THREE.Matrix4();
  private readonly _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(scene: THREE.Scene) {
    this.group.name = 'BystanderCrowdGroup';
    scene.add(this.group);

    this.sharedMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.74,
      metalness: 0.05,
    });
    attachBystanderAnimShader(this.sharedMat);

    this.cupMat = new THREE.MeshStandardMaterial({
      color: 0xf6f3ea,
      roughness: 0.65,
      metalness: 0.04,
    });

    this.populateAgents();

    // Build fallback instanced meshes immediately (replaced seamlessly once bystanders.glb loads)
    const fallbackGeo = createFallbackPersonGeo();
    this.rebuildInstancedMeshes(
      {
        commuter: fallbackGeo,
        filmer: fallbackGeo,
        road_crew: fallbackGeo,
        jogger: fallbackGeo,
        news_crew: fallbackGeo,
      },
      createFallbackCupGeo(),
      this.sharedMat,
    );

    for (let i = 0; i < MAX_FLYING_CUPS; i++) {
      this.cups.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        spin: new THREE.Vector3(),
        age: 0,
        maxAge: 2.2,
      });
    }
  }

  private populateAgents(): void {
    const spots: Array<{ lat: number; lon: number; archetype: BystanderArchetype; stroll: boolean }> = [];

    // Equatorial main strip near downtown & gas station
    for (let i = 0; i < 14; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const arch: BystanderArchetype =
        i % 5 === 0 ? 'news_crew' : i % 4 === 0 ? 'road_crew' : i % 3 === 0 ? 'filmer' : i % 2 === 0 ? 'commuter' : 'jogger';
      spots.push({ lat: side * 0.114, lon: 0.48 + i * 0.026, archetype: arch, stroll: arch === 'jogger' || arch === 'commuter' });
    }
    // Neon strip / downtown core sidewalk loops
    for (let i = 0; i < 22; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const arch: BystanderArchetype =
        i % 6 === 0 ? 'news_crew' : i % 3 === 0 ? 'filmer' : i % 2 === 0 ? 'commuter' : 'jogger';
      spots.push({ lat: side * 0.112, lon: 1.40 + i * 0.062, archetype: arch, stroll: arch === 'jogger' || i % 4 === 1 });
    }
    // Port / Harbor approach
    for (let i = 0; i < 15; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const arch: BystanderArchetype =
        i % 3 === 0 ? 'road_crew' : i % 3 === 1 ? 'commuter' : 'filmer';
      spots.push({ lat: side * 0.116, lon: -2.62 + i * 0.068, archetype: arch, stroll: arch === 'commuter' });
    }
    // Scenic meridian / timberline crossing
    for (let i = 0; i < 14; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const arch: BystanderArchetype =
        i % 4 === 0 ? 'news_crew' : i % 3 === 0 ? 'road_crew' : i % 2 === 0 ? 'jogger' : 'filmer';
      spots.push({ lat: 0.36 + i * 0.085, lon: side * 0.106, archetype: arch, stroll: arch === 'jogger' });
    }

    const counters: Record<BystanderArchetype, number> = {
      commuter: 0,
      filmer: 0,
      road_crew: 0,
      jogger: 0,
      news_crew: 0,
    };

    spots.forEach((spot, idx) => {
      const heading = spot.lat >= 0 ? Math.PI : 0;
      const m = surfaceTransformMatrix(spot.lat, spot.lon, heading, 0);
      const homePos = surfacePoint(spot.lat, spot.lon, 0);
      const basisFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(
        new THREE.Quaternion().setFromRotationMatrix(m),
      );
      const up = homePos.clone().normalize();
      const strollTangent = new THREE.Vector3().crossVectors(up, basisFwd).normalize();

      const slot = counters[spot.archetype]++;
      this.agents.push({
        archetype: spot.archetype,
        archetypeSlot: slot,
        behavior: spot.stroll ? 'stroll' : spot.archetype === 'filmer' || spot.archetype === 'news_crew' ? 'film' : 'idle',
        homePos,
        pos: homePos.clone(),
        forward: basisFwd.clone(),
        homeForward: basisFwd,
        strollTangent,
        strollPhase: idx * 0.73,
        strollAmp: spot.archetype === 'jogger' ? 4.8 : 2.6,
        strollSpeed: spot.archetype === 'jogger' ? 1.05 : 0.45,
        walkPhase: idx * 1.1,
        panicTimer: 0,
        panicSpeedScale: 1,
        reactTimer: 0,
        appeasedCooldown: 0,
        diveCooldown: 0,
        diveDir: new THREE.Vector3(),
        flashTimer: 0,
        phaseOffset: idx * 0.91,
        scale: 0.92 + ((idx * 37) % 17) * 0.01,
        cupLaunched: false,
      });
    });

    for (const arch of ARCHETYPE_ORDER) {
      this.archetypeCounts.set(arch, counters[arch]);
    }
  }

  private rebuildInstancedMeshes(
    geos: Record<BystanderArchetype, THREE.BufferGeometry>,
    cupGeo: THREE.BufferGeometry,
    baseMat: THREE.MeshStandardMaterial,
  ): void {
    // Clean old meshes from group
    for (const m of this.archetypeMeshes.values()) {
      this.group.remove(m);
    }
    this.archetypeMeshes.clear();
    this.archetypeAnimAttrs.clear();
    if (this.cupMesh) {
      this.group.remove(this.cupMesh);
    }

    for (const arch of ARCHETYPE_ORDER) {
      const count = Math.max(1, this.archetypeCounts.get(arch) ?? 0);
      const geo = geos[arch].clone();
      const animArray = new Float32Array(count * 4);
      const animAttr = new THREE.InstancedBufferAttribute(animArray, 4);
      animAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aAnim', animAttr);

      const inst = new THREE.InstancedMesh(geo, baseMat, count);
      inst.name = `Bystanders_${arch}`;
      inst.frustumCulled = false;
      inst.castShadow = false;
      inst.receiveShadow = false;
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i = 0; i < count; i++) {
        inst.setMatrixAt(i, this._zeroMat);
      }
      inst.instanceMatrix.needsUpdate = true;

      this.group.add(inst);
      this.archetypeMeshes.set(arch, inst);
      this.archetypeAnimAttrs.set(arch, animAttr);
    }

    this.cupMesh = new THREE.InstancedMesh(cupGeo, this.cupMat, MAX_FLYING_CUPS);
    this.cupMesh.name = 'Bystanders_StartledCups';
    this.cupMesh.frustumCulled = false;
    this.cupMesh.castShadow = false;
    this.cupMesh.receiveShadow = false;
    this.cupMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_FLYING_CUPS; i++) {
      this.cupMesh.setMatrixAt(i, this._zeroMat);
    }
    this.cupMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.cupMesh);
  }

  async load(): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(versionedAssetUrl('/assets/models/bystanders.glb'));
      const foundGeos: Partial<Record<BystanderArchetype, THREE.BufferGeometry>> = {};
      let cupGeo: THREE.BufferGeometry | null = null;
      let atlasMat: THREE.MeshStandardMaterial | null = null;

      gltf.scene.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return;
        const mesh = obj as THREE.Mesh;
        for (const arch of ARCHETYPE_ORDER) {
          if (mesh.name.startsWith(ARCHETYPE_MESH_NAMES[arch])) {
            foundGeos[arch] = mesh.geometry;
            if (!atlasMat && (mesh.material as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
              atlasMat = (mesh.material as THREE.MeshStandardMaterial).clone();
              atlasMat.roughness = 0.72;
              atlasMat.metalness = 0.05;
              attachBystanderAnimShader(atlasMat);
              if (atlasMat.map) {
                atlasMat.map.magFilter = THREE.NearestFilter;
                atlasMat.map.minFilter = THREE.NearestMipmapLinearFilter;
                atlasMat.map.needsUpdate = true;
              }
            }
          }
        }
        if (mesh.name.startsWith('StartledProp_Coffee')) {
          cupGeo = mesh.geometry;
        }
      });

      const allReady = ARCHETYPE_ORDER.every((arch) => Boolean(foundGeos[arch]));
      if (allReady && atlasMat) {
        this.sharedMat = atlasMat;
        if ((atlasMat as THREE.MeshStandardMaterial).map) {
          this.cupMat = new THREE.MeshStandardMaterial({
            map: (atlasMat as THREE.MeshStandardMaterial).map,
            roughness: 0.65,
            metalness: 0.05,
          });
        }
        this.rebuildInstancedMeshes(
          foundGeos as Record<BystanderArchetype, THREE.BufferGeometry>,
          cupGeo ?? createFallbackCupGeo(),
          this.sharedMat,
        );
      }
    } catch (err) {
      console.warn('BystanderCrowd: bystanders.glb unavailable, keeping fallback crowd', err);
    }
  }

  getStats(): {
    agentCount: number;
    drawCalls: number;
    byBehavior: Record<BystanderBehavior, number>;
  } {
    const byBehavior: Record<BystanderBehavior, number> = {
      idle: 0,
      stroll: 0,
      film: 0,
      dive: 0,
      apology_react: 0,
    };
    for (const a of this.agents) {
      byBehavior[a.behavior] += 1;
    }
    return {
      agentCount: this.agents.length,
      drawCalls: this.archetypeMeshes.size + 1,
      byBehavior,
    };
  }

  private launchStartledCup(agent: BystanderAgent, up: THREE.Vector3): void {
    const cup = this.cups[this.nextCupIdx];
    this.nextCupIdx = (this.nextCupIdx + 1) % this.cups.length;
    cup.active = true;
    cup.age = 0;
    cup.maxAge = 2.1;
    cup.pos.copy(agent.pos).addScaledVector(up, 1.35);
    cup.vel
      .copy(up)
      .multiplyScalar(7.5 + (this.nextCupIdx % 3) * 1.4)
      .addScaledVector(agent.diveDir, 2.8);
    cup.rot.set(0, 0, 0);
    cup.spin.set(9.5, 6.2, -7.8);
  }

  scatterFrom(origin: THREE.Vector3, radius = 30, highIntensity = false): void {
    const rSq = radius * radius;
    for (const a of this.agents) {
      if (a.pos.distanceToSquared(origin) < rSq) {
        this._up.copy(a.pos).normalize();
        this._away.copy(a.pos).sub(origin);
        this._away.addScaledVector(this._up, -this._away.dot(this._up));
        if (this._away.lengthSq() < 1e-4) this._away.set(1, 0, 0);
        a.diveDir.copy(this._away.normalize());
        a.panicTimer = Math.max(a.panicTimer, highIntensity ? 3.6 : 2.8);
        a.panicSpeedScale = highIntensity ? Math.max(a.panicSpeedScale, 1.32) : Math.max(a.panicSpeedScale, 1.0);
        a.behavior = 'dive';
        const cupEligible =
          a.archetype === 'commuter' ||
          a.archetype === 'filmer' ||
          (highIntensity && a.archetype === 'news_crew');
        if (!a.cupLaunched && cupEligible) {
          a.cupLaunched = true;
          this.launchStartledCup(a, this._up);
        }
      }
    }
  }

  /**
   * Nearby panicked/startled bystanders pause, turn toward the truck, and throw up an
   * exasperated shrug/thumbs-up when the player yells "I'M SORRRY!".
   * Returns how many newly appeased witnesses reacted (capped per shout).
   */
  reactToApology(origin: THREE.Vector3, radius = 34): number {
    const rSq = radius * radius;
    let count = 0;
    for (const a of this.agents) {
      if (a.pos.distanceToSquared(origin) > rSq) continue;
      if (a.appeasedCooldown > 0) continue;
      this._up.copy(a.pos).normalize();
      this._away.copy(origin).sub(a.pos);
      this._away.addScaledVector(this._up, -this._away.dot(this._up));
      if (this._away.lengthSq() > 1e-4) {
        a.forward.copy(this._away.normalize());
      }
      a.panicTimer = 0;
      a.panicSpeedScale = 1;
      a.reactTimer = APOLOGY_REACT_SEC;
      a.appeasedCooldown = 8.0;
      a.behavior = 'apology_react';
      count += 1;
      if (count >= 6) break;
    }
    return count;
  }

  update(
    dt: number,
    truckPos: THREE.Vector3,
    timeSec: number,
    truckVel?: THREE.Vector3,
  ): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    const lerpAlpha = 1 - Math.exp(-1.9 * safeDt);
    const hasVel = Boolean(truckVel && truckVel.lengthSq() > 4.0);

    for (const a of this.agents) {
      if (a.appeasedCooldown > 0) a.appeasedCooldown = Math.max(0, a.appeasedCooldown - safeDt);
      if (a.diveCooldown > 0) a.diveCooldown = Math.max(0, a.diveCooldown - safeDt);
      if (a.flashTimer > 0) a.flashTimer = Math.max(0, a.flashTimer - safeDt * 3.5);

      const distSq = a.pos.distanceToSquared(truckPos);
      const inst = this.archetypeMeshes.get(a.archetype);
      const animAttr = this.archetypeAnimAttrs.get(a.archetype);
      if (!inst || !animAttr) continue;

      if (distSq >= CULL_DIST_SQ) {
        inst.setMatrixAt(a.archetypeSlot, this._zeroMat);
        continue;
      }

      if (distSq > SIM_DIST_SQ && a.panicTimer <= 0 && a.reactTimer <= 0) {
        // Distant visible bystanders keep cheap grounded pose
        this._up.copy(a.pos).normalize();
        this._fwd.copy(parallelTransportForward(a.forward, this._up));
        const basis = surfaceBasis(a.pos, this._fwd);
        this._dummyScale.setScalar(a.scale);
        this._mat4.compose(a.pos, basis.quaternion, this._dummyScale);
        inst.setMatrixAt(a.archetypeSlot, this._mat4);
        continue;
      }

      this._up.copy(a.pos).normalize();

      // Anticipatory dive check against projected truck path
      if (hasVel && truckVel && a.diveCooldown <= 0) {
        this._projected.copy(truckPos).addScaledVector(truckVel, 0.6);
        const projDistSq = a.pos.distanceToSquared(this._projected);
        if (projDistSq < 13 * 13 || distSq < 12 * 12) {
          this._away.copy(a.pos).sub(this._projected);
          this._away.addScaledVector(this._up, -this._away.dot(this._up));
          // Push perpendicular to truck travel vector so crowd dives out of the lane cleanly
          this._right.crossVectors(truckVel, this._up);
          if (this._right.lengthSq() > 1e-4) {
            this._right.normalize();
            const side = this._away.dot(this._right) >= 0 ? 1 : -1;
            a.diveDir.copy(this._right).multiplyScalar(side);
          } else if (this._away.lengthSq() > 1e-4) {
            a.diveDir.copy(this._away.normalize());
          } else {
            a.diveDir.set(1, 0, 0);
          }
          a.panicTimer = Math.max(a.panicTimer, 2.2);
          a.reactTimer = 0;
          a.diveCooldown = 3.5;
          a.behavior = 'dive';
          if (!a.cupLaunched && (a.archetype === 'commuter' || a.archetype === 'filmer')) {
            a.cupLaunched = true;
            this.launchStartledCup(a, this._up);
          }
        }
      } else if (distSq < 13 * 13 && a.panicTimer <= 0 && a.reactTimer <= 0) {
        this._away.copy(a.pos).sub(truckPos);
        this._away.addScaledVector(this._up, -this._away.dot(this._up));
        if (this._away.lengthSq() > 1e-4) a.diveDir.copy(this._away.normalize());
        a.panicTimer = 2.0;
        a.behavior = 'dive';
      }

      let panic01 = 0;
      let react01 = 0;
      let diveTilt = 0;
      let hopAlt = 0;

      if (a.reactTimer > 0) {
        a.reactTimer = Math.max(0, a.reactTimer - safeDt);
        a.behavior = 'apology_react';
        react01 = Math.min(1, a.reactTimer / APOLOGY_REACT_SEC);
        a.walkPhase += safeDt * 3.0;
        if (a.reactTimer <= 0) {
          a.cupLaunched = false;
          a.behavior = a.archetype === 'filmer' || a.archetype === 'news_crew' ? 'film' : 'idle';
        }
      } else if (a.panicTimer > 0) {
        a.panicTimer = Math.max(0, a.panicTimer - safeDt);
        a.behavior = 'dive';
        panic01 = Math.min(1, a.panicTimer / 1.4);
        a.walkPhase += safeDt * 16.0;
        const maxMoveSq = a.panicSpeedScale > 1.1 ? 81 : 49;
        const moveDist = a.pos.distanceToSquared(a.homePos) < maxMoveSq ? 5.6 * a.panicSpeedScale * safeDt : 0;
        a.pos.addScaledVector(a.diveDir, moveDist).normalize().multiplyScalar(PLANET_RADIUS);
        a.forward.copy(a.diveDir);
        const hopPhase = a.panicTimer * (a.panicSpeedScale > 1.1 ? 6.4 : 5.2);
        hopAlt = Math.abs(Math.sin(hopPhase)) * (a.panicSpeedScale > 1.1 ? 0.78 : 0.62) * panic01;
        diveTilt = 0.42 * panic01;
        if (a.panicTimer <= 0) {
          a.panicSpeedScale = 1;
          a.cupLaunched = false;
          a.behavior = a.archetype === 'filmer' || a.archetype === 'news_crew' ? 'film' : 'idle';
        }
      } else if (
        (a.archetype === 'filmer' || a.archetype === 'news_crew') &&
        distSq < 46 * 46 &&
        distSq >= 12 * 12
      ) {
        a.behavior = 'film';
        this._away.copy(truckPos).sub(a.pos);
        this._away.addScaledVector(this._up, -this._away.dot(this._up));
        if (this._away.lengthSq() > 1e-4) a.forward.copy(this._away.normalize());
        a.walkPhase += safeDt * 2.2;
        // Occasional camera flash toward the oncoming skull truck!
        if (Math.sin(timeSec * 3.1 + a.phaseOffset * 5.0) > 0.96) {
          a.flashTimer = 1.0;
        }
      } else if (a.archetype === 'jogger' || (a.archetype === 'commuter' && a.strollAmp > 0)) {
        a.behavior = 'stroll';
        a.strollPhase += safeDt * a.strollSpeed;
        const offset = Math.sin(a.strollPhase) * a.strollAmp;
        const dirSign = Math.cos(a.strollPhase) >= 0 ? 1 : -1;
        this._dummyPos
          .copy(a.homePos)
          .addScaledVector(a.strollTangent, offset)
          .normalize()
          .multiplyScalar(PLANET_RADIUS);
        a.pos.lerp(this._dummyPos, Math.min(1, safeDt * 8.0)).normalize().multiplyScalar(PLANET_RADIUS);
        a.forward.copy(a.strollTangent).multiplyScalar(dirSign);
        a.walkPhase += safeDt * (a.archetype === 'jogger' ? 11.5 : 5.2);
      } else {
        a.behavior = 'idle';
        a.pos.lerp(a.homePos, lerpAlpha).normalize().multiplyScalar(PLANET_RADIUS);
        a.forward.copy(parallelTransportForward(a.homeForward, this._up));
        a.walkPhase += safeDt * 1.8;
      }

      this._up.copy(a.pos).normalize();
      this._fwd.copy(parallelTransportForward(a.forward, this._up));
      const basis = surfaceBasis(a.pos, this._fwd);
      this._dummyPos.copy(a.pos).addScaledVector(this._up, hopAlt);
      this._dummyQuat.copy(basis.quaternion);
      if (diveTilt > 0.01) {
        this._tiltQuat.setFromAxisAngle(this._axisX, -diveTilt);
        this._dummyQuat.multiply(this._tiltQuat);
      }
      this._dummyScale.setScalar(a.scale);
      this._mat4.compose(this._dummyPos, this._dummyQuat, this._dummyScale);
      inst.setMatrixAt(a.archetypeSlot, this._mat4);

      const baseIdx = a.archetypeSlot * 4;
      const arr = animAttr.array as Float32Array;
      arr[baseIdx] = a.walkPhase;
      arr[baseIdx + 1] = panic01;
      arr[baseIdx + 2] = react01;
      arr[baseIdx + 3] = a.flashTimer;
    }

    for (const inst of this.archetypeMeshes.values()) {
      inst.instanceMatrix.needsUpdate = true;
    }
    for (const attr of this.archetypeAnimAttrs.values()) {
      attr.needsUpdate = true;
    }

    // Update pooled flying startled coffee cups
    let cupsDirty = false;
    for (let i = 0; i < this.cups.length; i++) {
      const c = this.cups[i];
      if (!c.active) continue;
      cupsDirty = true;
      c.age += safeDt;
      if (c.age >= c.maxAge) {
        c.active = false;
        this._cupScaleHidden(i);
        continue;
      }
      this._up.copy(c.pos).normalize();
      c.vel.addScaledVector(this._up, -PLANET_GRAVITY * 0.85 * safeDt);
      c.pos.addScaledVector(c.vel, safeDt);
      const len = c.pos.length();
      if (len < PLANET_RADIUS + 0.08) {
        c.pos.multiplyScalar((PLANET_RADIUS + 0.08) / Math.max(1, len));
        c.vel.multiplyScalar(0.35);
      }
      c.rot.x += c.spin.x * safeDt;
      c.rot.y += c.spin.y * safeDt;
      c.rot.z += c.spin.z * safeDt;
      this._dummyQuat.setFromEuler(c.rot);
      const shrink = c.age > c.maxAge - 0.35 ? (c.maxAge - c.age) / 0.35 : 1.0;
      this._dummyScale.setScalar(1.35 * shrink);
      this._mat4.compose(c.pos, this._dummyQuat, this._dummyScale);
      this.cupMesh.setMatrixAt(i, this._mat4);
    }
    if (cupsDirty) {
      this.cupMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private _cupScaleHidden(idx: number): void {
    this.cupMesh.setMatrixAt(idx, this._zeroMat);
  }

  reset(): void {
    for (const a of this.agents) {
      a.pos.copy(a.homePos);
      a.forward.copy(a.homeForward);
      a.behavior = a.strollSpeed > 0 ? 'stroll' : a.archetype === 'filmer' || a.archetype === 'news_crew' ? 'film' : 'idle';
      a.panicTimer = 0;
      a.panicSpeedScale = 1;
      a.reactTimer = 0;
      a.appeasedCooldown = 0;
      a.diveCooldown = 0;
      a.flashTimer = 0;
      a.cupLaunched = false;
    }
    for (let i = 0; i < this.cups.length; i++) {
      this.cups[i].active = false;
      this._cupScaleHidden(i);
    }
    this.nextCupIdx = 0;
    this.cupMesh.instanceMatrix.needsUpdate = true;
  }
}
