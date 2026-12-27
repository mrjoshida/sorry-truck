import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  POWERUP_DEFS,
  POWERUP_ORDER,
  type PowerupType,
} from '../core/PowerupManager';
import {
  PLANET_RADIUS,
  greatCircleDistance,
  parallelTransportForward,
  surfaceBasis,
  surfacePoint,
} from './PlanetMath';
import {
  ROUNDABOUT_INNER_RADIUS,
  ROUNDABOUT_OUTER_RADIUS,
  getRoundaboutCenters,
  getScenicBeltwayPoint,
} from './RoadNetwork';

export const POWERUP_PAD_COUNT = 15;
export const POWERUP_RESPAWN_SEC = 28;
export const POWERUP_REPAIR_RESPAWN_SEC = 65;
export const POWERUP_HOVER_HEIGHT = 1.3;
export const POWERUP_DRAW_CALL_COUNT = 7;

export interface PowerupRadarPoint {
  pos: THREE.Vector3;
  color: string;
  type: PowerupType;
}

interface PowerupPad {
  index: number;
  type: PowerupType;
  iconInstanceIndex: number;
  pos: THREE.Vector3;
  up: THREE.Vector3;
  baseQuat: THREE.Quaternion;
  phase: number;
  respawnRemaining: number;
  radarPoint: PowerupRadarPoint;
}

interface PadPlacement {
  type: PowerupType;
  unitPos: THREE.Vector3;
}

const NORTH_HINT = new THREE.Vector3(0, 1, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const ZERO_SCALE = new THREE.Vector3(0, 0, 0);
const UNIT_SCALE = new THREE.Vector3(1, 1, 1);

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map((raw) => (raw.index ? raw.toNonIndexed() : raw));
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) {
    throw new Error('Failed to merge powerup icon geometry.');
  }
  merged.computeBoundingSphere();
  return merged;
}

function buildBaseRingGeometry(): THREE.BufferGeometry {
  const outer = new THREE.TorusGeometry(1.42, 0.14, 10, 28);
  outer.rotateX(Math.PI / 2);
  outer.translate(0, 0.1, 0);

  const inner = new THREE.TorusGeometry(0.92, 0.08, 8, 24);
  inner.rotateX(Math.PI / 2);
  inner.translate(0, 0.08, 0);

  return mergeParts([outer, inner]);
}

function buildLightBeamGeometry(): THREE.BufferGeometry {
  const beam = new THREE.CylinderGeometry(1.05, 1.38, 6.2, 16, 1, true);
  beam.translate(0, 3.1, 0);
  return beam;
}

