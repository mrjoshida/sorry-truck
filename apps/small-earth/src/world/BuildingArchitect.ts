import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { GraphicsQuality } from '@sorry-truck/shared/core/GraphicsQuality';
import { surfacePoint, surfaceTransformMatrix } from './PlanetMath';
import {
  BUILDING_COLLAPSE_DURATION,
  BUILDING_COLLAPSE_TILT_RAD,
  BUILDING_DEBRIS_POOL_SIZE,
  BUILDING_DEMOLISHABLE_MAX_HEIGHT,
  BUILDING_IMPACT_COOLDOWN,
  BUILDING_MAX_STAGE,
  BUILDING_MIN_IMPACT_SPEED,
  BUILDING_RUBBLE_POOL_SIZE,
  BUILDING_SHUDDER_DURATION,
  BUILDING_STAGE2_TILT_RAD,
  BUILDING_VISIBILITY_DIST,
  evaluateBuildingStageImpact,
  selectFacadeFace,
  stepSphericalDebris,
  type BuildingCollider,
  type BuildingDestructionEvent,
  type BuildingStyle,
  type NearestBuildingOptions,
  type StageImpactEvaluation,
} from './buildings/BuildingDamageMath';
import {
  STYLE_DEBRIS_COLORS,
  STYLE_RUBBLE_TINT,
  VertexColorBuilder,
  buildDowntownDetails,
  buildHouseDetails,
  createBuildingSharedGeometries,
  createBuildingSharedMaterials,
  makeFacadePbrMaps,
  type BuildingSharedGeometries,
  type BuildingSharedMaterials,
  type FacadePbrMaps,
} from './buildings/BuildingFacadeAssets';

export * from './buildings/BuildingDamageMath';

interface RapierBodyLike {
  setTranslation?: (translation: { x: number; y: number; z: number }, wakeUp: boolean) => void;
}

interface RapierColliderLike {
  setEnabled?: (enabled: boolean) => void;
}

interface BuildingRecord {
  id: number;
  style: BuildingStyle;
  root: THREE.Group;
  facadeMesh: THREE.Mesh;
  staticTrimMesh: THREE.Mesh;
  stage1Mesh: THREE.Mesh;
  stage2Mesh: THREE.Mesh;
  scorchDecal: THREE.Mesh;
  collider: BuildingCollider;
  bodyHandle: RapierBodyLike | null;
  colliderHandle: RapierColliderLike | null;
  baseVisualPos: THREE.Vector3;
  baseVisualQuat: THREE.Quaternion;
  baseColPos: THREE.Vector3;
  up: THREE.Vector3;
  w: number;
  h: number;
  d: number;
  roofExtraH: number;
  demolishable: boolean;
  stage: number;
  cooldownRemaining: number;
  shudderTimer: number;
  shudderAmp: number;
  shudderAxisLocal: THREE.Vector3;
  shudderShiftLocal: THREE.Vector3;
  collapsing: boolean;
  collapseProgress: number;
  tiltAngleCurrent: number;
  tiltAngleTarget: number;
  tiltAxisLocal: THREE.Vector3;
  rubbleIndex: number;
  rubbleColor: number;
  debrisColors: number[];
}

/**
 * Draw-call compressed architectural builder & visceral 3-stage demolition controller.
 * Each building renders as <= 4 visible meshes (facade UV box + merged static trim +
 * merged stage1 + merged stage2; hidden scorch decal swaps in when stage1 shatters).
 * Debris slabs (320) and Stage 3 rubble mounds (192) use 1 shared InstancedMesh each.
 */
export class BuildingArchitect {
  readonly colliders: BuildingCollider[] = [];

  private readonly scene: THREE.Scene;
  private readonly world: RAPIER.World;
  private readonly rapier: typeof RAPIER;
  private readonly geos: BuildingSharedGeometries;
  private readonly mats: BuildingSharedMaterials;
  private readonly buildings: BuildingRecord[] = [];

  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly debrisPos = new Float32Array(BUILDING_DEBRIS_POOL_SIZE * 3);
  private readonly debrisVel = new Float32Array(BUILDING_DEBRIS_POOL_SIZE * 3);
  private readonly debrisRot = new Float32Array(BUILDING_DEBRIS_POOL_SIZE * 3);
  private readonly debrisAng = new Float32Array(BUILDING_DEBRIS_POOL_SIZE * 3);
  private readonly debrisScale = new Float32Array(BUILDING_DEBRIS_POOL_SIZE);
  private readonly debrisAge = new Float32Array(BUILDING_DEBRIS_POOL_SIZE);
  private readonly debrisLife = new Float32Array(BUILDING_DEBRIS_POOL_SIZE);
  private readonly debrisActive = new Uint8Array(BUILDING_DEBRIS_POOL_SIZE);
  private debrisCursor = 0;
  private activeDebrisCount = 0;

