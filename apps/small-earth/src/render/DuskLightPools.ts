import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { GraphicsQuality } from '@sorry-truck/shared/core/GraphicsQuality';
import { PLANET_RADIUS, surfaceBasis } from '../world/PlanetMath';

const MAX_POLICE_POOLS = 12;
const INITIAL_STREETLAMP_CAPACITY = 64;
const DRAW_CALL_COUNT = 4;

const POOL_ALT_HEADLIGHT = 0.09;
const POOL_ALT_POLICE = 0.11;
const POOL_ALT_STREETLAMP = 0.08;
const POOL_ALT_POWERUP = 0.13;

const COLOR_CHERRY_RED = new THREE.Color('#ff2436');
const COLOR_COBALT_BLUE = new THREE.Color('#2c7bff');
const COLOR_HEADLIGHT = new THREE.Color('#ffe6b0');
const COLOR_HEADLIGHT_ULTRA = new THREE.Color('#ffebc2');
const COLOR_SODIUM_AMBER = new THREE.Color('#ff9d3b');
const COLOR_SODIUM_AMBER_ULTRA = new THREE.Color('#ffaa48');
const COLOR_SODIUM_DIM = new THREE.Color('#5c3412');
const COLOR_ARC_BLUE = new THREE.Color('#60d5ff');
const COLOR_OFF = new THREE.Color(0x000000);

function createRadialGlowTexture(size = 128, ringBoost = 0): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r = Math.hypot(dx, dy);
      let a = 0;
      if (r < 1) {
        const t = 1 - r;
        const core = t * t * (0.45 + 0.55 * t);
        const ring = ringBoost > 0 ? Math.exp(-Math.pow((r - 0.66) / 0.14, 2)) * ringBoost : 0;
        a = Math.min(1, core + ring);
      }
      const idx = (y * size + x) * 4;
      const shade = Math.round(215 + 40 * Math.max(0, 1 - r));
      data[idx] = shade;
      data[idx + 1] = shade;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function createHeadlightConeTexture(width = 64, height = 128): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    // v = 0 sits near bumper, v = 1 fades out at far tip ahead along -Z
    const v = y / (height - 1);
    const beamHalfWidth = 0.58 + v * 0.38;
    const lenFade = Math.pow(1 - v, 1.15) * (0.68 + 0.32 * Math.min(1, v * 8));
    for (let x = 0; x < width; x++) {
      const u = (x / (width - 1)) * 2 - 1;
      const lateral = Math.abs(u) / beamHalfWidth;
      let a = 0;
      if (lateral < 1) {
        const edge = 1 - lateral * lateral;
        a = Math.min(1, edge * edge * lenFade);
      }
      const idx = (y * width + x) * 4;
      data[idx] = 255;
      data[idx + 1] = Math.round(240 - v * 28);
      data[idx + 2] = Math.round(200 - v * 45);
      data[idx + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Curves a horizontal local XZ plane patch onto the Small Earth sphere (center at (0, -PLANET_RADIUS, 0))
 * so wide ground glow cones and discs follow road curvature without clipping or floating.
 */
function curveGeometryToPlanet(geo: THREE.BufferGeometry, altitude: number): void {
  const pos = geo.getAttribute('position');
  const rSurf = PLANET_RADIUS + altitude;
  const rSq = rSurf * rSurf;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = Math.sqrt(Math.max(1e-4, rSq - x * x - z * z)) - PLANET_RADIUS;
    pos.setY(i, h);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
}

function createCurvedDiscGeometry(radius: number, altitude: number, segments = 4): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(radius * 2, radius * 2, segments, segments);
  geo.rotateX(-Math.PI / 2);
  curveGeometryToPlanet(geo, altitude);
  return geo;
}

function createMergedTwinHeadlightGeometry(): THREE.BufferGeometry {
  const length = 24.0;
  const nearZ = -2.2;
  const parts: THREE.BufferGeometry[] = [];
  for (const xOffset of [-1.18, 1.18]) {
    const g = new THREE.PlaneGeometry(6.8, length, 2, 8);
    // After rotateX(-PI/2): original y=-L/2 (v=0) is at z=+L/2 (near bumper),
    // original y=+L/2 (v=1) is at z=-L/2 (far tip ahead along -Z).
    g.rotateX(-Math.PI / 2);

    // Fan beam width smoothly outward along -Z
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const origX = pos.getX(i);
      const origZ = pos.getZ(i);
      const t = (length * 0.5 - origZ) / length; // 0 near, 1 far
      const widthScale = 0.44 + t * 0.96;
      pos.setX(i, origX * widthScale + xOffset * (1 + t * 0.55));
      pos.setZ(i, origZ - length * 0.5 + nearZ);
    }
    pos.needsUpdate = true;
    parts.push(g.index ? g.toNonIndexed() : g);
    if (g.index) g.dispose();
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('DuskLightPools: failed to merge twin headlight cone geometries');
  }
  curveGeometryToPlanet(merged, POOL_ALT_HEADLIGHT);
  return merged;
}

