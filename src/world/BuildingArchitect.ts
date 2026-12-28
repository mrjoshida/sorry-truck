import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { GraphicsQuality } from '../core/GraphicsQuality';
import { PLANET_RADIUS, surfacePoint, surfaceTransformMatrix } from './PlanetMath';

export type BuildingStyle = 'brick' | 'commercial' | 'slate' | 'house';

export interface BuildingCollider {
  pos: THREE.Vector3;
  right: THREE.Vector3;
  forward: THREE.Vector3;
  hx: number;
  hz: number;
  radius: number;
  height?: number;
  buildingId?: number;
  landmarkKind?:
    | 'water_tower'
    | 'bridge_pier'
    | 'lighthouse'
    | 'silo'
    | 'billboard'
    | 'container_stack';
  landmarkId?: number;
  demolishable?: boolean;
  demolished?: boolean;
}

export interface BuildingDestructionEvent {
  pos: THREE.Vector3;
  up: THREE.Vector3;
  dollars: number;
  label: string;
  stage: number;
  demolished: boolean;
  headline: string;
}

export interface StageImpactEvaluation {
  triggered: boolean;
  nextStage: number;
  dollars: number;
  label: string;
  debrisCount: number;
  demolished: boolean;
  headline: string;
}

export interface FacadeFacePlacement {
  axis: 'x' | 'z';
  sign: 1 | -1;
  offsetX: number;
  offsetZ: number;
  rotY: number;
}

export interface NearestBuildingOptions {
  demolishableOnly?: boolean;
  intactOnly?: boolean;
}

export const BUILDING_MIN_IMPACT_SPEED = 6.5;
export const BUILDING_IMPACT_COOLDOWN = 2.5;
export const BUILDING_MAX_STAGE = 3;
export const BUILDING_DEBRIS_POOL_SIZE = 320;
export const BUILDING_RUBBLE_POOL_SIZE = 192;
export const BUILDING_VISIBILITY_DIST = 108;
export const BUILDING_DEBRIS_GRAVITY = 24.0;
export const BUILDING_DEBRIS_FLOOR_RADIUS = PLANET_RADIUS + 0.15;
export const BUILDING_DEMOLISHABLE_MAX_HEIGHT = 8.5;
export const BUILDING_SHUDDER_DURATION = 0.45;
export const BUILDING_COLLAPSE_DURATION = 1.1;
export const BUILDING_STAGE2_TILT_RAD = (4 * Math.PI) / 180;
export const BUILDING_COLLAPSE_TILT_RAD = (16 * Math.PI) / 180;

const STAGE1_HEADLINE = 'LOCAL STOREFRONT SHATTERS IN DUSK HIT';
const STAGE2_HEADLINE = 'BRICK FACADE CRUMBLES ONTO MAIN STREET';
const STAGE3_DEMOLISH_HEADLINE = 'BUILDING FLATTENED! TRUCK PLOWS RUINS';
const STAGE3_TOWER_HEADLINE = 'DOWNTOWN TOWER PANCAKES! DUST PLUME UP';

/**
 * Pure deterministic stage-transition evaluator for 3-stage building destruction.
 * Stage 0 -> 1: Storefront/awning/glass shatter (+$6,500, 24+ chunks).
 * Stage 1 -> 2: Parapet/rooftop/chimney crumble + ~4 deg tilt (+$10,000, 30+ chunks).
 * Stage 2 -> 3: Full demolition collapse (+$25,000, 48+ slabs) or tall tower pancake (+$22,000).
 */
export function evaluateBuildingStageImpact(
  currentStage: number,
  cooldownRemaining: number,
  impactSpeed: number,
  demolishable = true,
): StageImpactEvaluation {
  if (
    !Number.isFinite(impactSpeed) ||
    !Number.isFinite(cooldownRemaining) ||
    currentStage >= BUILDING_MAX_STAGE ||
    cooldownRemaining > 0 ||
    impactSpeed < BUILDING_MIN_IMPACT_SPEED
  ) {
    return {
      triggered: false,
      nextStage: currentStage,
      dollars: 0,
      label: '',
      debrisCount: 0,
      demolished: false,
      headline: '',
    };
  }

  const speedBonus = Math.floor(Math.max(0, impactSpeed - BUILDING_MIN_IMPACT_SPEED) * 0.35);
  if (currentStage <= 0) {
    return {
      triggered: true,
      nextStage: 1,
      dollars: 6500,
      label: 'STOREFRONT SMASHED!',
      debrisCount: Math.min(30, Math.max(24, 24 + speedBonus)),
      demolished: false,
      headline: STAGE1_HEADLINE,
    };
  }

  if (currentStage === 1) {
    return {
      triggered: true,
      nextStage: 2,
      dollars: 10000,
      label: 'FACADE CRUMBLED!',
      debrisCount: Math.min(38, Math.max(30, 30 + speedBonus)),
      demolished: false,
      headline: STAGE2_HEADLINE,
    };
  }

  if (demolishable) {
    return {
      triggered: true,
      nextStage: 3,
      dollars: 25000,
      label: 'BUILDING DEMOLISHED!!',
      debrisCount: Math.min(60, Math.max(48, 48 + speedBonus)),
      demolished: true,
      headline: STAGE3_DEMOLISH_HEADLINE,
    };
  }

  return {
    triggered: true,
    nextStage: 3,
    dollars: 22000,
    label: 'TOWER PANCAKED!!',
    debrisCount: Math.min(60, Math.max(48, 48 + speedBonus)),
    demolished: false,
    headline: STAGE3_TOWER_HEADLINE,
  };
}

/**
 * Choose which of a building's 4 vertical faces best matches `hitNormal` so the
 * hidden crack/scorch scar decal reveals directly on the impacted wall.
 */
export function selectFacadeFace(
  hitNormal: THREE.Vector3,
  right: THREE.Vector3,
  forward: THREE.Vector3,
  hx: number,
  hz: number,
  skinOffset = 0.06,
): FacadeFacePlacement {
  const dotFwd = hitNormal.dot(forward);
  const dotRight = hitNormal.dot(right);

  if (Math.abs(dotFwd) >= Math.abs(dotRight)) {
    // In Three.js / PlanetMath tangent basis, +forward aligns with local -Z.
    const sign: 1 | -1 = dotFwd >= 0 ? -1 : 1;
    return {
      axis: 'z',
      sign,
      offsetX: 0,
      offsetZ: sign * (hz + skinOffset),
      rotY: sign > 0 ? 0 : Math.PI,
    };
  }

  const sign: 1 | -1 = dotRight >= 0 ? 1 : -1;
  return {
    axis: 'x',
    sign,
    offsetX: sign * (hx + skinOffset),
    offsetZ: 0,
    rotY: sign > 0 ? Math.PI / 2 : -Math.PI / 2,
  };
}

/**
 * Pure spherical gravity + surface bounce integrator for one debris chunk.
 * Mutates `pos` and `vel` in-place to avoid per-frame allocations.
 */