  private readonly rubbleMoundMesh: THREE.InstancedMesh;
  private rubbleCursor = 0;
  private activeRubbleCount = 0;

  private readonly _pos = new THREE.Vector3();
  private readonly _vel = new THREE.Vector3();
  private readonly _scale = new THREE.Vector3();
  private readonly _euler = new THREE.Euler();
  private readonly _quat = new THREE.Quaternion();
  private readonly _tiltQuat = new THREE.Quaternion();
  private readonly _shudderQuat = new THREE.Quaternion();
  private readonly _invBaseQuat = new THREE.Quaternion();
  private readonly _localVec = new THREE.Vector3();
  private readonly _worldOffset = new THREE.Vector3();
  private readonly _mat4 = new THREE.Matrix4();
  private readonly _color = new THREE.Color();
  private readonly _up = new THREE.Vector3();
  private readonly _tangentA = new THREE.Vector3();
  private readonly _tangentB = new THREE.Vector3();
  private ultraPbrMaps: Partial<Record<BuildingStyle, FacadePbrMaps | null>> | null = null;

  constructor(scene: THREE.Scene, world: RAPIER.World, rapier: typeof RAPIER) {
    this.scene = scene;
    this.world = world;
    this.rapier = rapier;

    this.geos = createBuildingSharedGeometries();
    this.mats = createBuildingSharedMaterials();

    this.debrisMesh = new THREE.InstancedMesh(
      this.geos.rubbleChunk,
      this.mats.debris,
      BUILDING_DEBRIS_POOL_SIZE,
    );
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.castShadow = false;
    this.debrisMesh.receiveShadow = false;
    this.debrisMesh.visible = false;

    this.rubbleMoundMesh = new THREE.InstancedMesh(
      this.geos.rubbleMound,
      this.mats.rubbleMound,
      BUILDING_RUBBLE_POOL_SIZE,
    );
    this.rubbleMoundMesh.frustumCulled = false;
    this.rubbleMoundMesh.castShadow = false;
    this.rubbleMoundMesh.receiveShadow = true;
    this.rubbleMoundMesh.visible = false;

    this._mat4.makeScale(0, 0, 0);
    this._color.setHex(0x888888);
    for (let i = 0; i < BUILDING_DEBRIS_POOL_SIZE; i++) {
      this.debrisMesh.setMatrixAt(i, this._mat4);
      this.debrisMesh.setColorAt(i, this._color);
    }
    for (let i = 0; i < BUILDING_RUBBLE_POOL_SIZE; i++) {
      this.rubbleMoundMesh.setMatrixAt(i, this._mat4);
      this.rubbleMoundMesh.setColorAt(i, this._color);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
    this.rubbleMoundMesh.instanceMatrix.needsUpdate = true;
    if (this.rubbleMoundMesh.instanceColor) this.rubbleMoundMesh.instanceColor.needsUpdate = true;

    this.scene.add(this.debrisMesh);
    this.scene.add(this.rubbleMoundMesh);
  }

  get sharedGeometryCount(): number {
    return Object.keys(this.geos).length;
  }

  get drawCallsPerBuilding(): number {
    return 4;
  }

  get activeDebris(): number {
    return this.activeDebrisCount;
  }

  get activeRubbleMounds(): number {
    return this.activeRubbleCount;
  }

  spawnDetailedBuilding(
    lat: number,
    lon: number,
    heading: number,
    w: number,
    h: number,
    d: number,
    style: BuildingStyle,
  ): number {
    const buildingId = this.buildings.length;
    const demolishable = h <= BUILDING_DEMOLISHABLE_MAX_HEIGHT;
    const root = new THREE.Group();

    const facadeMat =
      style === 'house'
        ? this.mats.houseFacades[buildingId % this.mats.houseFacades.length]
        : this.mats.facades[style];

    const facadeMesh = new THREE.Mesh(this.geos.unitBox, facadeMat);
    facadeMesh.scale.set(w, h, d);
    facadeMesh.position.set(0, h / 2, 0);
    facadeMesh.castShadow = true;
    facadeMesh.receiveShadow = true;
    root.add(facadeMesh);

    const staticBuilder = new VertexColorBuilder();
    const stage1Builder = new VertexColorBuilder();
    const stage2Builder = new VertexColorBuilder();

    const roofExtraH =
      style === 'house'
        ? buildHouseDetails(this.geos, staticBuilder, stage1Builder, stage2Builder, w, h, d)
        : buildDowntownDetails(
            this.geos,
            staticBuilder,
            stage1Builder,
            stage2Builder,
            w,
            h,
            d,
            style,
            buildingId,
          );

    const staticTrimMesh = new THREE.Mesh(staticBuilder.build(), this.mats.trimVertex);
    staticTrimMesh.castShadow = false;
    staticTrimMesh.receiveShadow = true;

    const stage1Mesh = new THREE.Mesh(stage1Builder.build(), this.mats.stage1Vertex);
    stage1Mesh.castShadow = false;
    stage1Mesh.receiveShadow = false;

    const stage2Mesh = new THREE.Mesh(stage2Builder.build(), this.mats.stage2Vertex);
    stage2Mesh.castShadow = false;
    stage2Mesh.receiveShadow = false;

    const scorchDecal = new THREE.Mesh(this.geos.decalPlane, this.mats.scorchDecal);
    scorchDecal.visible = false;

    root.add(staticTrimMesh, stage1Mesh, stage2Mesh, scorchDecal);

    const visualMat = surfaceTransformMatrix(lat, lon, heading, 0);
    const baseVisualPos = new THREE.Vector3().setFromMatrixPosition(visualMat);
    const baseVisualQuat = new THREE.Quaternion().setFromRotationMatrix(visualMat);
    root.position.copy(baseVisualPos);
    root.quaternion.copy(baseVisualQuat);
    this.scene.add(root);

    const hx = w / 2;
    const hy = h / 2;
    const hz = d / 2;
    const colPos = surfacePoint(lat, lon, hy);
    const colMat = surfaceTransformMatrix(lat, lon, heading, hy);
    const q = new THREE.Quaternion().setFromRotationMatrix(colMat);
    const rb = this.world.createRigidBody(
      this.rapier.RigidBodyDesc.fixed()
        .setTranslation(colPos.x, colPos.y, colPos.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
    ) as RapierBodyLike;
    const rapierCol = this.world.createCollider(
      this.rapier.ColliderDesc.cuboid(hx, hy, hz).setRestitution(0.25),
      rb as RAPIER.RigidBody,
    ) as RapierColliderLike;

    const right = new THREE.Vector3().setFromMatrixColumn(colMat, 0).normalize();
    const forward = new THREE.Vector3().setFromMatrixColumn(colMat, 2).negate().normalize();
    const up = colPos.lengthSq() > 1e-6 ? colPos.clone().normalize() : new THREE.Vector3(0, 1, 0);

    const collider: BuildingCollider = {
      pos: colPos,
      right,
      forward,
      hx,
      hz,
      radius: Math.hypot(hx, hz),
      height: h,
      buildingId,
      demolishable,
      demolished: false,
    };
    this.colliders.push(collider);

    this.buildings.push({
      id: buildingId,
      style,
      root,
      facadeMesh,
      staticTrimMesh,
      stage1Mesh,
      stage2Mesh,
      scorchDecal,
      collider,
      bodyHandle: rb ?? null,
      colliderHandle: rapierCol ?? null,
      baseVisualPos,
      baseVisualQuat,
      baseColPos: colPos.clone(),
      up,
      w,
      h,
      d,
      roofExtraH,
      demolishable,
      stage: 0,
      cooldownRemaining: 0,
      shudderTimer: 0,
      shudderAmp: 0,
      shudderAxisLocal: new THREE.Vector3(1, 0, 0),
      shudderShiftLocal: new THREE.Vector3(0, 0, -1),
      collapsing: false,
      collapseProgress: 0,
      tiltAngleCurrent: 0,
      tiltAngleTarget: 0,
      tiltAxisLocal: new THREE.Vector3(1, 0, 0),
      rubbleIndex: -1,
      rubbleColor: STYLE_RUBBLE_TINT[style],
      debrisColors: STYLE_DEBRIS_COLORS[style],
    });

    return buildingId;
  }

  getNearestBuildingId(pos: THREE.Vector3, options?: NearestBuildingOptions): number | null {
    const demolishableOnly = options?.demolishableOnly ?? false;
    const intactOnly = options?.intactOnly ?? false;

    let bestId: number | null = null;
    let bestDistSq = Infinity;

    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (demolishableOnly && !b.demolishable) continue;
      if (intactOnly && b.stage >= BUILDING_MAX_STAGE) continue;
      const dSq = b.collider.pos.distanceToSquared(pos);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestId = b.id;
      }
    }
    return bestId;
  }