function makeAdditiveMaterial(
  map: THREE.Texture,
  color: THREE.Color | number,
  opacity: number,
): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    map,
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.FrontSide,
    toneMapped: false,
  });
}

/**
 * Zero-point-light PNW twilight atmosphere layer rendered in strictly 4 shadowless additive draw calls:
 * 1. Truck twin headlight ground cones (dims & flickers when headlightsIntact === false)
 * 2. Police red/blue strobe ground pools (InstancedMesh up to 12 units)
 * 3. Streetlamp warm sodium-amber ground glow pools (InstancedMesh)
 * 4. Truck powerup underglow disc (hidden when no timed powerup is active)
 */
export class DuskLightPools {
  readonly group = new THREE.Group();

  private readonly scene: THREE.Scene | null;
  private readonly coneTex: THREE.DataTexture;
  private readonly radialTex: THREE.DataTexture;
  private readonly powerupTex: THREE.DataTexture;

  private readonly headlightGeo: THREE.BufferGeometry;
  private readonly headlightMat: THREE.MeshBasicMaterial;
  private readonly headlightMesh: THREE.Mesh;

  private readonly policeGeo: THREE.BufferGeometry;
  private readonly policeMat: THREE.MeshBasicMaterial;
  private readonly policeMesh: THREE.InstancedMesh;

  private readonly lampGeo: THREE.BufferGeometry;
  private readonly lampMat: THREE.MeshBasicMaterial;
  private lampMesh: THREE.InstancedMesh;
  private lampCapacity = INITIAL_STREETLAMP_CAPACITY;
  private lampCount = 0;
  private lampPositions: THREE.Vector3[] = [];
  private lampBlackoutTimers = new Float32Array(INITIAL_STREETLAMP_CAPACITY);
  private lampBlackoutDurations = new Float32Array(INITIAL_STREETLAMP_CAPACITY);
  private lampBlackoutActiveCount = 0;

  private readonly powerupGeo: THREE.BufferGeometry;
  private readonly powerupMat: THREE.MeshBasicMaterial;
  private readonly powerupMesh: THREE.Mesh;

  private elapsed = 0;
  private isUltra = false;
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3(0, 0, -1);
  private readonly tmpScale = new THREE.Vector3(1, 1, 1);
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpColor = new THREE.Color();
  private readonly defaultFwdHint = new THREE.Vector3(0, 1, 0);