function buildBeamGradientTexture(): THREE.DataTexture {
  const height = 32;
  const data = new Uint8Array(height * 4);
  for (let y = 0; y < height; y++) {
    // Three.js DataTexture row 0 is bottom (V=0). Brightest near road pad, fading to 0 at sky top.
    const v = y / (height - 1);
    const alpha = Math.pow(1 - v, 1.65) * 0.92;
    const i = y * 4;
    data[i] = 255;
    data[i + 1] = 255;
    data[i + 2] = 255;
    data[i + 3] = Math.round(alpha * 255);
  }
  const tex = new THREE.DataTexture(data, 1, height, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function buildIconGeometry(type: PowerupType): THREE.BufferGeometry {
  switch (type) {
    case 'mega_apology': {
      // Stylized chunky megaphone facing +Z
      const bell = new THREE.CylinderGeometry(0.62, 0.22, 0.95, 12);
      bell.rotateX(Math.PI / 2);
      bell.translate(0, 0.08, 0.24);

      const backCap = new THREE.CylinderGeometry(0.24, 0.2, 0.34, 10);
      backCap.rotateX(Math.PI / 2);
      backCap.translate(0, 0.08, -0.34);

      const rim = new THREE.TorusGeometry(0.62, 0.08, 8, 16);
      rim.translate(0, 0.08, 0.7);

      const handle = new THREE.BoxGeometry(0.18, 0.56, 0.2);
      handle.rotateX(0.32);
      handle.translate(0, -0.3, -0.2);

      return mergeParts([bell, backCap, rim, handle]);
    }
    case 'turbo_espresso': {
      // Stylized espresso cup + handle + tilted lightning bolt fin
      const cup = new THREE.CylinderGeometry(0.46, 0.32, 0.72, 12);
      cup.translate(-0.08, -0.06, 0);

      const rim = new THREE.TorusGeometry(0.46, 0.07, 8, 14);
      rim.rotateX(Math.PI / 2);
      rim.translate(-0.08, 0.3, 0);

      const handle = new THREE.TorusGeometry(0.2, 0.065, 8, 12, Math.PI);
      handle.rotateZ(-Math.PI / 2);
      handle.translate(0.36, -0.02, 0);

      const boltTop = new THREE.BoxGeometry(0.18, 0.48, 0.14);
      boltTop.rotateZ(-0.45);
      boltTop.translate(0.12, 0.58, 0);

      const boltBot = new THREE.BoxGeometry(0.16, 0.44, 0.14);
      boltBot.rotateZ(0.5);
      boltBot.translate(0.02, 0.34, 0);

      return mergeParts([cup, rim, handle, boltTop, boltBot]);
    }
    case 'chrome_bumper': {
      // Stylized armored shield + bumper bar emblem
      const plate = new THREE.CylinderGeometry(0.66, 0.46, 0.24, 6);
      plate.rotateX(Math.PI / 2);
      plate.scale(0.95, 1.18, 1.0);

      const crest = new THREE.OctahedronGeometry(0.34, 0);
      crest.scale(0.85, 1.1, 0.6);
      crest.translate(0, 0.06, 0.18);

      const bumperTop = new THREE.BoxGeometry(1.18, 0.16, 0.32);
      bumperTop.translate(0, 0.44, 0.06);

      const bumperBot = new THREE.BoxGeometry(0.88, 0.15, 0.32);
      bumperBot.translate(0, -0.44, 0.06);

      return mergeParts([plate, crest, bumperTop, bumperBot]);
    }
    case 'cash_magnet': {
      // Stylized horseshoe magnet arch + twin pole caps + dollar center bar
      const arch = new THREE.TorusGeometry(0.46, 0.16, 10, 18, Math.PI);
      arch.translate(0, 0.06, 0);

      const leftLeg = new THREE.BoxGeometry(0.3, 0.52, 0.3);
      leftLeg.translate(-0.46, -0.2, 0);

      const rightLeg = new THREE.BoxGeometry(0.3, 0.52, 0.3);
      rightLeg.translate(0.46, -0.2, 0);

      const bar = new THREE.BoxGeometry(0.18, 0.68, 0.18);
      bar.translate(0, 0.04, 0.12);

      const cap = new THREE.BoxGeometry(0.44, 0.14, 0.18);
      cap.translate(0, 0.18, 0.12);

      return mergeParts([arch, leftLeg, rightLeg, bar, cap]);
    }
    case 'instant_repair': {
      // Stylized tire torus + chunky plus/wrench cross
      const tire = new THREE.TorusGeometry(0.56, 0.17, 10, 18);

      const barH = new THREE.BoxGeometry(0.76, 0.22, 0.26);
      const barV = new THREE.BoxGeometry(0.22, 0.76, 0.26);

      return mergeParts([tire, barH, barV]);
    }
  }
}

function buildPadPlacements(): PadPlacement[] {
  const placements: PadPlacement[] = [];

  // 1. Equatorial Highway (5 pads: first one gleams dead-ahead of player spawn at lat=0, lon=0!)
  const equatorialSpecs: Array<[number, number, PowerupType]> = [
    [0.02, 0.22, 'mega_apology'],
    [-0.025, 0.88, 'turbo_espresso'],
    [0.025, 1.52, 'instant_repair'],
    [-0.02, -1.68, 'cash_magnet'],
    [0.02, -2.42, 'chrome_bumper'],
  ];
  for (const [lat, lon, type] of equatorialSpecs) {
    placements.push({
      type,
      unitPos: surfacePoint(lat, lon, 0).normalize(),
    });
  }

  // 2. Roundabout Rotary Lanes (4 pads: midpoint between inner island 4.2m and outer curb 13.5m!)
  const roundabouts = getRoundaboutCenters();
  const rbTypes: PowerupType[] = ['chrome_bumper', 'instant_repair', 'cash_magnet', 'mega_apology'];
  const rbRingRadius = (ROUNDABOUT_INNER_RADIUS + ROUNDABOUT_OUTER_RADIUS) * 0.5;
  const rbAngles = [0.65, -0.75, 2.35, -2.15];
  for (let i = 0; i < roundabouts.length && i < rbTypes.length; i++) {
    const center = roundabouts[i];
    const basis = surfaceBasis(center.clone().multiplyScalar(PLANET_RADIUS), NORTH_HINT);
    const angle = rbAngles[i];
    const offsetWorld = center
      .clone()
      .multiplyScalar(PLANET_RADIUS)
      .addScaledVector(basis.right, Math.cos(angle) * rbRingRadius)
      .addScaledVector(basis.forward, Math.sin(angle) * rbRingRadius)
      .normalize();
    placements.push({ type: rbTypes[i], unitPos: offsetWorld });
  }

  // 3. Ridgeway Scenic Beltway (3 pads across high ridgeway & farm/barn stretches)
  const ridgewaySpecs: Array<[number, PowerupType]> = [
    [0.95, 'cash_magnet'],
    [2.18, 'turbo_espresso'],
    [4.65, 'chrome_bumper'],
  ];
  for (const [angleRad, type] of ridgewaySpecs) {
    placements.push({
      type,
      unitPos: getScenicBeltwayPoint(0, angleRad),
    });
  }

  // 4. Coastal Switchback Beltway (3 pads across coastal crest, harbor overlook & farm curve)
  const coastalSpecs: Array<[number, PowerupType]> = [
    [1.05, 'instant_repair'],
    [2.35, 'mega_apology'],
    [4.78, 'turbo_espresso'],
  ];
  for (const [angleRad, type] of coastalSpecs) {
    placements.push({
      type,
      unitPos: getScenicBeltwayPoint(1, angleRad),
    });
  }

  return placements;
}

/**
 * 15 roadside, roundabout, scenic, harbor, and farm pickup pads grounded on Small Earth.
 * Rendered strictly via 7 InstancedMesh draw calls (1 base ring + 1 light beam + 5 icons)
 * with zero shadow overhead, HDR Bloom emissive tinting, and zero steady-state allocations.
 */
export class PowerupSystem {
  readonly group = new THREE.Group();
  readonly pads: PowerupPad[] = [];

  private readonly baseRingMesh: THREE.InstancedMesh;
  private readonly beamMesh: THREE.InstancedMesh;
  private readonly iconMeshes = new Map<PowerupType, THREE.InstancedMesh>();
  private readonly iconCounts = new Map<PowerupType, number>();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly beamTexture: THREE.DataTexture;

  private readonly emptyCollected: PowerupType[] = [];
  private readonly radarPointsCache: PowerupRadarPoint[] = [];
  private radarDirty = true;
  private elapsedTime = 0;

  // Reusable scratch math objects for zero steady-state per-frame allocations
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpSpinQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();

  constructor(scene?: THREE.Scene) {
    this.group.name = 'PowerupSystem';

    const placements = buildPadPlacements();
    for (const type of POWERUP_ORDER) {
      this.iconCounts.set(type, 0);
    }

    const baseGeo = buildBaseRingGeometry();
    const beamGeo = buildLightBeamGeometry();
    this.beamTexture = buildBeamGradientTexture();
    this.geometries.push(baseGeo, beamGeo);

    const baseMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
    });
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: this.beamTexture,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.materials.push(baseMat, beamMat);

    this.baseRingMesh = new THREE.InstancedMesh(baseGeo, baseMat, placements.length);
    this.baseRingMesh.name = 'PowerupBaseRings';
    this.baseRingMesh.castShadow = false;
    this.baseRingMesh.receiveShadow = false;
    this.baseRingMesh.frustumCulled = false;

    this.beamMesh = new THREE.InstancedMesh(beamGeo, beamMat, placements.length);
    this.beamMesh.name = 'PowerupLightBeams';
    this.beamMesh.castShadow = false;
    this.beamMesh.receiveShadow = false;
    this.beamMesh.frustumCulled = false;

    this.group.add(this.baseRingMesh, this.beamMesh);

    const perTypeTotals = new Map<PowerupType, number>();
    for (const type of POWERUP_ORDER) perTypeTotals.set(type, 0);
    for (const p of placements) {
      perTypeTotals.set(p.type, (perTypeTotals.get(p.type) ?? 0) + 1);
    }

    for (const type of POWERUP_ORDER) {
      const count = perTypeTotals.get(type) ?? 0;
      const geo = buildIconGeometry(type);
      const hex = POWERUP_DEFS[type].color;
      const mat = new THREE.MeshStandardMaterial({
        color: hex,
        emissive: hex,
        emissiveIntensity: 1.15,
        roughness: 0.24,
        metalness: 0.45,
        toneMapped: false,
      });
      this.geometries.push(geo);
      this.materials.push(mat);

      const mesh = new THREE.InstancedMesh(geo, mat, count);
      mesh.name = `PowerupIcon_${type}`;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      this.iconMeshes.set(type, mesh);
      this.group.add(mesh);
    }

    for (let i = 0; i < placements.length; i++) {
      const { type, unitPos } = placements[i];
      const pos = unitPos.clone().multiplyScalar(PLANET_RADIUS);
      const up = unitPos.clone();
      const fwdHint = parallelTransportForward(NORTH_HINT, up);
      const basis = surfaceBasis(pos, fwdHint);
      const iconInstanceIndex = this.iconCounts.get(type) ?? 0;
      this.iconCounts.set(type, iconInstanceIndex + 1);

      const def = POWERUP_DEFS[type];
      const pad: PowerupPad = {
        index: i,
        type,
        iconInstanceIndex,
        pos,
        up,
        baseQuat: basis.quaternion.clone(),
        phase: i * 1.17,
        respawnRemaining: 0,
        radarPoint: {
          pos,
          color: def.color,
          type,
        },
      };
      this.pads.push(pad);

      // Push vivid HDR instance colors directly past UnrealBloomPass threshold (1.08)
      this.tmpColor.set(def.color).multiplyScalar(1.45);
      this.baseRingMesh.setColorAt(i, this.tmpColor);

      this.tmpColor.set(def.color).multiplyScalar(1.15);
      this.beamMesh.setColorAt(i, this.tmpColor);

      this.writePadMatrices(pad, 0);
    }

    if (this.baseRingMesh.instanceColor) this.baseRingMesh.instanceColor.needsUpdate = true;
    if (this.beamMesh.instanceColor) this.beamMesh.instanceColor.needsUpdate = true;
    this.markAllMatricesDirty();

    if (scene) {
      scene.add(this.group);
    }
  }

  getDrawCallCount(): number {
    return 2 + this.iconMeshes.size;
  }

  reset(): void {
    this.elapsedTime = 0;
    for (let i = 0; i < this.pads.length; i++) {
      const pad = this.pads[i];
      pad.respawnRemaining = 0;
      this.writePadMatrices(pad, 0);
    }
    this.radarDirty = true;
    this.markAllMatricesDirty();
  }

  update(dt: number, truckPos: THREE.Vector3, pickupRadius: number): PowerupType[] {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const safeRadius = Number.isFinite(pickupRadius) && pickupRadius > 0 ? pickupRadius : 0;
    this.elapsedTime += safeDt;

    let collected: PowerupType[] | null = null;
    let ringsDirty = false;
    let iconsDirty = false;

    for (let i = 0; i < this.pads.length; i++) {
      const pad = this.pads[i];

      if (pad.respawnRemaining > 0) {
        pad.respawnRemaining -= safeDt;
        if (pad.respawnRemaining <= 0) {
          pad.respawnRemaining = 0;
          this.radarDirty = true;
          this.writePadMatrices(pad, this.elapsedTime);
          ringsDirty = true;
          iconsDirty = true;
        }
        continue;
      }

      if (safeRadius > 0 && greatCircleDistance(truckPos, pad.pos) <= safeRadius) {
        pad.respawnRemaining =
          pad.type === 'instant_repair' ? POWERUP_REPAIR_RESPAWN_SEC : POWERUP_RESPAWN_SEC;
        this.radarDirty = true;
        this.hidePad(pad);
        ringsDirty = true;
        iconsDirty = true;
        if (!collected) collected = [];
        collected.push(pad.type);
        continue;
      }

      this.writeIconMatrixOnly(pad, this.elapsedTime);
      iconsDirty = true;
    }

    if (ringsDirty) {
      this.baseRingMesh.instanceMatrix.needsUpdate = true;
      this.beamMesh.instanceMatrix.needsUpdate = true;
    }
    if (iconsDirty) {
      for (const mesh of this.iconMeshes.values()) {
        mesh.instanceMatrix.needsUpdate = true;
      }
    }

    return collected ?? this.emptyCollected;
  }

  getActiveRadarPoints(): PowerupRadarPoint[] {
    if (this.radarDirty) {
      this.radarPointsCache.length = 0;
      for (let i = 0; i < this.pads.length; i++) {
        const pad = this.pads[i];
        if (pad.respawnRemaining <= 0) {
          this.radarPointsCache.push(pad.radarPoint);
        }
      }
      this.radarDirty = false;
    }
    return this.radarPointsCache;
  }

  dispose(): void {
    for (const geo of this.geometries) geo.dispose();
    for (const mat of this.materials) mat.dispose();
    this.beamTexture.dispose();
    if (this.group.parent) {
      this.group.parent.remove(this.group);
    }
  }

  private writePadMatrices(pad: PowerupPad, timeSec: number): void {
    this.tmpMatrix.compose(pad.pos, pad.baseQuat, UNIT_SCALE);
    this.baseRingMesh.setMatrixAt(pad.index, this.tmpMatrix);
    this.beamMesh.setMatrixAt(pad.index, this.tmpMatrix);
    this.writeIconMatrixOnly(pad, timeSec);
  }

  private writeIconMatrixOnly(pad: PowerupPad, timeSec: number): void {
    const iconMesh = this.iconMeshes.get(pad.type);
    if (!iconMesh) return;

    const bob = Math.sin(timeSec * 2.8 + pad.phase) * 0.24;
    const pulse = 1.0 + Math.sin(timeSec * 3.6 + pad.phase) * 0.06;
    const spin = timeSec * 1.9 + pad.phase;

    this.tmpPos.copy(pad.pos).addScaledVector(pad.up, POWERUP_HOVER_HEIGHT + bob);
    this.tmpSpinQuat.setFromAxisAngle(Y_AXIS, spin);
    this.tmpQuat.copy(pad.baseQuat).multiply(this.tmpSpinQuat);
    this.tmpScale.setScalar(pulse);
    this.tmpMatrix.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    iconMesh.setMatrixAt(pad.iconInstanceIndex, this.tmpMatrix);
  }

  private hidePad(pad: PowerupPad): void {
    this.tmpMatrix.compose(pad.pos, pad.baseQuat, ZERO_SCALE);
    this.baseRingMesh.setMatrixAt(pad.index, this.tmpMatrix);
    this.beamMesh.setMatrixAt(pad.index, this.tmpMatrix);
    const iconMesh = this.iconMeshes.get(pad.type);
    if (iconMesh) {
      iconMesh.setMatrixAt(pad.iconInstanceIndex, this.tmpMatrix);
    }
  }

  private markAllMatricesDirty(): void {
    this.baseRingMesh.instanceMatrix.needsUpdate = true;
    this.beamMesh.instanceMatrix.needsUpdate = true;
    for (const mesh of this.iconMeshes.values()) {
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