  forceDemolishBuilding(buildingId: number): BuildingDestructionEvent | null {
    if (!Number.isInteger(buildingId) || buildingId < 0 || buildingId >= this.buildings.length) {
      return null;
    }
    const rec = this.buildings[buildingId];
    if (rec.stage >= BUILDING_MAX_STAGE) return null;

    const evalRes = evaluateBuildingStageImpact(
      BUILDING_MAX_STAGE - 1,
      0,
      Math.max(BUILDING_MIN_IMPACT_SPEED, 22),
      rec.demolishable,
    );
    if (!evalRes.triggered) return null;

    const hitPos = rec.collider.pos.clone();
    const hitNormal = rec.collider.forward.clone();
    return this.applyStageTransition(rec, evalRes, hitPos, hitNormal, 24);
  }

  registerImpact(
    buildingId: number,
    hitPos: THREE.Vector3,
    hitNormal: THREE.Vector3,
    impactSpeed: number,
  ): BuildingDestructionEvent | null {
    if (!Number.isInteger(buildingId) || buildingId < 0 || buildingId >= this.buildings.length) {
      return null;
    }

    const rec = this.buildings[buildingId];
    const evalRes = evaluateBuildingStageImpact(
      rec.stage,
      rec.cooldownRemaining,
      impactSpeed,
      rec.demolishable,
    );
    if (!evalRes.triggered) return null;

    return this.applyStageTransition(rec, evalRes, hitPos, hitNormal, impactSpeed);
  }