  constructor(scene?: THREE.Scene) {
    this.scene = scene ?? null;
    this.group.name = 'DuskLightPools';

    this.coneTex = createHeadlightConeTexture(64, 128);
    this.radialTex = createRadialGlowTexture(128, 0);
    this.powerupTex = createRadialGlowTexture(128, 0.42);

    // 1. Truck twin headlight ground cones (1 merged mesh)
    this.headlightGeo = createMergedTwinHeadlightGeometry();
    this.headlightMat = makeAdditiveMaterial(this.coneTex, COLOR_HEADLIGHT, 0.46);
    this.headlightMesh = new THREE.Mesh(this.headlightGeo, this.headlightMat);
    this.headlightMesh.name = 'Dusk_HeadlightCones';
    this.configureMesh(this.headlightMesh, 2);

    // 2. Police red/blue strobe ground pools (1 InstancedMesh, max 12)
    this.policeGeo = createCurvedDiscGeometry(5.2, POOL_ALT_POLICE, 4);
    this.policeMat = makeAdditiveMaterial(this.radialTex, 0xffffff, 0.62);
    this.policeMesh = new THREE.InstancedMesh(this.policeGeo, this.policeMat, MAX_POLICE_POOLS);
    this.policeMesh.name = 'Dusk_PoliceStrobePools';
    this.policeMesh.count = 0;
    this.policeMesh.visible = false;
    this.configureMesh(this.policeMesh, 3);
    for (let i = 0; i < MAX_POLICE_POOLS; i++) {
      this.policeMesh.setMatrixAt(i, this.tmpMatrix.identity());
      this.policeMesh.setColorAt(i, i % 2 === 0 ? COLOR_CHERRY_RED : COLOR_COBALT_BLUE);
    }
    this.policeMesh.instanceMatrix.needsUpdate = true;
    if (this.policeMesh.instanceColor) this.policeMesh.instanceColor.needsUpdate = true;

    // 3. Streetlamp warm sodium-amber ground glow pools (1 InstancedMesh; white base enables per-instance blackout tinting)
    this.lampGeo = createCurvedDiscGeometry(6.8, POOL_ALT_STREETLAMP, 4);
    this.lampMat = makeAdditiveMaterial(this.radialTex, 0xffffff, 0.36);
    this.lampMesh = this.createLampMesh(this.lampCapacity);

    // 4. Truck powerup underglow disc (1 mesh, hidden unless active)
    this.powerupGeo = createCurvedDiscGeometry(4.6, POOL_ALT_POWERUP, 4);
    this.powerupMat = makeAdditiveMaterial(this.powerupTex, COLOR_OFF, 0.0);
    this.powerupMesh = new THREE.Mesh(this.powerupGeo, this.powerupMat);
    this.powerupMesh.name = 'Dusk_PowerupUnderglow';
    this.powerupMesh.visible = false;
    this.configureMesh(this.powerupMesh, 4);

    this.group.add(this.headlightMesh, this.policeMesh, this.lampMesh, this.powerupMesh);
    if (this.scene) {
      this.scene.add(this.group);
    }
  }

  private configureMesh(mesh: THREE.Mesh | THREE.InstancedMesh, renderOrder: number): void {
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
  }

  private createLampMesh(capacity: number): THREE.InstancedMesh {
    const im = new THREE.InstancedMesh(this.lampGeo, this.lampMat, capacity);
    im.name = 'Dusk_StreetlampPools';
    im.count = 0;
    im.visible = false;
    this.configureMesh(im, 1);
    return im;
  }

