import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  BIOME_PALETTES,
  CHUNK_LENGTH,
  GUARDRAIL_OFFSET_X,
  ROAD_HALF_WIDTH,
  SHOULDER_WIDTH,
  generateChunkFeatures,
  roadToWorld,
  sampleRoad,
  type ChunkFeatureSet,
  type PropRootName,
} from './HighwaySpline';
import { getWeaponDef } from '../meta';

const CHUNKS_AHEAD = 6;
const CHUNKS_BEHIND = 1;
const ROAD_SEGMENTS_PER_CHUNK = 16;
const TERRAIN_HALF_WIDTH = 68;

interface PropMeshTemplate {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  localMatrix: THREE.Matrix4;
  maxInstances: number;
  mesh: THREE.InstancedMesh;
  count: number;
}

interface RoadChunkMesh {
  chunkIndex: number;
  features: ChunkFeatureSet;
  roadMesh: THREE.Mesh;
  terrainMesh: THREE.Mesh;
  guardrailMesh: THREE.Mesh;
  oilDecals: THREE.Mesh[];
}

interface PickupVisual {
  id: string;
  weaponId: string;
  s: number;
  lateralX: number;
  group: THREE.Group;
  ring: THREE.Mesh;
}

const PROP_MAX_INSTANCES: Record<PropRootName, number> = {
  Prop_GuardrailPost: 480,
  Prop_HighwaySignGantry: 16,
  Prop_MileMarker: 16,
  Prop_StuntRamp: 24,
  Prop_RoadBarrier: 24,
  Prop_DouglasFir: 180,
  Prop_RedRockMesa: 80,
  Prop_HighwayLamp: 96,
  Prop_OilSlickBarrel: 24,
  Prop_SpeedBoostArch: 24,
};

function createAsphaltTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Weathered Pacific Northwest dark slate tarmac
  ctx.fillStyle = '#2d333d';
  ctx.fillRect(0, 0, w, h);

  // Fine asphalt aggregate grain (crisp 1px speckles, zero polka dots)
  for (let i = 0; i < 14000; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const v = 34 + Math.floor(Math.random() * 28);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(x, y, 1, 2);
  }
  // Longitudinal worn wheel-rut bands
  const trackXs = [0.16, 0.34, 0.66, 0.84];
  for (const tx of trackXs) {
    const gx = tx * w;
    const grad = ctx.createLinearGradient(gx - 30, 0, gx + 30, 0);
    grad.addColorStop(0, 'rgba(12,14,18,0)');
    grad.addColorStop(0.5, 'rgba(12,14,18,0.28)');
    grad.addColorStop(1, 'rgba(12,14,18,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(gx - 30, 0, 60, h);
  }

  // Grounded gravel/tarmac shoulders (replaces racing red/white curbs)
  ctx.fillStyle = '#26292e';
  ctx.fillRect(0, 0, 26, h);
  ctx.fillRect(w - 26, 0, 26, h);
  for (let i = 0; i < 900; i++) {
    const sx = Math.random() < 0.5 ? Math.random() * 26 : w - 26 + Math.random() * 26;
    const sy = Math.random() * h;
    const sv = 52 + Math.floor(Math.random() * 34);
    ctx.fillStyle = `rgb(${sv},${sv - 2},${sv - 5})`;
    ctx.fillRect(sx, sy, 2, 2);
  }

  // Weathered fog edge lines
  ctx.fillStyle = 'rgba(210, 214, 220, 0.82)';
  ctx.fillRect(28, 0, 8, h);
  ctx.fillRect(w - 36, 0, 8, h);

  // Double-yellow center divider (natural highway amber, non-neon)
  ctx.fillStyle = '#d9a426';
  ctx.fillRect(w / 2 - 10, 0, 6, h);
  ctx.fillRect(w / 2 + 4, 0, 6, h);

  // Dashed lane separators (oncoming left + forward right)
  ctx.fillStyle = 'rgba(214, 218, 224, 0.72)';
  for (let y = 0; y < h; y += 128) {
    ctx.fillRect(w * 0.27 - 3, y, 5, 58);
    ctx.fillRect(w * 0.73 - 3, y, 5, 58);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function buildRoadChunkGeometry(): THREE.BufferGeometry {
  const segs = ROAD_SEGMENTS_PER_CHUNK;
  const cols = 5; // left shoulder, left edge, center, right edge, right shoulder
  const verts = (segs + 1) * cols;
  const pos = new Float32Array(verts * 3);
  const uv = new Float32Array(verts * 2);
  const idx: number[] = [];

  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geom.setIndex(idx);
  return geom;
}

function buildTerrainChunkGeometry(): THREE.BufferGeometry {
  const segs = ROAD_SEGMENTS_PER_CHUNK;
  const cols = 6; // far-L, mid-L, near-L, near-R, mid-R, far-R (split seamlessly under road)
  const verts = (segs + 1) * cols;
  const pos = new Float32Array(verts * 3);
  const col = new Float32Array(verts * 3);
  const idx: number[] = [];

  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < cols - 1; j++) {
      if (j === 2) continue; // skip middle strip directly under the paved road deck
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geom.setIndex(idx);
  return geom;
}

function buildContinuousGuardrailGeometry(startS: number): THREE.BufferGeometry {
  // Builds continuous left & right steel W-beam ribbons welded exactly along the highway spline
  const segs = ROAD_SEGMENTS_PER_CHUNK;
  const pos: number[] = [];
  const idx: number[] = [];
  const sides = [-1, 1];
  const prof = [
    { latIn: 0.0, y: 0.50 },
    { latIn: 0.08, y: 0.62 },
    { latIn: 0.0, y: 0.74 },
    { latIn: 0.08, y: 0.84 },
    { latIn: -0.08, y: 0.84 },
    { latIn: -0.08, y: 0.50 },
  ];
  const pLen = prof.length;

  for (const sgn of sides) {
    const baseVert = pos.length / 3;
    for (let i = 0; i <= segs; i++) {
      const s = startS + (i / segs) * CHUNK_LENGTH;
      for (let j = 0; j < pLen; j++) {
        const lat = sgn * (GUARDRAIL_OFFSET_X - prof[j].latIn);
        const wp = roadToWorld(s, lat, prof[j].y);
        pos.push(wp.x, wp.y, wp.z);
      }
    }
    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < pLen - 1; j++) {
        const a = baseVert + i * pLen + j;
        const b = a + 1;
        const c = a + pLen;
        const d = c + 1;
        if (sgn < 0) {
          idx.push(a, c, b, b, c, d);
        } else {
          idx.push(a, b, c, b, d, c);
        }
      }
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setIndex(idx);
  geom.computeVertexNormals();
  return geom;
}

export class HighwayWorldView {
  public readonly group = new THREE.Group();
  private readonly roadMat: THREE.MeshStandardMaterial;
  private readonly terrainMat: THREE.MeshStandardMaterial;
  private readonly guardrailMat: THREE.MeshStandardMaterial;
  private readonly postMat: THREE.MeshStandardMaterial;
  private readonly postGeom: THREE.BoxGeometry;
  private readonly postInstanced: THREE.InstancedMesh;
  private readonly oilMat: THREE.MeshStandardMaterial;
  private readonly roadTex: THREE.CanvasTexture;
  private readonly chunks = new Map<number, RoadChunkMesh>();
  private readonly propTemplates = new Map<PropRootName, PropMeshTemplate[]>();
  private readonly weaponsGltf: GLTF;
  private readonly pickupVisuals = new Map<string, PickupVisual>();
  private readonly pickupRingGeom: THREE.RingGeometry;
  private readonly pickupGroup = new THREE.Group();
  private readonly oilGeom: THREE.PlaneGeometry;
  private readonly dummy = new THREE.Object3D();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly roadQuat = new THREE.Quaternion();
  private readonly yawQuat = new THREE.Quaternion();
  private readonly yAxis = new THREE.Vector3(0, 1, 0);
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpColorA = new THREE.Color();
  private readonly tmpColorB = new THREE.Color();
  private lastCenterChunk = -999;

  constructor(highwayPropsGltf: GLTF, weaponsGltf: GLTF) {
    this.weaponsGltf = weaponsGltf;
    this.roadTex = createAsphaltTexture();
    this.roadMat = new THREE.MeshStandardMaterial({
      map: this.roadTex,
      roughness: 0.88,
      metalness: 0.02,
    });
    this.terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    this.guardrailMat = new THREE.MeshStandardMaterial({
      color: 0x8b96a5,
      roughness: 0.48,
      metalness: 0.65,
      side: THREE.DoubleSide,
    });
    this.postMat = new THREE.MeshStandardMaterial({
      color: 0x262c34,
      roughness: 0.85,
      metalness: 0.35,
    });
    this.postGeom = new THREE.BoxGeometry(0.14, 0.96, 0.16);
    this.postInstanced = new THREE.InstancedMesh(this.postGeom, this.postMat, 512);
    this.postInstanced.count = 0;
    this.postInstanced.frustumCulled = false;
    this.postInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.postInstanced);
    this.oilMat = new THREE.MeshStandardMaterial({
      color: 0x05070b,
      roughness: 0.08,
      metalness: 0.78,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this.oilGeom = new THREE.PlaneGeometry(2.8, 5.6);
    this.oilGeom.rotateX(-Math.PI / 2);

    this.pickupRingGeom = new THREE.RingGeometry(0.75, 1.08, 20);
    this.pickupRingGeom.rotateX(-Math.PI / 2);
    this.group.add(this.pickupGroup);

    this.extractPropTemplates(highwayPropsGltf);
  }

  private extractPropTemplates(gltf: GLTF): void {
    const names = Object.keys(PROP_MAX_INSTANCES) as PropRootName[];
    gltf.scene.updateMatrixWorld(true);
    for (const rootName of names) {
      // Guardrail beams and posts use dedicated welded ribbon + postInstanced pool
      if (rootName === 'Prop_GuardrailPost') continue;
      const rootNode = gltf.scene.getObjectByName(rootName);
      if (!rootNode) continue;
      const rootInv = rootNode.matrixWorld.clone().invert();
      const templates: PropMeshTemplate[] = [];
      rootNode.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        const maxInstances = PROP_MAX_INSTANCES[rootName];
        const imesh = new THREE.InstancedMesh(child.geometry, child.material, maxInstances);
        imesh.castShadow = rootName === 'Prop_StuntRamp' || rootName === 'Prop_RoadBarrier' || rootName === 'Prop_HighwayLamp' || rootName === 'Prop_SpeedBoostArch' || rootName === 'Prop_HighwaySignGantry';
        imesh.receiveShadow = rootName === 'Prop_StuntRamp' || rootName === 'Prop_RoadBarrier';
        imesh.count = 0;
        imesh.frustumCulled = false;
        imesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.group.add(imesh);
        const localMatrix = rootInv.clone().multiply(child.matrixWorld);
        templates.push({
          geometry: child.geometry,
          material: child.material as THREE.Material,
          localMatrix,
          maxInstances,
          mesh: imesh,
          count: 0,
        });
      });
      if (templates.length > 0) {
        this.propTemplates.set(rootName, templates);
      }
    }
  }

  private createChunk(chunkIndex: number): RoadChunkMesh {
    const features = generateChunkFeatures(chunkIndex);
    const roadGeom = buildRoadChunkGeometry();
    const terrainGeom = buildTerrainChunkGeometry();
    const rPos = roadGeom.getAttribute('position') as THREE.BufferAttribute;
    const rUv = roadGeom.getAttribute('uv') as THREE.BufferAttribute;
    const tPos = terrainGeom.getAttribute('position') as THREE.BufferAttribute;
    const tCol = terrainGeom.getAttribute('color') as THREE.BufferAttribute;

    const totalRoadLat = ROAD_HALF_WIDTH + SHOULDER_WIDTH;
    const roadLats = [-totalRoadLat, -ROAD_HALF_WIDTH, 0, ROAD_HALF_WIDTH, totalRoadLat];
    const roadUs = [0, 0.08, 0.5, 0.92, 1];
    const terrainLats = [
      -TERRAIN_HALF_WIDTH,
      -26,
      -(ROAD_HALF_WIDTH - 0.15),
      ROAD_HALF_WIDTH - 0.15,
      26,
      TERRAIN_HALF_WIDTH,
    ];

    for (let i = 0; i <= ROAD_SEGMENTS_PER_CHUNK; i++) {
      const frac = i / ROAD_SEGMENTS_PER_CHUNK;
      const s = features.startS + frac * CHUNK_LENGTH;
      const sample = sampleRoad(s);
      const palA = BIOME_PALETTES[sample.biome];
      const palB = BIOME_PALETTES[sample.nextBiome];
      const nearHex = this.tmpColorA.set(palA.groundNear).lerp(this.tmpColorB.set(palB.groundNear), sample.biomeBlend);
      const nr = nearHex.r;
      const ng = nearHex.g;
      const nb = nearHex.b;
      const farHex = this.tmpColorA.set(palA.groundFar).lerp(this.tmpColorB.set(palB.groundFar), sample.biomeBlend);
      const fr = farHex.r;
      const fg = farHex.g;
      const fb = farHex.b;

      for (let j = 0; j < 5; j++) {
        const idx = i * 5 + j;
        const p = roadToWorld(s, roadLats[j], 0);
        rPos.setXYZ(idx, p.x, p.y, p.z);
        rUv.setXY(idx, roadUs[j], frac * 6.0);
      }

      for (let j = 0; j < 6; j++) {
        const idx = i * 6 + j;
        const lat = terrainLats[j];
        const isFar = j === 0 || j === 5;
        const isMid = j === 1 || j === 4;
        const ridge =
          !isFar && !isMid
            ? -0.02
            : sample.biome === 'desert'
              ? (isFar ? 9.5 : 1.9) + Math.sin(s * 0.04 + j * 1.9) * (isFar ? 3.5 : 0.35)
              : (isFar ? 15.0 : 3.6) + Math.sin(s * 0.03 + j * 1.3) * (isFar ? 4.8 : 0.55);
        const p = roadToWorld(s, lat, ridge);
        tPos.setXYZ(idx, p.x, p.y, p.z);
        if (isFar) {
          tCol.setXYZ(idx, fr, fg, fb);
        } else {
          tCol.setXYZ(idx, nr, ng, nb);
        }
      }
    }
    roadGeom.computeVertexNormals();
    terrainGeom.computeVertexNormals();

    const roadMesh = new THREE.Mesh(roadGeom, this.roadMat);
    roadMesh.receiveShadow = true;
    const terrainMesh = new THREE.Mesh(terrainGeom, this.terrainMat);
    terrainMesh.receiveShadow = true;
    const guardrailGeom = buildContinuousGuardrailGeometry(features.startS);
    const guardrailMesh = new THREE.Mesh(guardrailGeom, this.guardrailMat);
    guardrailMesh.receiveShadow = true;
    this.group.add(roadMesh, terrainMesh, guardrailMesh);

    // Glossy oil-slick decals paired with oil hazards
    const oilDecals: THREE.Mesh[] = [];
    for (const h of features.hazards) {
      if (h.kind !== 'oil_slick') continue;
      const decal = new THREE.Mesh(this.oilGeom, this.oilMat);
      const p = roadToWorld(h.s, h.lateralX, 0.03);
      decal.position.set(p.x, p.y, p.z);
      decal.rotation.set(p.slopeRad, p.headingRad, p.bankRad, 'YXZ');
      this.group.add(decal);
      oilDecals.push(decal);
    }

    return { chunkIndex, features, roadMesh, terrainMesh, guardrailMesh, oilDecals };
  }

  private disposeChunk(chunk: RoadChunkMesh): void {
    this.group.remove(chunk.roadMesh, chunk.terrainMesh, chunk.guardrailMesh);
    chunk.roadMesh.geometry.dispose();
    chunk.terrainMesh.geometry.dispose();
    chunk.guardrailMesh.geometry.dispose();
    for (const d of chunk.oilDecals) this.group.remove(d);
  }

  private rebuildInstances(): void {
    for (const list of this.propTemplates.values()) {
      for (const tpl of list) tpl.count = 0;
    }

    const activeIds = new Set<string>();
    let postCount = 0;
    for (const chunk of this.chunks.values()) {
      for (const prop of chunk.features.props) {
        if (prop.root === 'Prop_GuardrailPost') {
          if (postCount < 512) {
            const pp = roadToWorld(prop.s, prop.lateralX, 0.36);
            this.dummy.position.set(pp.x, pp.y, pp.z);
            this.euler.set(pp.slopeRad, pp.headingRad, pp.bankRad);
            this.dummy.quaternion.setFromEuler(this.euler);
            this.dummy.scale.set(1, 1, 1);
            this.dummy.updateMatrix();
            this.postInstanced.setMatrixAt(postCount++, this.dummy.matrix);
          }
          continue;
        }
        const templates = this.propTemplates.get(prop.root);
        if (!templates) continue;
        const pose = roadToWorld(prop.s, prop.lateralX, prop.yOffset);
        this.dummy.position.set(pose.x, pose.y, pose.z);
        this.euler.set(
          prop.followBank ? pose.slopeRad : 0,
          pose.headingRad,
          prop.followBank ? pose.bankRad : 0,
        );
        this.roadQuat.setFromEuler(this.euler);
        this.yawQuat.setFromAxisAngle(this.yAxis, prop.yawOffset);
        this.dummy.quaternion.copy(this.roadQuat).multiply(this.yawQuat);
        this.dummy.scale.setScalar(prop.scale);
        this.dummy.updateMatrix();
        for (const tpl of templates) {
          if (tpl.count >= tpl.maxInstances) continue;
          this.tmpMatrix.copy(this.dummy.matrix).multiply(tpl.localMatrix);
          tpl.mesh.setMatrixAt(tpl.count, this.tmpMatrix);
          tpl.count += 1;
        }
      }

      for (const pu of chunk.features.pickups) {
        activeIds.add(pu.id);
        if (!this.pickupVisuals.has(pu.id)) {
          const def = getWeaponDef(pu.weaponId);
          const group = new THREE.Group();
          const p = roadToWorld(pu.s, pu.lateralX, 0.05);
          group.position.set(p.x, p.y, p.z);
          const ringMat = new THREE.MeshBasicMaterial({
            color: def.accent,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.85,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          });
          const ring = new THREE.Mesh(this.pickupRingGeom, ringMat);
          ring.position.y = 0.06;
          group.add(ring);
          const srcWpn = this.weaponsGltf.scene.getObjectByName(def.nodeName);
          if (srcWpn) {
            const wc = srcWpn.clone(true);
            wc.position.set(0, 1.15, 0);
            wc.scale.setScalar(1.35);
            wc.rotation.set(0.35, 0, Math.PI * 0.25);
            group.add(wc);
          }
          this.pickupGroup.add(group);
          this.pickupVisuals.set(pu.id, {
            id: pu.id,
            weaponId: pu.weaponId,
            s: pu.s,
            lateralX: pu.lateralX,
            group,
            ring,
          });
        }
      }
    }

    for (const [id, vis] of this.pickupVisuals.entries()) {
      if (!activeIds.has(id)) {
        this.pickupGroup.remove(vis.group);
        (vis.ring.material as THREE.Material).dispose();
        this.pickupVisuals.delete(id);
      }
    }

    this.postInstanced.count = postCount;
    this.postInstanced.instanceMatrix.needsUpdate = true;
    for (const list of this.propTemplates.values()) {
      for (const tpl of list) {
        tpl.mesh.count = tpl.count;
        tpl.mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  update(playerS: number, timeSec: number, consumedPickups: ReadonlySet<string>): {
    hazards: ChunkFeatureSet['hazards'];
    pickups: ChunkFeatureSet['pickups'];
  } {
    const centerChunk = Math.floor(Math.max(0, playerS) / CHUNK_LENGTH);
    if (centerChunk !== this.lastCenterChunk) {
      const minChunk = Math.max(0, centerChunk - CHUNKS_BEHIND);
      const maxChunk = centerChunk + CHUNKS_AHEAD;
      for (const [idx, chunk] of this.chunks.entries()) {
        if (idx < minChunk || idx > maxChunk) {
          this.disposeChunk(chunk);
          this.chunks.delete(idx);
        }
      }
      for (let i = minChunk; i <= maxChunk; i++) {
        if (!this.chunks.has(i)) {
          this.chunks.set(i, this.createChunk(i));
        }
      }
      this.rebuildInstances();
      this.lastCenterChunk = centerChunk;
    }

    // Bob and spin visible roadside weapon pickups
    for (const vis of this.pickupVisuals.values()) {
      const collected = consumedPickups.has(vis.id);
      vis.group.visible = !collected;
      if (!collected && vis.group.children.length > 1) {
        const wMesh = vis.group.children[1];
        wMesh.position.y = 1.1 + Math.sin(timeSec * 3.8 + vis.s) * 0.18;
        wMesh.rotation.y = timeSec * 2.4;
      }
    }

    // Gather nearby chunk hazards (2 chunks ahead so NPC cars/rivals see upcoming ramps & barriers)
    const hazards: ChunkFeatureSet['hazards'] = [];
    const pickups: ChunkFeatureSet['pickups'] = [];
    for (let idx = Math.max(0, centerChunk - 1); idx <= centerChunk + 2; idx++) {
      const c = this.chunks.get(idx);
      if (!c) continue;
      for (const h of c.features.hazards) hazards.push(h);
      if (idx <= centerChunk + 1) {
        for (const pu of c.features.pickups) pickups.push(pu);
      }
    }
    return { hazards, pickups };
  }

  reset(playerS = 12): void {
    this.lastCenterChunk = -999;
    for (const c of this.chunks.values()) this.disposeChunk(c);
    this.chunks.clear();
    for (const vis of this.pickupVisuals.values()) {
      this.pickupGroup.remove(vis.group);
      (vis.ring.material as THREE.Material).dispose();
    }
    this.pickupVisuals.clear();
    this.update(playerS, 0, new Set());
  }

  dispose(): void {
    for (const c of this.chunks.values()) this.disposeChunk(c);
    this.chunks.clear();
    this.roadTex.dispose();
    this.roadMat.dispose();
    this.terrainMat.dispose();
    this.guardrailMat.dispose();
    this.postMat.dispose();
    this.postGeom.dispose();
    this.postInstanced.dispose();
    this.oilMat.dispose();
    this.oilGeom.dispose();
    this.pickupRingGeom.dispose();
    for (const vis of this.pickupVisuals.values()) {
      (vis.ring.material as THREE.Material).dispose();
    }
    this.pickupVisuals.clear();
    for (const list of this.propTemplates.values()) {
      for (const tpl of list) tpl.mesh.dispose();
    }
    this.propTemplates.clear();
  }
}