  private applyStageTransition(
    rec: BuildingRecord,
    evalRes: StageImpactEvaluation,
    hitPos: THREE.Vector3,
    hitNormal: THREE.Vector3,
    impactSpeed: number,
  ): BuildingDestructionEvent {
    rec.stage = evalRes.nextStage;
    rec.cooldownRemaining = BUILDING_IMPACT_COOLDOWN;

    this._invBaseQuat.copy(rec.baseVisualQuat).invert();
    this._localVec.copy(hitNormal).negate().applyQuaternion(this._invBaseQuat);
    this._localVec.y = 0;
    if (this._localVec.lengthSq() < 1e-4) {
      this._localVec.set(0, 0, -1);
    } else {
      this._localVec.normalize();
    }

    rec.shudderAxisLocal.set(this._localVec.z, 0, -this._localVec.x).normalize();
    rec.shudderShiftLocal.copy(this._localVec);
    rec.shudderTimer = BUILDING_SHUDDER_DURATION;
    rec.shudderAmp = Math.min(0.085, 0.032 + impactSpeed * 0.0018 + evalRes.nextStage * 0.01);

    const face = selectFacadeFace(
      hitNormal,
      rec.collider.right,
      rec.collider.forward,
      rec.collider.hx,
      rec.collider.hz,
      0.08,
    );
    const span = face.axis === 'z' ? rec.w : rec.d;

    if (evalRes.nextStage === 1) {
      rec.stage1Mesh.visible = false;
      rec.scorchDecal.position.set(face.offsetX, Math.min(rec.h * 0.34, 3.0), face.offsetZ);
      rec.scorchDecal.rotation.set(0, face.rotY, 0);
      rec.scorchDecal.scale.set(span * 0.48, Math.min(rec.h * 0.44, 3.2), 1);
      rec.scorchDecal.visible = true;
      this.spawnDebrisBurst(hitPos, hitNormal, impactSpeed, evalRes.debrisCount, rec.debrisColors, 1.0, null);
    } else if (evalRes.nextStage === 2) {
      rec.stage1Mesh.visible = false;
      rec.stage2Mesh.visible = false;
      rec.scorchDecal.position.set(face.offsetX, Math.min(rec.h * 0.48, 5.2), face.offsetZ);
      rec.scorchDecal.rotation.set(0, face.rotY, 0);
      rec.scorchDecal.scale.set(span * 0.78, Math.min(rec.h * 0.72, 6.2), 1);
      rec.scorchDecal.visible = true;
      rec.tiltAxisLocal.copy(rec.shudderAxisLocal);
      rec.tiltAngleTarget = BUILDING_STAGE2_TILT_RAD;
      this.spawnDebrisBurst(hitPos, hitNormal, impactSpeed, evalRes.debrisCount, rec.debrisColors, 1.15, rec);
    } else {
      rec.stage1Mesh.visible = false;
      rec.stage2Mesh.visible = false;
      rec.scorchDecal.position.set(face.offsetX, Math.min(rec.h * 0.5, 5.8), face.offsetZ);
      rec.scorchDecal.rotation.set(0, face.rotY, 0);
      rec.scorchDecal.scale.set(span * 0.92, Math.min(rec.h * 0.88, 7.6), 1);
      rec.scorchDecal.visible = true;

      if (rec.tiltAngleTarget <= 0) {
        rec.tiltAxisLocal.copy(rec.shudderAxisLocal);
      }
      rec.tiltAngleTarget = BUILDING_COLLAPSE_TILT_RAD;
      rec.collapsing = true;
      rec.collapseProgress = 0;

      if (rec.rubbleIndex < 0) {
        rec.rubbleIndex = this.rubbleCursor;
        this.rubbleCursor = (this.rubbleCursor + 1) % BUILDING_RUBBLE_POOL_SIZE;
        if (this.activeRubbleCount < BUILDING_RUBBLE_POOL_SIZE) {
          this.activeRubbleCount++;
        }
      }
      this.rubbleMoundMesh.visible = true;
      this._color.setHex(rec.rubbleColor);
      this.rubbleMoundMesh.setColorAt(rec.rubbleIndex, this._color);
      if (this.rubbleMoundMesh.instanceColor) this.rubbleMoundMesh.instanceColor.needsUpdate = true;
      this.updateRubbleMoundMatrix(rec, 0.14);

      if (evalRes.demolished) {
        rec.collider.demolished = true;
        if (rec.colliderHandle && typeof rec.colliderHandle.setEnabled === 'function') {
          rec.colliderHandle.setEnabled(false);
        }
        if (rec.bodyHandle && typeof rec.bodyHandle.setTranslation === 'function') {
          this._pos.copy(rec.baseColPos).addScaledVector(rec.up, -80);
          rec.bodyHandle.setTranslation({ x: this._pos.x, y: this._pos.y, z: this._pos.z }, true);
        }
      }

      this.spawnDebrisBurst(hitPos, hitNormal, Math.max(impactSpeed, 18), evalRes.debrisCount, rec.debrisColors, 1.48, rec);
    }

    const up = hitPos.lengthSq() > 1e-6 ? hitPos.clone().normalize() : new THREE.Vector3(0, 1, 0);
    return {
      pos: hitPos.clone(),
      up,
      dollars: evalRes.dollars,
      label: evalRes.label,
      stage: evalRes.nextStage,
      demolished: evalRes.demolished,
      headline: evalRes.headline,
    };
  }