  setStreetlampPositions(positions: THREE.Vector3[]): void {
    if (positions.length > this.lampCapacity) {
      this.group.remove(this.lampMesh);
      this.lampMesh.dispose();
      this.lampCapacity = positions.length;
      this.lampMesh = this.createLampMesh(this.lampCapacity);
      this.lampBlackoutTimers = new Float32Array(this.lampCapacity);
      this.lampBlackoutDurations = new Float32Array(this.lampCapacity);
      this.group.add(this.lampMesh);
    }

    this.lampCount = positions.length;
    this.lampMesh.count = this.lampCount;
    this.lampMesh.visible = this.lampCount > 0;
    this.lampPositions = new Array<THREE.Vector3>(this.lampCount);
    this.lampBlackoutTimers.fill(0);
    this.lampBlackoutDurations.fill(0);
    this.lampBlackoutActiveCount = 0;
    this.tmpScale.set(1, 1, 1);

    const baseAmber = this.isUltra ? COLOR_SODIUM_AMBER_ULTRA : COLOR_SODIUM_AMBER;
    for (let i = 0; i < this.lampCount; i++) {
      const p = positions[i];
      if (p.lengthSq() < 1e-6) {
        this.lampPositions[i] = new THREE.Vector3(0, 0, 0);
        this.tmpMatrix.makeScale(0, 0, 0);
        this.lampMesh.setMatrixAt(i, this.tmpMatrix);
        this.lampMesh.setColorAt(i, baseAmber);
        continue;
      }
      this.tmpPos.copy(p).normalize().multiplyScalar(PLANET_RADIUS);
      this.lampPositions[i] = this.tmpPos.clone();
      const basis = surfaceBasis(this.tmpPos, this.defaultFwdHint);
      this.tmpMatrix.compose(this.tmpPos, basis.quaternion, this.tmpScale);
      this.lampMesh.setMatrixAt(i, this.tmpMatrix);
      this.lampMesh.setColorAt(i, baseAmber);
    }
    this.lampMesh.instanceMatrix.needsUpdate = true;
    if (this.lampMesh.instanceColor) this.lampMesh.instanceColor.needsUpdate = true;
  }

  /**
   * Flicker streetlamps within radiusM of origin between arc-blue, off, and dimmed amber
   * before recovering to sodium amber (0 extra draw calls via per-instance colors).
   */
  triggerLocalBlackout(origin: THREE.Vector3, radiusM = 34, durationSec = 3.8): number {
    if (
      this.lampCount === 0 ||
      !Number.isFinite(radiusM) ||
      radiusM <= 0 ||
      !Number.isFinite(durationSec) ||
      durationSec <= 0 ||
      origin.lengthSq() < 1e-6
    ) {
      return 0;
    }

    this.tmpOrigin.copy(origin).normalize().multiplyScalar(PLANET_RADIUS);
    const radiusSq = radiusM * radiusM;
    let affected = 0;

    for (let i = 0; i < this.lampCount; i++) {
      const lp = this.lampPositions[i];
      if (!lp || lp.lengthSq() < 1e-6) continue;
      const distSq = lp.distanceToSquared(this.tmpOrigin);
      if (distSq <= radiusSq) {
        const dist01 = Math.sqrt(distSq) / radiusM;
        const lampDur = Math.max(0.4, durationSec * (1.0 - 0.18 * dist01));
        this.lampBlackoutTimers[i] = Math.max(this.lampBlackoutTimers[i], lampDur);
        this.lampBlackoutDurations[i] = Math.max(this.lampBlackoutDurations[i], lampDur);
        this.lampMesh.setColorAt(i, COLOR_ARC_BLUE);
        affected++;
      }
    }

    if (affected > 0) {
      let activeTotal = 0;
      for (let i = 0; i < this.lampCount; i++) {
        if (this.lampBlackoutTimers[i] > 0) activeTotal++;
      }
      this.lampBlackoutActiveCount = activeTotal;
      if (this.lampMesh.instanceColor) this.lampMesh.instanceColor.needsUpdate = true;
    }

    return affected;
  }

  update(
    dt: number,
    truckPos: THREE.Vector3,
    truckForward: THREE.Vector3,
    headlightsIntact: boolean,
    activePowerupColorHex: string | null,
    policePositions: THREE.Vector3[],
  ): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    this.elapsed += safeDt;