export function stepSphericalDebris(
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  dt: number,
  gravity = BUILDING_DEBRIS_GRAVITY,
  floorRadius = BUILDING_DEBRIS_FLOOR_RADIUS,
): boolean {
  let r = pos.length();
  if (r < 1e-4) return false;
  const invR = 1 / r;
  const nx = pos.x * invR;
  const ny = pos.y * invR;
  const nz = pos.z * invR;

  vel.x -= nx * gravity * dt;
  vel.y -= ny * gravity * dt;
  vel.z -= nz * gravity * dt;

  pos.x += vel.x * dt;
  pos.y += vel.y * dt;
  pos.z += vel.z * dt;

  r = pos.length();
  if (r < floorRadius && r > 1e-4) {
    const fInvR = 1 / r;
    const fnx = pos.x * fInvR;
    const fny = pos.y * fInvR;
    const fnz = pos.z * fInvR;

    pos.x = fnx * floorRadius;
    pos.y = fny * floorRadius;
    pos.z = fnz * floorRadius;

    const vn = vel.x * fnx + vel.y * fny + vel.z * fnz;
    if (vn < 0) {
      const vtX = vel.x - fnx * vn;
      const vtY = vel.y - fny * vn;
      const vtZ = vel.z - fnz * vn;
      const bounce = -vn * 0.34;
      const friction = 0.76;
      vel.x = vtX * friction + fnx * bounce;
      vel.y = vtY * friction + fny * bounce;
      vel.z = vtZ * friction + fnz * bounce;
      return true;
    }
  }
  return false;
}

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

interface FacadeTexturePair {
  map: THREE.Texture;
  emissiveMap: THREE.Texture;
}

interface FacadePalette {
  base: string;
  mortar: string;
  altBricks: string[];
  pilaster: string;
  pilasterShade: string;
  frame: string;
  lit: string;
  litGlow: string;
  unlit: string;
  shopGlow: string;
  door: string;
  shutter?: string;
}

interface SharedMaterials {
  facades: Record<Exclude<BuildingStyle, 'house'>, THREE.MeshStandardMaterial>;
  houseFacades: THREE.MeshStandardMaterial[];
  trimVertex: THREE.MeshStandardMaterial;
  stage1Vertex: THREE.MeshStandardMaterial;
  stage2Vertex: THREE.MeshStandardMaterial;
  scorchDecal: THREE.MeshBasicMaterial;
  debris: THREE.MeshStandardMaterial;
  rubbleMound: THREE.MeshStandardMaterial;
}

interface SharedGeometries {
  unitBox: THREE.BoxGeometry;
  unitCyl: THREE.CylinderGeometry;
  unitCone: THREE.ConeGeometry;
  gableRoof: THREE.BufferGeometry;
  decalPlane: THREE.PlaneGeometry;
  rubbleChunk: THREE.DodecahedronGeometry;
  rubbleMound: THREE.BufferGeometry;
}

class VertexColorBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];

  private readonly _mat = new THREE.Matrix4();
  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _euler = new THREE.Euler();
  private readonly _scale = new THREE.Vector3();
  private readonly _normalMat = new THREE.Matrix3();
  private readonly _v = new THREE.Vector3();
  private readonly _n = new THREE.Vector3();
  private readonly _col = new THREE.Color();

  addPart(
    geo: THREE.BufferGeometry,
    colorHex: number,
    sx: number,
    sy: number,
    sz: number,
    px: number,
    py: number,
    pz: number,
    rx = 0,
    ry = 0,
    rz = 0,
    shadeBottom = 1.0,
  ): void {
    const posAttr = geo.getAttribute('position');
    const normAttr = geo.getAttribute('normal');
    const idx = geo.getIndex();
    if (!posAttr || !normAttr) return;

    this._pos.set(px, py, pz);
    this._euler.set(rx, ry, rz);
    this._quat.setFromEuler(this._euler);
    this._scale.set(sx, sy, sz);
    this._mat.compose(this._pos, this._quat, this._scale);
    this._normalMat.getNormalMatrix(this._mat);
    this._col.setHex(colorHex);

    const triCount = idx ? idx.count : posAttr.count;
    let minY = Infinity;
    let maxY = -Infinity;
    if (shadeBottom < 0.999) {
      for (let i = 0; i < posAttr.count; i++) {
        const y = posAttr.getY(i);
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    const ySpan = Math.max(1e-4, maxY - minY);

    for (let i = 0; i < triCount; i++) {
      const vi = idx ? idx.getX(i) : i;
      this._v.fromBufferAttribute(posAttr, vi).applyMatrix4(this._mat);
      this._n.fromBufferAttribute(normAttr, vi).applyMatrix3(this._normalMat).normalize();

      this.positions.push(this._v.x, this._v.y, this._v.z);
      this.normals.push(this._n.x, this._n.y, this._n.z);

      let f = 1.0;
      if (shadeBottom < 0.999) {
        const t = (posAttr.getY(vi) - minY) / ySpan;
        f = shadeBottom + (1.0 - shadeBottom) * t;
      }
      // Subtle warm directional face tone for sculptural depth without extra lights
      const topBoost = this._n.y > 0.5 ? 1.06 : this._n.y < -0.5 ? 0.78 : 1.0;
      const mult = f * topBoost;
      this.colors.push(
        Math.min(1, this._col.r * mult),
        Math.min(1, this._col.g * mult),
        Math.min(1, this._col.b * mult),
      );
    }
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geo.computeBoundingSphere();
    return geo;
  }
}

function makeFallbackTexture(r: number, g: number, b: number, a = 255): THREE.DataTexture {
  const data = new Uint8Array([r, g, b, a]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

function buildGableRoofGeometry(): THREE.BufferGeometry {
  // Unit triangular gable prism: X in [-0.5, 0.5], Y in [0, 1], Z in [-0.5, 0.5]
  const fl = [-0.5, 0, 0.5];
  const fr = [0.5, 0, 0.5];
  const bl = [-0.5, 0, -0.5];
  const br = [0.5, 0, -0.5];
  const rl = [-0.5, 1, 0];
  const rr = [0.5, 1, 0];

  const positions = new Float32Array([
    ...fl, ...fr, ...rr,
    ...fl, ...rr, ...rl,
    ...br, ...bl, ...rl,
    ...br, ...rl, ...rr,
    ...fr, ...br, ...rr,
    ...bl, ...fl, ...rl,
    ...fl, ...bl, ...br,
    ...fl, ...br, ...fr,
  ]);

  const uvs = new Float32Array([
    0, 0, 1, 0, 1, 1,
    0, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1,
    0, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 0.5, 1,
    0, 0, 0, 1, 1, 1,
    0, 0, 1, 1, 1, 0,
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds 1 chunky merged rubble-mound BufferGeometry centered on the footprint.
 * Bottom skirt extends slightly below y = 0 so edges hug Small Earth's curvature cleanly.
 */
function buildRubbleMoundGeometry(
  unitBox: THREE.BoxGeometry,
  rubbleChunk: THREE.DodecahedronGeometry,
): THREE.BufferGeometry {
  const b = new VertexColorBuilder();

  // Broad irregular central mound lobes
  b.addPart(rubbleChunk, 0x625a54, 1.85, 0.92, 1.78, 0, 0.08, 0, 0.14, 0.2, 0.08, 0.65);
  b.addPart(rubbleChunk, 0x736960, 1.18, 0.85, 1.15, -0.22, 0.18, 0.16, 0.35, 0.8, 0.12, 0.72);
  b.addPart(rubbleChunk, 0x5c534c, 1.24, 0.82, 1.1, 0.24, 0.16, -0.15, -0.2, 1.2, 0.3, 0.7);
  b.addPart(rubbleChunk, 0x80756b, 1.05, 0.62, 1.22, 0.16, 0.08, 0.24, 0.12, 0.5, -0.25, 0.68);
  b.addPart(rubbleChunk, 0x4f4742, 1.12, 0.58, 1.02, -0.24, 0.06, -0.24, -0.25, 1.6, 0.15, 0.65);

  // Flattened foundation apron hugging sphere curvature (extends below y = 0)
  b.addPart(unitBox, 0x4a433e, 0.96, 0.48, 0.94, 0, -0.06, 0, 0.02, 0.05, -0.02, 0.6);

  // Jagged fractured masonry slabs, cream plaster chunks, and dark steel beams
  const slabs: Array<[number, number, number, number, number, number, number, number, number, number]> = [
    [0xc5bab0, 0.34, 0.12, 0.26, -0.14, 0.46, 0.08, 0.42, 0.35, -0.28],
    [0xa89d92, 0.28, 0.14, 0.32, 0.18, 0.44, 0.12, -0.35, 0.72, 0.48],
    [0x8f6b5c, 0.36, 0.11, 0.24, 0.04, 0.52, -0.12, 0.28, -0.55, 0.22],
    [0x6b645f, 0.26, 0.15, 0.26, -0.28, 0.30, -0.12, -0.45, 0.15, 0.62],
    [0xd2c7ba, 0.24, 0.09, 0.28, 0.28, 0.28, -0.22, 0.52, 0.9, -0.35],
    [0x3e454d, 0.56, 0.045, 0.055, -0.06, 0.56, 0.02, 0.34, 0.6, 0.22],
    [0x343a42, 0.48, 0.04, 0.05, 0.18, 0.50, -0.04, -0.26, -0.45, 0.48],
    [0x9a8f84, 0.22, 0.16, 0.18, -0.36, 0.18, 0.26, 0.2, 0.4, -0.5],
    [0x7d584b, 0.25, 0.12, 0.22, 0.35, 0.19, 0.22, -0.3, 0.85, 0.3],
    [0xb8afa3, 0.20, 0.14, 0.24, 0.02, 0.34, 0.32, 0.6, 0.2, -0.15],
  ];
  for (const [col, sx, sy, sz, px, py, pz, rx, ry, rz] of slabs) {
    b.addPart(unitBox, col, sx, sy, sz, px, py, pz, rx, ry, rz, 0.78);
  }

  return b.build();
}

const STYLE_PALETTES: Record<Exclude<BuildingStyle, 'house'>, FacadePalette> = {
  // Rich terracotta brick with cream sandstone trim and glowing warm sodium-amber windows
  brick: {
    base: '#7d362a',
    mortar: '#52231b',
    altBricks: ['#733126', '#8a3e30', '#692d23', '#924536'],
    pilaster: '#c9bba6',
    pilasterShade: '#968670',
    frame: '#261e1a',
    lit: '#ffdc91',
    litGlow: '#ffbc52',
    unlit: '#263447',
    shopGlow: '#ffd480',
    door: '#3b2118',
  },
  // Warm cream-plaster art-deco with bronze/charcoal frames
  commercial: {
    base: '#c4b59d',
    mortar: '#9a8b74',
    altBricks: ['#bcb098', '#cbbda5', '#b5a68e', '#d1c4ad'],
    pilaster: '#dfd3be',
    pilasterShade: '#a69880',
    frame: '#2a241f',
    lit: '#ffe3a1',
    litGlow: '#ffc35c',
    unlit: '#2a3c50',
    shopGlow: '#ffd98c',
    door: '#26201c',
  },
  // Dark Pacific slate-timber with cedar accents and warm amber-lit dusk windows
  slate: {
    base: '#2e3a47',
    mortar: '#1d2630',
    altBricks: ['#293440', '#34414f', '#252f3a', '#394756'],
    pilaster: '#70523c',
    pilasterShade: '#4a3526',
    frame: '#161c24',
    lit: '#ffda91',
    litGlow: '#ffbb55',
    unlit: '#1d2938',
    shopGlow: '#ffd178',
    door: '#2a1d15',
  },
};

const HOUSE_PALETTES: FacadePalette[] = [
  // Mustard craftsman
  {
    base: '#b58b3d',
    mortar: '#8f6b2b',
    altBricks: ['#ad8438', '#be9444', '#a57c33', '#c49b4b'],
    pilaster: '#eae1ce',
    pilasterShade: '#b8ae99',
    frame: '#ede6d8',
    lit: '#ffe29c',
    litGlow: '#ffc057',
    unlit: '#263648',
    shopGlow: '#ffd784',
    door: '#5f2d22',
    shutter: '#2d4238',
  },
  // Sage craftsman
  {
    base: '#5c7260',
    mortar: '#425546',
    altBricks: ['#566b5a', '#647b68', '#4e6352', '#6b826f'],
    pilaster: '#e8e1d2',
    pilasterShade: '#b4ac9b',
    frame: '#ede7da',
    lit: '#ffe29c',
    litGlow: '#ffc057',
    unlit: '#263648',
    shopGlow: '#ffd784',
    door: '#7d3024',
    shutter: '#303b35',
  },
  // Rust craftsman
  {
    base: '#8e4732',
    mortar: '#683121',
    altBricks: ['#85412d', '#984e38', '#7d3b28', '#a0553e'],
    pilaster: '#ebe2d3',
    pilasterShade: '#b9af9d',
    frame: '#f0e9dc',
    lit: '#ffe29c',
    litGlow: '#ffc057',
    unlit: '#263648',
    shopGlow: '#ffd784',
    door: '#293a47',
    shutter: '#283644',
  },
];

function makeFacadeTexturePair(style: BuildingStyle, palette: FacadePalette): FacadeTexturePair {
  if (typeof document === 'undefined') {
    return {
      map: makeFallbackTexture(142, 124, 108, 255),
      emissiveMap: makeFallbackTexture(255, 190, 90, 255),
    };
  }

  const size = 512;
  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const ctx = albedo.getContext('2d')!;

  const emCanvas = document.createElement('canvas');
  emCanvas.width = size;
  emCanvas.height = size;
  const em = emCanvas.getContext('2d')!;
  em.fillStyle = '#000000';
  em.fillRect(0, 0, size, size);

  ctx.fillStyle = palette.base;
  ctx.fillRect(0, 0, size, size);

  if (style === 'brick') {
    const rowH = 16;
    const brickW = 48;
    ctx.fillStyle = palette.mortar;
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += rowH) {
      const rowIdx = y / rowH;
      const offset = (rowIdx % 2) * (brickW / 2);
      for (let x = -offset; x < size; x += brickW) {
        const hash = Math.abs((rowIdx * 31 + Math.floor(x / brickW) * 17) % 4);
        ctx.fillStyle = palette.altBricks[hash];
        ctx.fillRect(x + 2, y + 2, brickW - 3, rowH - 3);
      }
    }
  } else if (style === 'commercial' || style === 'slate') {
    const panelH = 64;
    const panelW = 128;
    for (let y = 0; y < size; y += panelH) {
      for (let x = 0; x < size; x += panelW) {
        const hash = ((y / panelH) * 11 + (x / panelW) * 7) % 4;
        ctx.fillStyle = palette.altBricks[hash];
        ctx.fillRect(x, y, panelW, panelH);
        ctx.fillStyle = 'rgba(255,244,224,0.08)';
        ctx.fillRect(x + 2, y + 2, panelW - 4, 3);
        ctx.fillStyle = palette.mortar;
        ctx.fillRect(x, y + panelH - 3, panelW, 3);
        ctx.fillRect(x + panelW - 3, y, 3, panelH);
      }
    }
  } else {
    const boardH = 20;
    for (let y = 0; y < size; y += boardH) {
      const hash = (y / boardH) % 4;
      ctx.fillStyle = palette.altBricks[hash];
      ctx.fillRect(0, y, size, boardH);
      ctx.fillStyle = 'rgba(0,0,0,0.16)';
      ctx.fillRect(0, y + boardH - 3, size, 3);
      ctx.fillStyle = 'rgba(255,245,225,0.08)';
      ctx.fillRect(0, y, size, 2);
    }
  }

  const pilasterXs = style === 'house' ? [0, size - 24] : [0, 160, 336, size - 22];
  for (const px of pilasterXs) {
    const pw = style === 'house' ? 24 : 20;
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(px - 4, 0, pw + 8, size);
    ctx.fillStyle = palette.pilaster;
    ctx.fillRect(px, 0, pw, size);
    ctx.fillStyle = palette.pilasterShade;
    ctx.fillRect(px + pw - 5, 0, 5, size);
    ctx.fillStyle = 'rgba(255,248,232,0.18)';
    ctx.fillRect(px + 2, 0, 3, size);
  }

  if (style !== 'house') {
    for (const by of [14, 128, 250, 368]) {
      ctx.fillStyle = 'rgba(0,0,0,0.24)';
      ctx.fillRect(0, by + 10, size, 12);
      ctx.fillStyle = palette.pilaster;
      ctx.fillRect(0, by, size, 12);
      ctx.fillStyle = palette.pilasterShade;
      ctx.fillRect(0, by + 8, size, 4);
    }
  } else {
    ctx.fillStyle = '#625d56';
    ctx.fillRect(0, size - 68, size, 68);
    ctx.fillStyle = '#48443e';
    for (let y = size - 68; y < size; y += 17) {
      ctx.fillRect(0, y, size, 2);
      const off = (((y - (size - 68)) / 17) % 2) * 24;
      for (let x = off; x < size; x += 48) {
        ctx.fillRect(x, y, 2, 17);
      }
    }
  }

  const rows = style === 'house' ? 2 : 3;
  const cols = style === 'house' ? 3 : 4;
  const cellW = size / cols;
  const topStart = style === 'house' ? 54 : 34;
  const rowStep = style === 'house' ? 148 : 112;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (style === 'house' && r === 1 && c === 1) continue;

      const wx = Math.round(c * cellW + 30);
      const wy = Math.round(topStart + r * rowStep);
      const ww = Math.round(cellW - 60);
      const wh = style === 'house' ? 84 : 70;
      const lit = (r * 5 + c * 7 + (style === 'slate' ? 2 : 0)) % 4 !== 0;

      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.fillRect(wx - 4, wy + wh + 6, ww + 8, 16);
      ctx.fillStyle = 'rgba(0,0,0,0.20)';
      ctx.fillRect(wx - 7, wy - 7, ww + 14, wh + 14);

      ctx.fillStyle = palette.pilaster;
      ctx.fillRect(wx - 8, wy - 10, ww + 16, 10);
      ctx.fillRect(wx - 9, wy + wh + 2, ww + 18, 9);

      if (style === 'house') {
        ctx.fillStyle = palette.shutter ?? '#2d4238';
        ctx.fillRect(wx - 18, wy - 2, 14, wh + 4);
        ctx.fillRect(wx + ww + 4, wy - 2, 14, wh + 4);
      }

      ctx.fillStyle = palette.frame;
      ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);

      const grad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
      if (lit) {
        grad.addColorStop(0, '#fff0c2');
        grad.addColorStop(0.6, palette.lit);
        grad.addColorStop(1, '#d98f3a');
      } else {
        grad.addColorStop(0, '#1a2636');
        grad.addColorStop(1, palette.unlit);
      }
      ctx.fillStyle = grad;
      ctx.fillRect(wx, wy, ww, wh);

      // Soft warm curtain band on upper quarter of lit windows
      if (lit && (r + c) % 2 === 0) {
        ctx.fillStyle = 'rgba(130,72,24,0.24)';
        ctx.fillRect(wx, wy, ww, Math.round(wh * 0.24));
      }

      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath();
      ctx.moveTo(wx, wy + wh * 0.45);
      ctx.lineTo(wx + ww * 0.65, wy);
      ctx.lineTo(wx + ww * 0.9, wy);
      ctx.lineTo(wx, wy + wh * 0.72);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = palette.frame;
      ctx.fillRect(wx + ww / 2 - 2, wy, 4, wh);
      ctx.fillRect(wx, wy + wh / 2 - 2, ww, 4);

      if (lit) {
        em.fillStyle = palette.litGlow;
        em.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
        em.fillStyle = '#000000';
        em.fillRect(wx + ww / 2 - 2, wy, 4, wh);
        em.fillRect(wx, wy + wh / 2 - 2, ww, 4);
      }
    }
  }

  if (style === 'house') {
    const dx = size / 2 - 36;
    const dy = 296;
    const dw = 72;
    const dh = 148;
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(dx - 10, dy - 8, dw + 20, dh + 12);
    ctx.fillStyle = palette.frame;
    ctx.fillRect(dx - 7, dy - 7, dw + 14, dh + 7);
    ctx.fillStyle = palette.door;
    ctx.fillRect(dx, dy + 28, dw, dh - 28);
    ctx.fillStyle = '#ffebad';
    ctx.fillRect(dx + 4, dy + 2, dw - 8, 24);
    em.fillStyle = palette.litGlow;
    em.fillRect(dx + 6, dy + 4, dw - 12, 20);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(dx + 12, dy + 42, dw - 24, 38);
    ctx.fillRect(dx + 12, dy + 92, dw - 24, 42);
    ctx.fillStyle = '#ecc054';
    ctx.beginPath();
    ctx.arc(dx + dw - 14, dy + 90, 5, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.fillRect(0, 380, size, 26);

    const bayXs = [28, 190, 366];
    const bayWs = [122, 134, 118];
    for (let i = 0; i < 3; i++) {
      const bx = bayXs[i];
      const bw = bayWs[i];
      const by = 402;
      const bh = 98;
      ctx.fillStyle = palette.frame;
      ctx.fillRect(bx - 5, by - 5, bw + 10, bh + 5);

      if (i === 1) {
        ctx.fillStyle = palette.shopGlow;
        ctx.fillRect(bx + 18, by + 10, bw - 36, bh - 10);
        em.fillStyle = palette.litGlow;
        em.fillRect(bx + 20, by + 12, bw - 40, bh - 16);
        ctx.fillStyle = palette.frame;
        ctx.fillRect(bx + bw / 2 - 3, by + 8, 6, bh - 8);
        ctx.fillStyle = '#d4d8dd';
        ctx.fillRect(bx + bw / 2 - 12, by + 56, 4, 22);
        ctx.fillRect(bx + bw / 2 + 8, by + 56, 4, 22);
      } else {
        const sGrad = ctx.createLinearGradient(bx, by, bx, by + bh);
        sGrad.addColorStop(0, '#fff3c9');
        sGrad.addColorStop(1, palette.shopGlow);
        ctx.fillStyle = sGrad;
        ctx.fillRect(bx, by, bw, bh);
        em.fillStyle = palette.litGlow;
        em.fillRect(bx + 4, by + 4, bw - 8, bh - 8);
        ctx.fillStyle = 'rgba(30,20,14,0.44)';
        ctx.fillRect(bx + 8, by + bh - 34, bw - 16, 34);
        em.fillStyle = '#18100a';
        em.fillRect(bx + 8, by + bh - 34, bw - 16, 34);
        ctx.fillStyle = palette.frame;
        ctx.fillRect(bx + bw / 2 - 2, by, 4, bh);
      }
    }
  }

  const grimeGrad = ctx.createLinearGradient(0, size - 78, 0, size);
  grimeGrad.addColorStop(0, 'rgba(18,14,12,0)');
  grimeGrad.addColorStop(1, 'rgba(18,14,12,0.50)');
  ctx.fillStyle = grimeGrad;
  ctx.fillRect(0, size - 78, size, 78);

  const map = new THREE.CanvasTexture(albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const emissiveMap = new THREE.CanvasTexture(emCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = 2;

  return { map, emissiveMap };
}

interface FacadePbrMaps {
  bumpMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

function facadeHash(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Generates paired architectural bumpMap (mortar/siding/concrete relief + recessed glass) & roughnessMap (glossy windows vs varied masonry/timber). */
function makeFacadePbrMaps(style: BuildingStyle): FacadePbrMaps | null {
  if (typeof document === 'undefined') return null;
  const size = 512;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  // Base wall height & matte roughness
  bCtx.fillStyle = '#c4c4c4';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = style === 'slate' ? '#b8b8b8' : style === 'commercial' ? '#c8c8c8' : '#e2e2e2';
  rCtx.fillRect(0, 0, size, size);

  // Masonry / precast concrete / timber clapboard surface relief & deterministic weathering
  if (style === 'brick') {
    const rowH = 16;
    const brickW = 48;
    for (let y = 0; y < size; y += rowH) {
      const rowIdx = Math.floor(y / rowH);
      const offset = (rowIdx % 2) * (brickW / 2);
      for (let x = -offset; x < size; x += brickW) {
        const hVal = facadeHash(x + 17, rowIdx * 7);
        const bShade = Math.round(196 + hVal * 26);
        const rShade = Math.round(202 + hVal * 32);
        bCtx.fillStyle = `rgb(${bShade},${bShade},${bShade})`;
        bCtx.fillRect(x + 2, y + 2, brickW - 2, rowH - 2);
        rCtx.fillStyle = `rgb(${rShade},${rShade},${rShade})`;
        rCtx.fillRect(x + 2, y + 2, brickW - 2, rowH - 2);
      }
      bCtx.fillStyle = '#686868';
      bCtx.fillRect(0, y, size, 2);
      rCtx.fillStyle = '#f2f2f2';
      rCtx.fillRect(0, y, size, 2);
      for (let x = -offset; x < size; x += brickW) {
        bCtx.fillRect(x, y, 2, rowH);
        rCtx.fillRect(x, y, 2, rowH);
      }
    }
    // Grounded damp stone plinth band along lower 12%
    bCtx.fillStyle = '#d8d8d8';
    bCtx.fillRect(0, Math.round(size * 0.88) - 4, size, 5);
    rCtx.fillStyle = '#a0a0a0';
    rCtx.fillRect(0, Math.round(size * 0.88), size, Math.round(size * 0.12));
  } else if (style === 'commercial' || style === 'slate') {
    // Precast architectural concrete panels with form-tie dimples & aggregate variation
    for (let py = 0; py < size; py += 64) {
      for (let px = 0; px < size; px += 128) {
        const pHash = facadeHash(px * 0.13, py * 0.17);
        const bShade = Math.round(188 + pHash * 22);
        const rShade = Math.round((style === 'slate' ? 168 : 186) + pHash * 36);
        bCtx.fillStyle = `rgb(${bShade},${bShade},${bShade})`;
        bCtx.fillRect(px + 2, py + 2, 124, 60);
        rCtx.fillStyle = `rgb(${rShade},${rShade},${rShade})`;
        rCtx.fillRect(px + 2, py + 2, 124, 60);
        // Form-tie dimples
        bCtx.fillStyle = '#707070';
        bCtx.fillRect(px + 14, py + 14, 4, 4);
        bCtx.fillRect(px + 110, py + 14, 4, 4);
        bCtx.fillRect(px + 14, py + 46, 4, 4);
        bCtx.fillRect(px + 110, py + 46, 4, 4);
      }
    }
    // Fine concrete aggregate speckle
    for (let i = 0; i < 600; i++) {
      const sx = Math.floor(facadeHash(i, 3.1) * size);
      const sy = Math.floor(facadeHash(i, 9.7) * size);
      const sp = facadeHash(i, 15.3) > 0.5 ? 216 : 162;
      bCtx.fillStyle = `rgba(${sp},${sp},${sp},0.35)`;
      bCtx.fillRect(sx, sy, 2, 2);
      rCtx.fillStyle = `rgba(${sp},${sp},${sp},0.28)`;
      rCtx.fillRect(sx, sy, 3, 2);
    }
    // Crisp reveal joints & grounded base plinth
    bCtx.fillStyle = '#6c6c6c';
    for (let y = 0; y < size; y += 64) bCtx.fillRect(0, y, size, 3);
    for (let x = 0; x < size; x += 128) bCtx.fillRect(x, 0, 3, size);
    rCtx.fillStyle = '#929292';
    rCtx.fillRect(0, Math.round(size * 0.90), size, Math.round(size * 0.10));
  } else {
    // Timber clapboard siding with grain fibers, per-plank satin variation & stone foundation band
    for (let y = 0; y < size - 68; y += 16) {
      const plankIdx = Math.floor(y / 16);
      const pHash = facadeHash(plankIdx * 1.9, 4.7);
      const rShade = Math.round(196 + pHash * 42);
      rCtx.fillStyle = `rgb(${rShade},${rShade},${rShade})`;
      rCtx.fillRect(0, y, size, 16);
      // Subtle horizontal timber fiber striations
      for (let f = 0; f < 3; f++) {
        const fy = y + 3 + f * 4;
        const gShade = Math.round(176 + facadeHash(plankIdx, f * 11.3) * 34);
        bCtx.fillStyle = `rgb(${gShade},${gShade},${gShade})`;
        bCtx.fillRect(0, fy, size, 1);
      }
      bCtx.fillStyle = '#7c7c7c';
      bCtx.fillRect(0, y, size, 3);
    }
    // Foundation contact band (bottom 14%)
    bCtx.fillStyle = '#d4d4d4';
    bCtx.fillRect(0, size - 72, size, 4);
    rCtx.fillStyle = '#a8a8a8';
    rCtx.fillRect(0, size - 68, size, 68);
  }

  // Upper floor windows: raised lintel/sill in bump, deep recessed glass in bump, ultra-glossy glass in roughnessMap
  const rows = style === 'house' ? 2 : 3;
  const cols = style === 'house' ? 3 : 4;
  const cellW = size / cols;
  const topStart = style === 'house' ? 54 : 34;
  const rowStep = style === 'house' ? 148 : 112;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (style === 'house' && r === 1 && c === 1) continue;
      const wx = Math.round(c * cellW + 30);
      const wy = Math.round(topStart + r * rowStep);
      const ww = Math.round(cellW - 60);
      const wh = style === 'house' ? 84 : 70;

      // Raised sill & lintel
      bCtx.fillStyle = '#f8f8f8';
      bCtx.fillRect(wx - 8, wy - 10, ww + 16, 10);
      bCtx.fillRect(wx - 9, wy + wh + 2, ww + 18, 9);

      // Deep recessed glass pane
      bCtx.fillStyle = '#181818';
      bCtx.fillRect(wx, wy, ww, wh);
      // Raised mullions
      bCtx.fillStyle = '#d8d8d8';
      bCtx.fillRect(wx + ww / 2 - 2, wy, 4, wh);
      bCtx.fillRect(wx, wy + wh / 2 - 2, ww, 4);

      // Mirror-glossy reflective glass in roughnessMap (low roughness = specular sunset reflection!)
      rCtx.fillStyle = '#121212';
      rCtx.fillRect(wx, wy, ww, wh);
      rCtx.fillStyle = '#9e9e9e';
      rCtx.fillRect(wx + ww / 2 - 2, wy, 4, wh);
      rCtx.fillRect(wx, wy + wh / 2 - 2, ww, 4);
      // Subtle vertical rain-streak sheen beneath commercial/slate window sills
      if (style === 'commercial' || style === 'slate') {
        rCtx.fillStyle = 'rgba(130,130,130,0.35)';
        rCtx.fillRect(wx + 4, wy + wh + 10, ww - 8, 16);
      }
    }
  }

  // Ground-floor storefront glass bays
  if (style !== 'house') {
    const bayXs = [28, 190, 366];
    const bayWs = [122, 134, 118];
    for (let i = 0; i < 3; i++) {
      const bx = bayXs[i];
      const bw = bayWs[i];
      const by = 402;
      const bh = 98;
      bCtx.fillStyle = '#202020';
      bCtx.fillRect(bx, by, bw, bh);
      rCtx.fillStyle = '#161616';
      rCtx.fillRect(bx, by, bw, bh);
    }
  }

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = 4;

  return { bumpMap, roughnessMap };
}

function makeScorchCrackTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    return makeFallbackTexture(24, 18, 16, 220);
  }
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 120);
  grad.addColorStop(0, 'rgba(12,9,7,0.95)');
  grad.addColorStop(0.42, 'rgba(30,22,18,0.78)');
  grad.addColorStop(0.74, 'rgba(42,32,26,0.38)');
  grad.addColorStop(1, 'rgba(20,16,14,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, 120, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(10,8,7,0.96)';
  ctx.beginPath();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const r = 26 + ((i * 19) % 20);
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(12,9,8,0.96)';
  ctx.lineCap = 'round';
  for (let k = 0; k < 10; k++) {
    const baseAngle = (k / 10) * Math.PI * 2 + 0.14;
    ctx.lineWidth = k % 2 === 0 ? 6.0 : 3.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let s = 1; s <= 4; s++) {
      const dist = s * 26;
      const jitter = ((k * 7 + s * 13) % 11) - 5;
      ctx.lineTo(
        cx + Math.cos(baseAngle) * dist + Math.sin(baseAngle) * jitter * 1.9,
        cy + Math.sin(baseAngle) * dist - Math.cos(baseAngle) * jitter * 1.9,
      );
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const STYLE_DEBRIS_COLORS: Record<BuildingStyle, number[]> = {
  brick: [0x7d362a, 0x5c261d, 0xb8382e, 0xc9bba6, 0x8d8278, 0x3b322d],
  commercial: [0xc4b59d, 0x9b8e7a, 0x2a3b52, 0xdfd3be, 0x95b8d1, 0x4b433c],
  slate: [0x2e3a47, 0x1f2833, 0x70523c, 0x8ec5e8, 0x5f6b78, 0x1c222a],
  house: [0xb58b3d, 0x5c7260, 0x8e4732, 0xebe2d3, 0x4a3b31, 0x90b9d4],
};

const STYLE_RUBBLE_TINT: Record<BuildingStyle, number> = {
  brick: 0xd49684,
  commercial: 0xe6dcc8,
  slate: 0x9cb1c4,
  house: 0xd4bfa0,
};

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
  private readonly geos: SharedGeometries;
  private readonly mats: SharedMaterials;
  private readonly buildings: BuildingRecord[] = [];

  // Pre-allocated 320-instance slab debris pool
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

  // Pre-allocated 192-instance chunky 3D rubble mound pool (1 draw call for all ruins)
  private readonly rubbleMoundMesh: THREE.InstancedMesh;
  private rubbleCursor = 0;
  private activeRubbleCount = 0;

  // Reusable scratch math objects (zero per-frame heap allocations)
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

  constructor(scene: THREE.Scene, world: RAPIER.World, rapier: typeof RAPIER) {
    this.scene = scene;
    this.world = world;
    this.rapier = rapier;

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const rubbleChunk = new THREE.DodecahedronGeometry(0.32, 0);

    this.geos = {
      unitBox,
      unitCyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
      unitCone: new THREE.ConeGeometry(0.5, 1, 10),
      gableRoof: buildGableRoofGeometry(),
      decalPlane: new THREE.PlaneGeometry(1, 1),
      rubbleChunk,
      rubbleMound: buildRubbleMoundGeometry(unitBox, rubbleChunk),
    };

    const brickTex = makeFacadeTexturePair('brick', STYLE_PALETTES.brick);
    const commTex = makeFacadeTexturePair('commercial', STYLE_PALETTES.commercial);
    const slateTex = makeFacadeTexturePair('slate', STYLE_PALETTES.slate);
    const houseTexList = HOUSE_PALETTES.map((pal) => makeFacadeTexturePair('house', pal));

    this.mats = {
      facades: {
        brick: new THREE.MeshStandardMaterial({
          map: brickTex.map,
          emissive: 0xffbc52,
          emissiveMap: brickTex.emissiveMap,
          emissiveIntensity: 0.95,
          roughness: 0.86,
          metalness: 0.04,
        }),
        commercial: new THREE.MeshStandardMaterial({
          map: commTex.map,
          emissive: 0xffc663,
          emissiveMap: commTex.emissiveMap,
          emissiveIntensity: 0.95,
          roughness: 0.76,
          metalness: 0.1,
        }),
        slate: new THREE.MeshStandardMaterial({
          map: slateTex.map,
          emissive: 0xffbe59,
          emissiveMap: slateTex.emissiveMap,
          emissiveIntensity: 0.95,
          roughness: 0.66,
          metalness: 0.22,
        }),
      },
      houseFacades: houseTexList.map(
        (tex) =>
          new THREE.MeshStandardMaterial({
            map: tex.map,
            emissive: 0xffc25c,
            emissiveMap: tex.emissiveMap,
            emissiveIntensity: 0.95,
            roughness: 0.88,
            metalness: 0.02,
          }),
      ),
      trimVertex: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.82,
        metalness: 0.12,
      }),
      stage1Vertex: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.44,
        metalness: 0.24,
      }),
      stage2Vertex: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.68,
        metalness: 0.26,
      }),
      scorchDecal: new THREE.MeshBasicMaterial({
        map: makeScorchCrackTexture(),
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
      debris: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.76,
        metalness: 0.12,
      }),
      rubbleMound: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.9,
        metalness: 0.1,
      }),
    };

    // Pre-allocated 320-instance slab shatter pool
    this.debrisMesh = new THREE.InstancedMesh(
      this.geos.rubbleChunk,
      this.mats.debris,
      BUILDING_DEBRIS_POOL_SIZE,
    );
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.castShadow = false;
    this.debrisMesh.receiveShadow = false;
    this.debrisMesh.visible = false;

    // Pre-allocated 192-instance Stage 3 rubble mound pool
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

  /** Number of shared template/instanced geometries maintained globally. */
  get sharedGeometryCount(): number {
    return Object.keys(this.geos).length;
  }

  /** Maximum visible meshes emitted per building at any destruction stage. */
  get drawCallsPerBuilding(): number {
    return 4;
  }

  /** Number of currently active tumbling debris chunks in the pool. */
  get activeDebris(): number {
    return this.activeDebrisCount;
  }

  /** Number of collapsed buildings currently displaying a rubble mound. */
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

    // Mesh 1: textured facade core (shared unitBox scaled to exact collider bounds)
    const facadeMesh = new THREE.Mesh(this.geos.unitBox, facadeMat);
    facadeMesh.scale.set(w, h, d);
    facadeMesh.position.set(0, h / 2, 0);
    facadeMesh.castShadow = true;
    facadeMesh.receiveShadow = true;
    root.add(facadeMesh);

    // Merged vertex-colored builders for Mesh 2 (static trim), Mesh 3 (stage 1), Mesh 4 (stage 2)
    const staticBuilder = new VertexColorBuilder();
    const stage1Builder = new VertexColorBuilder();
    const stage2Builder = new VertexColorBuilder();

    let roofExtraH = 1.2;
    if (style === 'house') {
      roofExtraH = this.buildHouseDetails(staticBuilder, stage1Builder, stage2Builder, w, h, d);
    } else {
      roofExtraH = this.buildDowntownDetails(
        staticBuilder,
        stage1Builder,
        stage2Builder,
        w,
        h,
        d,
        style,
        buildingId,
      );
    }

    const staticTrimMesh = new THREE.Mesh(staticBuilder.build(), this.mats.trimVertex);
    staticTrimMesh.castShadow = false;
    staticTrimMesh.receiveShadow = true;

    const stage1Mesh = new THREE.Mesh(stage1Builder.build(), this.mats.stage1Vertex);
    stage1Mesh.castShadow = false;
    stage1Mesh.receiveShadow = false;

    const stage2Mesh = new THREE.Mesh(stage2Builder.build(), this.mats.stage2Vertex);
    stage2Mesh.castShadow = false;
    stage2Mesh.receiveShadow = false;

    // Hidden impact crack/scorch scar decal (replaces stage1Mesh slot when revealed)
    const scorchDecal = new THREE.Mesh(this.geos.decalPlane, this.mats.scorchDecal);
    scorchDecal.visible = false;

    root.add(staticTrimMesh, stage1Mesh, stage2Mesh, scorchDecal);

    // Place visual group flush with sphere surface (altitude = 0)
    const visualMat = surfaceTransformMatrix(lat, lon, heading, 0);
    const baseVisualPos = new THREE.Vector3().setFromMatrixPosition(visualMat);
    const baseVisualQuat = new THREE.Quaternion().setFromRotationMatrix(visualMat);
    root.position.copy(baseVisualPos);
    root.quaternion.copy(baseVisualQuat);
    this.scene.add(root);

    // Exact tangent-plane OBB + Rapier fixed cuboid collider (altitude = hy)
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

  private buildDowntownDetails(
    staticB: VertexColorBuilder,
    stage1B: VertexColorBuilder,
    stage2B: VertexColorBuilder,
    w: number,
    h: number,
    d: number,
    style: Exclude<BuildingStyle, 'house'>,
    buildingId: number,
  ): number {
    const awningColor = style === 'brick' ? 0xb8382e : style === 'slate' ? 0x215946 : 0x27476e;
    const pilasterColor = style === 'brick' ? 0x6f3126 : style === 'slate' ? 0x6e513b : 0xc9bba6;
    const stoneColor = 0xc9bba6;
    const roofTrimColor = 0x3b414a;
    const roofDarkColor = 0x252a30;
    const glassColor = 0x7cb9e0;
    const steelColor = 0x9ca6b2;
    const metalDarkColor = 0x22262d;
    const woodBarrelColor = 0x7c502e;

    // Static vertical corner pilasters giving crisp physical relief
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        staticB.addPart(
          this.geos.unitBox,
          pilasterColor,
          0.38,
          h,
          0.38,
          sx * (w / 2 + 0.04),
          h / 2,
          sz * (d / 2 + 0.04),
          0,
          0,
          0,
          0.8,
        );
      }
    }

    // Foundation plinth rim + stepped roof cornice + flat roof tar deck
    staticB.addPart(this.geos.unitBox, 0x453e38, w + 0.24, 0.34, d + 0.24, 0, 0.17, 0);
    staticB.addPart(this.geos.unitBox, stoneColor, w + 0.52, 0.38, d + 0.52, 0, h + 0.14, 0);
    staticB.addPart(this.geos.unitBox, roofDarkColor, w - 0.1, 0.12, d - 0.1, 0, h + 0.38, 0);

    // Stage 1 destructible storefront awnings, valance lips, glass panes, sills, brackets
    const awningW = w * 0.88;
    const awningY = Math.min(3.15, h * 0.42);
    for (const sz of [-1, 1]) {
      stage1B.addPart(
        this.geos.unitBox,
        awningColor,
        awningW,
        0.24,
        1.35,
        0,
        awningY,
        sz * (d / 2 + 0.62),
        sz * 0.28,
        0,
        0,
      );
      stage1B.addPart(
        this.geos.unitBox,
        stoneColor,
        awningW + 0.08,
        0.22,
        0.14,
        0,
        awningY - 0.24,
        sz * (d / 2 + 1.24),
      );
      const glassH = Math.max(1.4, awningY - 0.65);
      stage1B.addPart(
        this.geos.unitBox,
        glassColor,
        awningW * 0.86,
        glassH,
        0.12,
        0,
        glassH / 2 + 0.28,
        sz * (d / 2 + 0.08),
      );
      stage1B.addPart(
        this.geos.unitBox,
        metalDarkColor,
        awningW * 0.9,
        0.16,
        0.22,
        0,
        0.24,
        sz * (d / 2 + 0.11),
      );
      for (const sx of [-0.36, 0.36]) {
        stage1B.addPart(
          this.geos.unitBox,
          metalDarkColor,
          0.12,
          0.95,
          0.12,
          sx * awningW,
          awningY - 0.45,
          sz * (d / 2 + 0.45),
        );
      }
    }

    // Stage 2 destructible parapet rim walls around roofline
    const parapetH = 0.74;
    const parapetT = 0.38;
    stage2B.addPart(this.geos.unitBox, roofTrimColor, w + 0.78, parapetH, parapetT, 0, h + 0.56, d / 2 + 0.16);
    stage2B.addPart(this.geos.unitBox, roofTrimColor, w + 0.78, parapetH, parapetT, 0, h + 0.56, -(d / 2 + 0.16));
    stage2B.addPart(this.geos.unitBox, roofTrimColor, parapetT, parapetH, d + 0.4, w / 2 + 0.16, h + 0.56, 0);
    stage2B.addPart(this.geos.unitBox, roofTrimColor, parapetT, parapetH, d + 0.4, -(w / 2 + 0.16), h + 0.56, 0);

    // Stage 2 rooftop props: twin HVAC units, access hatch, vent pipes, optional water barrel tower
    const roofY = h + 0.42;
    for (const offset of [-0.14, 0.16]) {
      const hx = w * offset;
      const hz = d * 0.16;
      stage2B.addPart(this.geos.unitBox, steelColor, 1.55, 0.85, 1.4, hx, roofY + 0.42, hz, 0, 0, 0, 0.85);
      stage2B.addPart(this.geos.unitCyl, metalDarkColor, 0.98, 0.08, 0.98, hx, roofY + 0.87, hz);
    }

    stage2B.addPart(this.geos.unitBox, roofTrimColor, 1.4, 1.05, 1.4, -w * 0.26, roofY + 0.52, -d * 0.22);
    stage2B.addPart(this.geos.unitBox, steelColor, 1.52, 0.12, 1.52, -w * 0.26, roofY + 1.08, -d * 0.22);

    stage2B.addPart(this.geos.unitCyl, steelColor, 0.28, 1.45, 0.28, w * 0.32, roofY + 0.72, -d * 0.24);
    stage2B.addPart(this.geos.unitCyl, steelColor, 0.22, 1.15, 0.22, w * 0.24, roofY + 0.58, -d * 0.28);

    let extraH = 1.6;
    if (style === 'brick' || buildingId % 2 === 0) {
      const bx = w * 0.22;
      const bz = -d * 0.02;
      for (const lx of [-0.46, 0.46]) {
        for (const lz of [-0.46, 0.46]) {
          stage2B.addPart(this.geos.unitBox, metalDarkColor, 0.14, 1.05, 0.14, bx + lx, roofY + 0.52, bz + lz);
        }
      }
      stage2B.addPart(this.geos.unitCyl, woodBarrelColor, 1.45, 1.65, 1.45, bx, roofY + 1.85, bz, 0, 0, 0, 0.82);
      stage2B.addPart(this.geos.unitCone, roofTrimColor, 1.62, 0.72, 1.62, bx, roofY + 3.03, bz);
      extraH = 3.8;
    }
    return extraH;
  }

  private buildHouseDetails(
    staticB: VertexColorBuilder,
    stage1B: VertexColorBuilder,
    stage2B: VertexColorBuilder,
    w: number,
    h: number,
    d: number,
  ): number {
    const shingleColor = 0x3f342d;
    const creamTrimColor = 0xe6dcc9;
    const foundationColor = 0x5c5750;
    const brickChimneyColor = 0x7d362a;
    const dormerRoofColor = 0x2a2623;
    const warmGlowColor = 0xffca63;

    // Gabled shingle roof with overhanging eaves, fascia trim, foundation, and door frame
    const roofH = Math.max(2.3, d * 0.38);
    staticB.addPart(this.geos.gableRoof, shingleColor, w + 0.92, roofH, d + 1.0, 0, h - 0.02, 0, 0, 0, 0, 0.78);
    staticB.addPart(this.geos.unitBox, creamTrimColor, w + 0.98, 0.22, 0.16, 0, h + 0.02, d / 2 + 0.52);
    staticB.addPart(this.geos.unitBox, creamTrimColor, w + 0.98, 0.22, 0.16, 0, h + 0.02, -(d / 2 + 0.52));
    staticB.addPart(this.geos.unitBox, foundationColor, w + 0.18, 0.45, d + 0.18, 0, 0.22, 0);
    staticB.addPart(this.geos.unitBox, warmGlowColor, 1.02, 1.98, 0.12, 0, 1.15, d / 2 + 0.05);

    // Stage 1 destructible front porch overhang, deck step & support posts
    const porchW = w * 0.58;
    const porchD = 1.65;
    const porchZ = d / 2 + porchD / 2;
    stage1B.addPart(this.geos.unitBox, creamTrimColor, porchW, 0.28, porchD, 0, 0.14, porchZ);
    stage1B.addPart(this.geos.unitBox, shingleColor, porchW + 0.35, 0.22, porchD + 0.25, 0, 2.62, porchZ + 0.05, 0.16, 0, 0);
    for (const sx of [-1, 1]) {
      stage1B.addPart(
        this.geos.unitBox,
        creamTrimColor,
        0.22,
        2.42,
        0.22,
        sx * (porchW / 2 - 0.18),
        1.35,
        d / 2 + porchD - 0.18,
      );
    }

    // Stage 2 destructible brick chimney + flue cap + front roof dormers
    const chX = w * 0.28;
    const chZ = -d * 0.12;
    stage2B.addPart(this.geos.unitBox, brickChimneyColor, 0.92, 2.8, 0.92, chX, h + roofH * 0.65, chZ, 0, 0, 0, 0.8);
    stage2B.addPart(this.geos.unitBox, creamTrimColor, 1.12, 0.22, 1.12, chX, h + roofH * 0.65 + 1.48, chZ);

    for (const dx of [-w * 0.22, w * 0.22]) {
      const dmZ = d * 0.25;
      const dmY = h + roofH * 0.42;
      stage2B.addPart(this.geos.unitBox, creamTrimColor, 1.25, 1.05, 1.35, dx, dmY, dmZ);
      stage2B.addPart(this.geos.unitBox, dormerRoofColor, 1.48, 0.24, 1.56, dx, dmY + 0.62, dmZ);
      stage2B.addPart(this.geos.unitBox, warmGlowColor, 0.68, 0.62, 0.12, dx, dmY - 0.02, dmZ + 0.68);
    }

    return roofH + 1.2;
  }

  /**
   * Returns the nearest building id to `pos`, optionally filtering to intact or demolishable buildings.
   */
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

  /**
   * Triggers immediate Stage 3 collapse for `buildingId` (bypassing speed/cooldown).
   * Useful for deterministic QA verification and scripted destruction moments.
   */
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

    // Derive local horizontal push vector away from hitNormal for physical shudder & tilt
    this._invBaseQuat.copy(rec.baseVisualQuat).invert();
    this._localVec.copy(hitNormal).negate().applyQuaternion(this._invBaseQuat);
    this._localVec.y = 0;
    if (this._localVec.lengthSq() < 1e-4) {
      this._localVec.set(0, 0, -1);
    } else {
      this._localVec.normalize();
    }

    // Cross((0,1,0), pushDir) = (pushDir.z, 0, -pushDir.x) tips +Y toward pushDir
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
      // Stage 3 dramatic collapse + rubble mound + 48+ slab eruption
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

      // Allocate pooled rubble mound slot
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
        // Erupt masonry/roof slabs across the whole building footprint & height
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
        // Fast punchy start so mid-collapse hits read immediately, smooth settle at ground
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

  private ultraPbrMaps: Partial<Record<BuildingStyle, FacadePbrMaps | null>> | null = null;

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