  private updateRubbleMoundMatrix(rec: BuildingRecord, riseFactor: number): void {
    if (rec.rubbleIndex < 0) return;
    const targetH = rec.demolishable
      ? Math.min(1.65, Math.max(1.05, rec.h * 0.24))
      : Math.min(2.6, Math.max(1.5, rec.h * 0.16));
    const spread = 1.0 + (1.0 - Math.min(1, riseFactor)) * -0.18;
    this._scale.set(rec.w * 1.12 * spread, targetH * Math.max(0.08, riseFactor), rec.d * 1.12 * spread);
    this._mat4.compose(rec.baseVisualPos, rec.baseVisualQuat, this._scale);
    this.rubbleMoundMesh.setMatrixAt(rec.rubbleIndex, this._mat4);
    this.rubbleMoundMesh.instanceMatrix.needsUpdate = true;
  }

  private spawnDebrisBurst(
    hitPos: THREE.Vector3,
    hitNormal: THREE.Vector3,
    impactSpeed: number,
    count: number,
    palette: number[],
    scaleBoost: number,
    volumetricRec: BuildingRecord | null,
  ): void {
    this._up.copy(hitPos);
    if (this._up.lengthSq() > 1e-6) this._up.normalize();
    else this._up.set(0, 1, 0);

    this._tangentA.copy(hitNormal);
    if (this._tangentA.lengthSq() < 1e-6) this._tangentA.set(1, 0, 0);
    else this._tangentA.normalize();

    this._tangentB.crossVectors(this._tangentA, this._up);
    if (this._tangentB.lengthSq() < 1e-4) {
      this._tangentB.set(0, 0, 1);
    } else {
      this._tangentB.normalize();
    }

    const baseSpeed = Math.min(22, Math.max(8.5, impactSpeed * 0.92));
    this.debrisMesh.visible = true;

    for (let i = 0; i < count; i++) {
      const idx = this.debrisCursor;
      this.debrisCursor = (this.debrisCursor + 1) % BUILDING_DEBRIS_POOL_SIZE;
      const i3 = idx * 3;

      if (this.debrisActive[idx] === 0) {
        this.debrisActive[idx] = 1;
        this.activeDebrisCount++;
      }

      if (volumetricRec && i >= Math.floor(count * 0.4)) {
        const lx = (Math.random() - 0.5) * volumetricRec.w * 0.92;
        const ly = volumetricRec.stage === 2
          ? volumetricRec.h * (0.7 + Math.random() * 0.35)
          : 0.4 + Math.random() * volumetricRec.h * 0.92;
        const lz = (Math.random() - 0.5) * volumetricRec.d * 0.92;
        this._localVec.set(lx, ly, lz).applyQuaternion(volumetricRec.baseVisualQuat).add(volumetricRec.baseVisualPos);
        this.debrisPos[i3] = this._localVec.x;
        this.debrisPos[i3 + 1] = this._localVec.y;
        this.debrisPos[i3 + 2] = this._localVec.z;

        const ang = Math.random() * Math.PI * 2;
        const radSpeed = baseSpeed * (0.38 + Math.random() * 0.72);
        const sideVel = Math.sin(ang) * radSpeed;
        const outVel = Math.cos(ang) * radSpeed;
        const upVel = volumetricRec.stage >= 3 ? 6.5 + Math.random() * 14.5 : 5.5 + Math.random() * 10.5;
        this.debrisVel[i3] = this._tangentA.x * outVel + this._tangentB.x * sideVel + this._up.x * upVel;
        this.debrisVel[i3 + 1] = this._tangentA.y * outVel + this._tangentB.y * sideVel + this._up.y * upVel;
        this.debrisVel[i3 + 2] = this._tangentA.z * outVel + this._tangentB.z * sideVel + this._up.z * upVel;
      } else {
        const spreadSide = (Math.random() - 0.5) * 2.4;
        const spreadUp = (Math.random() - 0.1) * 2.1;
        this.debrisPos[i3] = hitPos.x + this._tangentA.x * 0.55 + this._tangentB.x * spreadSide + this._up.x * spreadUp;
        this.debrisPos[i3 + 1] = hitPos.y + this._tangentA.y * 0.55 + this._tangentB.y * spreadSide + this._up.y * spreadUp;
        this.debrisPos[i3 + 2] = hitPos.z + this._tangentA.z * 0.55 + this._tangentB.z * spreadSide + this._up.z * spreadUp;

        const outMul = baseSpeed * (0.48 + Math.random() * 0.76);
        const sideVel = (Math.random() - 0.5) * 14.0;
        const upVel = 5.5 + Math.random() * 12.0;
        this.debrisVel[i3] = this._tangentA.x * outMul + this._tangentB.x * sideVel + this._up.x * upVel;
        this.debrisVel[i3 + 1] = this._tangentA.y * outMul + this._tangentB.y * sideVel + this._up.y * upVel;
        this.debrisVel[i3 + 2] = this._tangentA.z * outMul + this._tangentB.z * sideVel + this._up.z * upVel;
      }

      this.debrisRot[i3] = Math.random() * Math.PI * 2;
      this.debrisRot[i3 + 1] = Math.random() * Math.PI * 2;
      this.debrisRot[i3 + 2] = Math.random() * Math.PI * 2;

      this.debrisAng[i3] = (Math.random() - 0.5) * 14;
      this.debrisAng[i3 + 1] = (Math.random() - 0.5) * 14;
      this.debrisAng[i3 + 2] = (Math.random() - 0.5) * 14;

      const sc = (0.7 + Math.random() * 0.95) * scaleBoost;
      this.debrisScale[idx] = sc;
      this.debrisAge[idx] = 0;
      this.debrisLife[idx] = (volumetricRec?.stage === 3 ? 3.1 : 2.5) + Math.random() * 1.4;

      this._color.setHex(palette[i % palette.length]);
      this.debrisMesh.setColorAt(idx, this._color);

      this._pos.set(this.debrisPos[i3], this.debrisPos[i3 + 1], this.debrisPos[i3 + 2]);
      this._euler.set(this.debrisRot[i3], this.debrisRot[i3 + 1], this.debrisRot[i3 + 2]);
      this._quat.setFromEuler(this._euler);
      this._scale.set(sc * 1.4, sc * 0.56, sc * 1.05);
      this._mat4.compose(this._pos, this._quat, this._scale);
      this.debrisMesh.setMatrixAt(idx, this._mat4);
    }

    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
  }