    if (truckPos.lengthSq() > 1e-6) {
      this.tmpPos.copy(truckPos).normalize().multiplyScalar(PLANET_RADIUS);
      this.tmpFwd.copy(truckForward.lengthSq() > 1e-6 ? truckForward : this.defaultFwdHint);
      const truckBasis = surfaceBasis(this.tmpPos, this.tmpFwd);

      // 1. Truck twin headlight ground cones
      this.headlightMesh.position.copy(this.tmpPos);
      this.headlightMesh.quaternion.copy(truckBasis.quaternion);
      if (headlightsIntact) {
        this.headlightMat.opacity = this.isUltra ? 0.68 : 0.46;
      } else {
        // Damaged headlights dim sharply and sputter/flicker erratically
        const wave = Math.sin(this.elapsed * 29.0) * Math.sin(this.elapsed * 11.3);
        const sputter = wave > 0.35 ? 0.19 : wave > -0.15 ? 0.08 : 0.025;
        this.headlightMat.opacity = sputter;
      }
      this.headlightMesh.visible = true;

      // 4. Truck powerup underglow disc
      if (activePowerupColorHex) {
        this.powerupMat.color.set(activePowerupColorHex);
        this.powerupMat.opacity = 0.42 + 0.14 * Math.sin(this.elapsed * 8.0);
        const pulse = 1.0 + 0.045 * Math.sin(this.elapsed * 6.0);
        this.powerupMesh.position.copy(this.tmpPos);
        this.powerupMesh.quaternion.copy(truckBasis.quaternion);
        this.powerupMesh.scale.set(pulse, 1, pulse);
        this.powerupMesh.visible = true;
      } else {
        this.powerupMat.opacity = 0;
        this.powerupMesh.visible = false;
      }
    } else {
      this.headlightMesh.visible = false;
      this.powerupMesh.visible = false;
    }

    // 2. Police red/blue strobe ground pools (up to 12)
    const activePolice = Math.min(policePositions.length, MAX_POLICE_POOLS);
    this.policeMesh.count = activePolice;
    this.policeMesh.visible = activePolice > 0;
    if (activePolice > 0) {
      const phaseTick = Math.floor(this.elapsed * 7.5);
      const pulse = (this.isUltra ? 1.18 : 0.8) + 0.2 * Math.sin(this.elapsed * 22.0);
      this.tmpScale.set(1, 1, 1);
      for (let i = 0; i < activePolice; i++) {
        const pp = policePositions[i];
        if (pp.lengthSq() < 1e-6) {
          this.tmpMatrix.makeScale(0, 0, 0);
          this.policeMesh.setMatrixAt(i, this.tmpMatrix);
          this.policeMesh.setColorAt(i, COLOR_OFF);
          continue;
        }
        this.tmpPos.copy(pp).normalize().multiplyScalar(PLANET_RADIUS);
        const basis = surfaceBasis(this.tmpPos, this.defaultFwdHint);
        this.tmpMatrix.compose(this.tmpPos, basis.quaternion, this.tmpScale);
        this.policeMesh.setMatrixAt(i, this.tmpMatrix);

        const isRed = (phaseTick + i) % 2 === 0;
        this.tmpColor.copy(isRed ? COLOR_CHERRY_RED : COLOR_COBALT_BLUE).multiplyScalar(pulse);
        this.policeMesh.setColorAt(i, this.tmpColor);
      }
      this.policeMesh.instanceMatrix.needsUpdate = true;
      if (this.policeMesh.instanceColor) this.policeMesh.instanceColor.needsUpdate = true;
    }

    // 3. Local streetlamp blackout flicker & ballast recovery
    if (this.lampBlackoutActiveCount > 0) {
      const baseAmber = this.isUltra ? COLOR_SODIUM_AMBER_ULTRA : COLOR_SODIUM_AMBER;
      let activeRemaining = 0;
      for (let i = 0; i < this.lampCount; i++) {
        const prevRem = this.lampBlackoutTimers[i];
        if (prevRem <= 0) continue;

        const rem = prevRem - safeDt;
        if (rem <= 0) {
          this.lampBlackoutTimers[i] = 0;
          this.lampBlackoutDurations[i] = 0;
          this.lampMesh.setColorAt(i, baseAmber);
          continue;
        }

        this.lampBlackoutTimers[i] = rem;
        activeRemaining++;

        const dur = Math.max(0.01, this.lampBlackoutDurations[i]);
        const elapsedFrac = 1 - rem / dur;
        const phase = this.elapsed * (17.0 + (i % 5) * 4.3) + i * 2.17;
        const wave = Math.sin(phase) * Math.cos(phase * 0.43 + i * 1.1);

        if (elapsedFrac < 0.22) {
          if (wave > 0.05) {
            this.tmpColor.copy(COLOR_ARC_BLUE).multiplyScalar(1.15);
          } else if (wave < -0.35) {
            this.tmpColor.copy(COLOR_SODIUM_DIM);
          } else {
            this.tmpColor.copy(COLOR_OFF);
          }
        } else if (elapsedFrac < 0.72) {
          if (wave > 0.62) {
            this.tmpColor.copy(COLOR_ARC_BLUE);
          } else if (wave > 0.25) {
            this.tmpColor.copy(COLOR_SODIUM_DIM);
          } else {
            this.tmpColor.copy(COLOR_OFF);
          }
        } else {
          const warmup = (elapsedFrac - 0.72) / 0.28;
          if (wave < -0.45 * (1 - warmup)) {
            this.tmpColor.copy(COLOR_OFF);
          } else {
            this.tmpColor.copy(COLOR_SODIUM_DIM).lerp(baseAmber, 0.25 + 0.75 * warmup);
          }
        }
        this.lampMesh.setColorAt(i, this.tmpColor);
      }

      this.lampBlackoutActiveCount = activeRemaining;
      if (this.lampMesh.instanceColor) this.lampMesh.instanceColor.needsUpdate = true;
    }
  }

  setGraphicsQuality(quality: GraphicsQuality): void {
    this.isUltra = quality === 'ultra';
    this.headlightMat.color.copy(this.isUltra ? COLOR_HEADLIGHT_ULTRA : COLOR_HEADLIGHT);
    this.headlightMat.opacity = this.isUltra ? 0.68 : 0.46;
    this.lampMat.opacity = this.isUltra ? 0.58 : 0.36;
    this.policeMat.opacity = this.isUltra ? 0.88 : 0.62;
    if (this.lampCount > 0) {
      const baseAmber = this.isUltra ? COLOR_SODIUM_AMBER_ULTRA : COLOR_SODIUM_AMBER;
      let changed = false;
      for (let i = 0; i < this.lampCount; i++) {
        if (this.lampBlackoutTimers[i] <= 0) {
          this.lampMesh.setColorAt(i, baseAmber);
          changed = true;
        }
      }
      if (changed && this.lampMesh.instanceColor) {
        this.lampMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  reset(): void {
    this.elapsed = 0;
    this.headlightMat.color.copy(this.isUltra ? COLOR_HEADLIGHT_ULTRA : COLOR_HEADLIGHT);
    this.headlightMat.opacity = this.isUltra ? 0.68 : 0.46;
    this.headlightMesh.visible = true;
    this.powerupMat.opacity = 0;
    this.powerupMesh.visible = false;
    this.powerupMesh.scale.set(1, 1, 1);
    this.policeMesh.count = 0;
    this.policeMesh.visible = false;
    this.lampBlackoutTimers.fill(0);
    this.lampBlackoutDurations.fill(0);
    this.lampBlackoutActiveCount = 0;
    if (this.lampCount > 0) {
      const baseAmber = this.isUltra ? COLOR_SODIUM_AMBER_ULTRA : COLOR_SODIUM_AMBER;
      for (let i = 0; i < this.lampCount; i++) {
        this.lampMesh.setColorAt(i, baseAmber);
      }
      if (this.lampMesh.instanceColor) this.lampMesh.instanceColor.needsUpdate = true;
    }
  }

  getDrawCallCount(): number {
    return DRAW_CALL_COUNT;
  }

  dispose(): void {
    if (this.scene) {
      this.scene.remove(this.group);
    }
    this.headlightGeo.dispose();
    this.headlightMat.dispose();
    this.policeGeo.dispose();
    this.policeMat.dispose();
    this.policeMesh.dispose();
    this.lampGeo.dispose();
    this.lampMat.dispose();
    this.lampMesh.dispose();
    this.powerupGeo.dispose();
    this.powerupMat.dispose();
    this.coneTex.dispose();
    this.radialTex.dispose();
    this.powerupTex.dispose();
  }
}