  update(dt: number, truckPos: THREE.Vector3): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    const maxSq = BUILDING_VISIBILITY_DIST * BUILDING_VISIBILITY_DIST;

    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.cooldownRemaining > 0) {
        b.cooldownRemaining = Math.max(0, b.cooldownRemaining - safeDt);
      }

      b.root.visible = b.collider.pos.distanceToSquared(truckPos) < maxSq;

      let transformDirty = false;
      let sink = 0;

      if (b.collapsing) {
        b.collapseProgress = Math.min(1, b.collapseProgress + safeDt / BUILDING_COLLAPSE_DURATION);
        const ease = 1 - Math.pow(1 - b.collapseProgress, 2.2);
        const startTilt = b.demolishable ? BUILDING_STAGE2_TILT_RAD : BUILDING_STAGE2_TILT_RAD;
        b.tiltAngleCurrent = startTilt + (BUILDING_COLLAPSE_TILT_RAD - startTilt) * ease;
        const maxSink = b.demolishable ? b.h + b.roofExtraH + 0.35 : b.h * 0.52;
        sink = maxSink * ease;
        const moundRise = Math.min(1, Math.pow(b.collapseProgress, 0.52) * 1.15);
        this.updateRubbleMoundMatrix(b, moundRise);
        if (b.collapseProgress >= 1) {
          b.collapsing = false;
        }
        transformDirty = true;
      } else if (b.stage >= 3) {
        sink = b.demolishable ? b.h + b.roofExtraH + 0.35 : b.h * 0.52;
        if (b.shudderTimer > 0) transformDirty = true;
      } else if (Math.abs(b.tiltAngleTarget - b.tiltAngleCurrent) > 1e-4) {
        const lerpAlpha = Math.min(1, safeDt * 7.5);
        b.tiltAngleCurrent += (b.tiltAngleTarget - b.tiltAngleCurrent) * lerpAlpha;
        transformDirty = true;
      }

      let shudderTilt = 0;
      let shudderShift = 0;
      if (b.shudderTimer > 0) {
        b.shudderTimer = Math.max(0, b.shudderTimer - safeDt);
        const p = 1 - b.shudderTimer / BUILDING_SHUDDER_DURATION;
        const env = b.shudderTimer > 0 ? Math.exp(-5.0 * p) * Math.sin(p * Math.PI * 6.5) : 0;
        shudderTilt = env * b.shudderAmp;
        shudderShift = env * 0.24;
        transformDirty = true;
      }

      if (transformDirty) {
        this._quat.copy(b.baseVisualQuat);
        if (b.tiltAngleCurrent > 1e-5) {
          this._tiltQuat.setFromAxisAngle(b.tiltAxisLocal, b.tiltAngleCurrent);
          this._quat.multiply(this._tiltQuat);
        }
        if (Math.abs(shudderTilt) > 1e-5) {
          this._shudderQuat.setFromAxisAngle(b.shudderAxisLocal, shudderTilt);
          this._quat.multiply(this._shudderQuat);
        }
        b.root.quaternion.copy(this._quat);

        this._pos.copy(b.baseVisualPos);
        if (sink > 0) {
          this._pos.addScaledVector(b.up, -sink);
        }
        if (Math.abs(shudderShift) > 1e-5) {
          this._worldOffset.copy(b.shudderShiftLocal).multiplyScalar(shudderShift).applyQuaternion(b.baseVisualQuat);
          this._pos.add(this._worldOffset);
        }
        b.root.position.copy(this._pos);
      }
    }

    if (this.activeDebrisCount <= 0 || safeDt <= 0) return;

    let dirty = false;
    for (let i = 0; i < BUILDING_DEBRIS_POOL_SIZE; i++) {
      if (this.debrisActive[i] === 0) continue;
      dirty = true;
      const i3 = i * 3;
      this.debrisAge[i] += safeDt;

      if (this.debrisAge[i] >= this.debrisLife[i]) {
        this.debrisActive[i] = 0;
        this.activeDebrisCount--;
        this._mat4.makeScale(0, 0, 0);
        this.debrisMesh.setMatrixAt(i, this._mat4);
        continue;
      }

      this._pos.set(this.debrisPos[i3], this.debrisPos[i3 + 1], this.debrisPos[i3 + 2]);
      this._vel.set(this.debrisVel[i3], this.debrisVel[i3 + 1], this.debrisVel[i3 + 2]);
      const bounced = stepSphericalDebris(this._pos, this._vel, safeDt);

      this.debrisPos[i3] = this._pos.x;
      this.debrisPos[i3 + 1] = this._pos.y;
      this.debrisPos[i3 + 2] = this._pos.z;
      this.debrisVel[i3] = this._vel.x;
      this.debrisVel[i3 + 1] = this._vel.y;
      this.debrisVel[i3 + 2] = this._vel.z;

      if (bounced) {
        this.debrisAng[i3] *= 0.72;
        this.debrisAng[i3 + 1] *= 0.72;
        this.debrisAng[i3 + 2] *= 0.72;
      }

      this.debrisRot[i3] += this.debrisAng[i3] * safeDt;
      this.debrisRot[i3 + 1] += this.debrisAng[i3 + 1] * safeDt;
      this.debrisRot[i3 + 2] += this.debrisAng[i3 + 2] * safeDt;

      const remain = 1 - this.debrisAge[i] / this.debrisLife[i];
      const fade = remain < 0.3 ? Math.max(0, remain / 0.3) : 1;
      const sc = this.debrisScale[i] * fade;

      this._euler.set(this.debrisRot[i3], this.debrisRot[i3 + 1], this.debrisRot[i3 + 2]);
      this._quat.setFromEuler(this._euler);
      this._scale.set(sc * 1.4, sc * 0.56, sc * 1.05);
      this._mat4.compose(this._pos, this._quat, this._scale);
      this.debrisMesh.setMatrixAt(i, this._mat4);
    }

    if (dirty) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
    }
    if (this.activeDebrisCount <= 0) {
      this.debrisMesh.visible = false;
    }
  }

  resetAll(): void {
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      b.stage = 0;
      b.cooldownRemaining = 0;
      b.shudderTimer = 0;
      b.shudderAmp = 0;
      b.collapsing = false;
      b.collapseProgress = 0;
      b.tiltAngleCurrent = 0;
      b.tiltAngleTarget = 0;
      b.rubbleIndex = -1;
      b.collider.demolished = false;
      b.stage1Mesh.visible = true;
      b.stage2Mesh.visible = true;
      b.scorchDecal.visible = false;
      b.root.position.copy(b.baseVisualPos);
      b.root.quaternion.copy(b.baseVisualQuat);

      if (b.colliderHandle && typeof b.colliderHandle.setEnabled === 'function') {
        b.colliderHandle.setEnabled(true);
      }
      if (b.bodyHandle && typeof b.bodyHandle.setTranslation === 'function') {
        b.bodyHandle.setTranslation(
          { x: b.baseColPos.x, y: b.baseColPos.y, z: b.baseColPos.z },
          true,
        );
      }
    }

    this._mat4.makeScale(0, 0, 0);
    for (let i = 0; i < BUILDING_DEBRIS_POOL_SIZE; i++) {
      this.debrisActive[i] = 0;
      this.debrisAge[i] = 0;
      this.debrisMesh.setMatrixAt(i, this._mat4);
    }
    for (let i = 0; i < BUILDING_RUBBLE_POOL_SIZE; i++) {
      this.rubbleMoundMesh.setMatrixAt(i, this._mat4);
    }
    this.activeDebrisCount = 0;
    this.debrisCursor = 0;
    this.activeRubbleCount = 0;
    this.rubbleCursor = 0;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    this.rubbleMoundMesh.instanceMatrix.needsUpdate = true;
    this.debrisMesh.visible = false;
    this.rubbleMoundMesh.visible = false;
  }

  setGraphicsQuality(quality: GraphicsQuality, maxAnisotropy = 8): void {
    const isUltra = quality === 'ultra';
    const aniso = isUltra ? Math.max(4, maxAnisotropy) : 4;

    if (isUltra && !this.ultraPbrMaps) {
      this.ultraPbrMaps = {
        brick: makeFacadePbrMaps('brick'),
        commercial: makeFacadePbrMaps('commercial'),
        slate: makeFacadePbrMaps('slate'),
        house: makeFacadePbrMaps('house'),
      };
    }

    const applyToMat = (
      mat: THREE.MeshStandardMaterial,
      style: BuildingStyle,
      classicRough: number,
      classicMetal: number,
    ) => {
      const pbr = isUltra ? this.ultraPbrMaps?.[style] ?? null : null;
      mat.bumpMap = pbr ? pbr.bumpMap : null;
      mat.bumpScale = pbr ? 0.38 : 0.0;
      mat.roughnessMap = pbr ? pbr.roughnessMap : null;
      mat.roughness = pbr ? 1.0 : classicRough;
      mat.metalness = isUltra ? Math.min(0.36, classicMetal + 0.14) : classicMetal;
      mat.envMapIntensity = isUltra ? 1.55 : 1.0;
      mat.emissiveIntensity = isUltra ? 1.24 : 0.95;
      if (mat.map) {
        mat.map.anisotropy = aniso;
        mat.map.needsUpdate = true;
      }
      if (pbr) {
        pbr.bumpMap.anisotropy = aniso;
        pbr.roughnessMap.anisotropy = aniso;
      }
      mat.needsUpdate = true;
    };

    applyToMat(this.mats.facades.brick, 'brick', 0.86, 0.04);
    applyToMat(this.mats.facades.commercial, 'commercial', 0.76, 0.1);
    applyToMat(this.mats.facades.slate, 'slate', 0.66, 0.22);
    for (const hMat of this.mats.houseFacades) {
      applyToMat(hMat, 'house', 0.88, 0.02);
    }
  }
}
