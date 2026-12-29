import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { versionedAssetUrl } from '../core/BuildVersion';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PLANET_RADIUS, parallelTransportForward } from '../world/PlanetMath';

const SPAWN_ALT = 42.0;
const ORBIT_ALT = 24.0;
const SWOOP_ALT = 9.2;
const CHASE_ORBIT_RADIUS = 17.5;
const BUSTED_ORBIT_RADIUS = 22.0;
const CHASE_AHEAD_OFFSET = 11.5;

export interface ChopperReplayPose {
  active: boolean;
  pos: [number, number, number];
  quat: [number, number, number, number];
  swatted: boolean;
}

export interface ChopperSavedVisualPose {
  visible: boolean;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  bodyTiltRot: THREE.Euler;
  searchlightVisible: boolean;
  searchlightPulse: number;
}

/** Build a non-indexed BufferGeometry copy with uniform normal/uv attributes ready for merging. */
function normalizeForMerge(geom: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  if (!g.getAttribute('normal')) {
    g.computeVertexNormals();
  }
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  // Remove tangent or extra attributes that could mismatch across primitives
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map((p) => {
    const n = normalizeForMerge(p);
    p.dispose();
    return n;
  });
  const merged = mergeGeometries(normalized, false);
  for (const n of normalized) n.dispose();
  if (!merged) {
    throw new Error('NewsChopper: failed to merge BufferGeometries');
  }
  return merged;
}

function createDecalTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#f7f3e3';
  ctx.fillRect(0, 0, w, h);

  // Hard dark ink border
  ctx.strokeStyle = '#111317';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, w - 10, h - 10);

  // Red broadcast stripe across top
  ctx.fillStyle = '#d91e26';
  ctx.fillRect(10, 10, w - 20, 32);

  ctx.fillStyle = '#f7f3e3';
  ctx.font = 'bold 20px "Space Mono", Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('NEWS LIVE', w / 2, 27);

  ctx.fillStyle = '#111317';
  ctx.font = '900 58px "Bungee", "Arial Black", Impact, sans-serif';
  ctx.fillText('CH.04', w / 2, 82);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createSearchlightMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0xfff4cf) },
      uIntensity: { value: 0.24 },
      uPulse: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPosition.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uPulse;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        // vUv.y = 1.0 at apex (gimbal), 0.0 at ground pool
        vec3 n = length(vNormalView) > 1e-4 ? normalize(vNormalView) : vec3(0.0, 0.0, 1.0);
        vec3 v = length(vViewPos) > 1e-4 ? normalize(vViewPos) : vec3(0.0, 0.0, 1.0);
        float edgeFade = pow(max(1e-4, abs(dot(n, v))), 1.55);
        float topTight = smoothstep(0.0, 0.22, vUv.y);
        float bottomSoft = pow(max(1e-4, vUv.y), 0.72);
        float alpha = edgeFade * topTight * (0.28 + 0.72 * bottomSoft) * uIntensity * uPulse;
        gl_FragColor = vec4(uColor, clamp(alpha, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Stylized-PBR Channel 4 News Helicopter with spinning rotors, nav beacons,
 * and an additive volumetric searchlight cone locked onto the player truck.
 * Total draw calls when visible: 9 (zero castShadow overhead).
 */
export class NewsChopper {
  readonly group: THREE.Group;

  private readonly bodyTilt: THREE.Group;
  private readonly fallbackGroup: THREE.Group;
  private readonly mainRotor: THREE.Mesh;
  private readonly tailRotor: THREE.Mesh;
  private readonly navBeacon: THREE.Mesh;
  private readonly navBeaconMat: THREE.MeshBasicMaterial;
  private readonly searchlightCone: THREE.Mesh;
  private readonly searchlightMat: THREE.ShaderMaterial;
  private readonly gimbalAnchor = new THREE.Vector3(0, -0.78, -1.78);
  private gltfMainRotor: THREE.Object3D | null = null;
  private gltfTailRotor: THREE.Object3D | null = null;
  private gltfGimbalPivot: THREE.Object3D | null = null;
  private gltfBeaconMat: THREE.MeshStandardMaterial | null = null;
  private readonly _localTarget = new THREE.Vector3();
  private readonly _bodyInvQuat = new THREE.Quaternion();
  private readonly _bodyQuat = new THREE.Quaternion();

  private active = false;
  private initializedPos = false;
  private currentAlt = SPAWN_ALT;
  private orbitAngle = 0.65;
  private rotorAngle = 0;
  private bankAngle = 0;
  private pitchAngle = 0;
  private dazzleTimer = 0;
  private swattedTimer = 0;
  private swoopTimer = 0;
  private swoopCooldown = 6.0;
  private periodicSwoopTimer = 15.0;

  private readonly _pos = new THREE.Vector3();
  private readonly _vel = new THREE.Vector3();
  private readonly _prevVel = new THREE.Vector3();
  private readonly _up = new THREE.Vector3(0, 1, 0);
  private readonly _fwd = new THREE.Vector3(0, 0, -1);
  private readonly _right = new THREE.Vector3(1, 0, 0);
  private readonly _back = new THREE.Vector3(0, 0, 1);
  private readonly _targetPos = new THREE.Vector3();
  private readonly _targetDir = new THREE.Vector3();
  private readonly _truckUp = new THREE.Vector3();
  private readonly _truckFwd = new THREE.Vector3();
  private readonly _truckRight = new THREE.Vector3();
  private readonly _toTarget = new THREE.Vector3();
  private readonly _accel = new THREE.Vector3();
  private readonly _gimbalWorld = new THREE.Vector3();
  private readonly _beamDir = new THREE.Vector3();
  private readonly _beamTarget = new THREE.Vector3();
  private readonly _negY = new THREE.Vector3(0, -1, 0);
  private readonly _basisMat = new THREE.Matrix4();
  private readonly _worldQuat = new THREE.Quaternion();
  private readonly _beamQuat = new THREE.Quaternion();
  private readonly _parentInvQuat = new THREE.Quaternion();
  private readonly _redColor = new THREE.Color(0xff2a3c);
  private readonly _whiteColor = new THREE.Color(0xf8fafc);

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    this.group.name = 'CH04_NewsChopper';
    this.group.visible = false;

    this.bodyTilt = new THREE.Group();
    this.group.add(this.bodyTilt);

    this.fallbackGroup = new THREE.Group();
    this.bodyTilt.add(this.fallbackGroup);

    // 1. White hull fuselage + tail boom + cowling + fin (1 draw call)
    const hullParts: THREE.BufferGeometry[] = [];
    const mainPod = new THREE.CapsuleGeometry(1.08, 1.85, 6, 14);
    mainPod.rotateX(Math.PI / 2);
    mainPod.scale(0.95, 0.92, 1.08);
    mainPod.translate(0, 0.05, 0.15);
    hullParts.push(mainPod);

    const noseCone = new THREE.SphereGeometry(0.98, 14, 10);
    noseCone.scale(0.94, 0.78, 1.32);
    noseCone.translate(0, -0.08, -1.25);
    hullParts.push(noseCone);

    const turbine = new THREE.CylinderGeometry(0.56, 0.68, 2.25, 10);
    turbine.rotateX(Math.PI / 2);
    turbine.translate(0, 0.95, 0.35);
    hullParts.push(turbine);

    const tailBoom = new THREE.CylinderGeometry(0.24, 0.56, 4.6, 10);
    tailBoom.rotateX(Math.PI / 2);
    tailBoom.translate(0, 0.34, 3.85);
    hullParts.push(tailBoom);

    const tailFin = new THREE.BoxGeometry(0.22, 1.85, 0.95);
    tailFin.rotateX(-0.28);
    tailFin.translate(0, 1.08, 6.02);
    hullParts.push(tailFin);

    const hullMat = new THREE.MeshStandardMaterial({
      color: 0xf4f1e8,
      roughness: 0.34,
      metalness: 0.22,
    });
    const hullMesh = new THREE.Mesh(mergeParts(hullParts), hullMat);
    hullMesh.castShadow = false;
    this.fallbackGroup.add(hullMesh);

    // 2. Red broadcast livery stripes + horizontal stabilizers (1 draw call)
    const accentParts: THREE.BufferGeometry[] = [];
    const stripeL = new THREE.BoxGeometry(0.14, 0.34, 3.35);
    stripeL.translate(-1.02, -0.08, 0.2);
    accentParts.push(stripeL);

    const stripeR = new THREE.BoxGeometry(0.14, 0.34, 3.35);
    stripeR.translate(1.02, -0.08, 0.2);
    accentParts.push(stripeR);

    const boomStripe = new THREE.BoxGeometry(0.86, 0.16, 2.55);
    boomStripe.translate(0, 0.34, 3.55);
    accentParts.push(boomStripe);

    const tailTip = new THREE.BoxGeometry(0.26, 0.48, 1.02);
    tailTip.rotateX(-0.28);
    tailTip.translate(0, 1.82, 6.22);
    accentParts.push(tailTip);

    const hStab = new THREE.BoxGeometry(2.6, 0.12, 0.56);
    hStab.translate(0, 0.36, 4.95);
    accentParts.push(hStab);

    const accentMat = new THREE.MeshStandardMaterial({
      color: 0xd91e26,
      roughness: 0.38,
      metalness: 0.18,
    });
    const accentMesh = new THREE.Mesh(mergeParts(accentParts), accentMat);
    accentMesh.castShadow = false;
    this.fallbackGroup.add(accentMesh);

    // 3. Dark gunmetal skids, struts, rotor mast, camera gimbal, tail guard (1 draw call)
    const metalParts: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      const skid = new THREE.CylinderGeometry(0.095, 0.095, 3.9, 8);
      skid.rotateX(Math.PI / 2);
      skid.translate(side * 1.18, -1.42, -0.05);
      metalParts.push(skid);

      const skidTip = new THREE.CylinderGeometry(0.08, 0.095, 0.65, 8);
      skidTip.rotateX(Math.PI / 2 - 0.55);
      skidTip.translate(side * 1.18, -1.24, -2.18);
      metalParts.push(skidTip);

      for (const zStrut of [-0.95, 0.92]) {
        const strut = new THREE.CylinderGeometry(0.065, 0.065, 1.05, 6);
        strut.rotateZ(side * 0.42);
        strut.translate(side * 0.92, -1.04, zStrut);
        metalParts.push(strut);
      }
    }

    const mast = new THREE.CylinderGeometry(0.16, 0.22, 0.85, 8);
    mast.translate(0, 1.48, 0.08);
    metalParts.push(mast);

    const gimbal = new THREE.SphereGeometry(0.38, 10, 8);
    gimbal.translate(0, -0.78, -1.78);
    metalParts.push(gimbal);

    const searchHousing = new THREE.CylinderGeometry(0.24, 0.3, 0.46, 10);
    searchHousing.rotateX(Math.PI / 2);
    searchHousing.translate(0, -0.82, -2.02);
    metalParts.push(searchHousing);

    const guard = new THREE.BoxGeometry(0.12, 0.88, 0.14);
    guard.rotateX(0.35);
    guard.translate(0, -0.22, 5.75);
    metalParts.push(guard);

    const metalMat = new THREE.MeshStandardMaterial({
      color: 0x1e2530,
      roughness: 0.5,
      metalness: 0.68,
    });
    const metalMesh = new THREE.Mesh(mergeParts(metalParts), metalMat);
    metalMesh.castShadow = false;
    this.fallbackGroup.add(metalMesh);

    // 4. Glossy tinted cockpit canopy facing forward (-Z) and slightly upward (+Y) (1 draw call)
    const canopyGeom = new THREE.SphereGeometry(1.01, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58);
    canopyGeom.rotateX(-Math.PI * 0.36);
    canopyGeom.scale(0.91, 0.72, 1.06);
    canopyGeom.translate(0, 0.14, -1.28);
    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0x10283d,
      roughness: 0.09,
      metalness: 0.88,
      emissive: 0x0a1c2e,
      emissiveIntensity: 0.35,
    });
    const canopyMesh = new THREE.Mesh(canopyGeom, canopyMat);
    canopyMesh.castShadow = false;
    this.fallbackGroup.add(canopyMesh);

    // 5. Dual CH.04 bold livery side panels merged into 1 draw call
    const decalL = new THREE.PlaneGeometry(1.9, 0.92);
    decalL.rotateY(-Math.PI / 2);
    decalL.translate(-1.05, 0.14, 0.25);

    const decalR = new THREE.PlaneGeometry(1.9, 0.92);
    decalR.rotateY(Math.PI / 2);
    decalR.translate(1.05, 0.14, 0.25);

    const decalTex = createDecalTexture();
    const decalMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: decalTex ?? undefined,
    });
    const decalMesh = new THREE.Mesh(mergeParts([decalL, decalR]), decalMat);
    decalMesh.castShadow = false;
    this.fallbackGroup.add(decalMesh);

    // 6. Spinning 4-blade main rotor (1 draw call)
    const mainRotorParts: THREE.BufferGeometry[] = [];
    const hub = new THREE.CylinderGeometry(0.32, 0.38, 0.24, 10);
    mainRotorParts.push(hub);
    for (let i = 0; i < 4; i++) {
      const blade = new THREE.BoxGeometry(0.32, 0.045, 5.2);
      blade.translate(0, 0.04, 2.75);
      blade.rotateY((i * Math.PI) / 2);
      mainRotorParts.push(blade);
    }
    const rotorMat = new THREE.MeshStandardMaterial({
      color: 0x151920,
      roughness: 0.42,
      metalness: 0.55,
    });
    this.mainRotor = new THREE.Mesh(mergeParts(mainRotorParts), rotorMat);
    this.mainRotor.position.set(0, 1.92, 0.08);
    this.mainRotor.castShadow = false;
    this.fallbackGroup.add(this.mainRotor);

    // 7. Spinning 2-blade tail rotor (1 draw call)
    const tailParts: THREE.BufferGeometry[] = [];
    const tailHub = new THREE.CylinderGeometry(0.14, 0.14, 0.18, 8);
    tailHub.rotateZ(Math.PI / 2);
    tailParts.push(tailHub);
    for (let i = 0; i < 2; i++) {
      const tb = new THREE.BoxGeometry(0.05, 1.65, 0.2);
      tb.rotateX((i * Math.PI) / 2);
      tailParts.push(tb);
    }
    this.tailRotor = new THREE.Mesh(mergeParts(tailParts), rotorMat);
    this.tailRotor.position.set(0.32, 1.44, 6.18);
    this.tailRotor.castShadow = false;
    this.fallbackGroup.add(this.tailRotor);

    // 8. Blinking red/white nav beacons merged into 1 alternating mesh (1 draw call)
    const beaconParts: THREE.BufferGeometry[] = [];
    const tailBeacon = new THREE.SphereGeometry(0.19, 8, 6);
    tailBeacon.translate(0, 2.16, 6.32);
    beaconParts.push(tailBeacon);

    const bellyBeacon = new THREE.SphereGeometry(0.15, 8, 6);
    bellyBeacon.translate(0, -1.04, 0.45);
    beaconParts.push(bellyBeacon);

    const noseLamp = new THREE.SphereGeometry(0.22, 8, 6);
    noseLamp.translate(0, -0.82, -2.22);
    beaconParts.push(noseLamp);

    this.navBeaconMat = new THREE.MeshBasicMaterial({ color: 0xff2a3c });
    this.navBeacon = new THREE.Mesh(mergeParts(beaconParts), this.navBeaconMat);
    this.navBeacon.castShadow = false;
    this.fallbackGroup.add(this.navBeacon);

    // 9. Additive volumetric searchlight cone (1 draw call)
    // Shift open cylinder so apex sits at origin (y=0) and widens down along -Y to y=-1.
    const coneGeom = new THREE.CylinderGeometry(0.38, 7.2, 1.0, 20, 1, true);
    coneGeom.translate(0, -0.5, 0);
    this.searchlightMat = createSearchlightMaterial();
    this.searchlightCone = new THREE.Mesh(coneGeom, this.searchlightMat);
    this.searchlightCone.castShadow = false;
    this.searchlightCone.renderOrder = 6;
    this.searchlightCone.frustumCulled = false;
    this.group.add(this.searchlightCone);

    scene.add(this.group);
  }

  async load(): Promise<void> {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(versionedAssetUrl('/assets/models/news_chopper.glb'));
      const model = gltf.scene;
      model.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.castShadow = false;
          m.receiveShadow = false;
          const mat = m.material as THREE.MeshStandardMaterial;
          if (mat && mat.name === 'NavBeaconMat') {
            this.gltfBeaconMat = mat.clone();
            m.material = this.gltfBeaconMat;
          }
        }
        if (obj.name === 'MainRotor') this.gltfMainRotor = obj;
        if (obj.name === 'TailRotor') this.gltfTailRotor = obj;
        if (obj.name === 'GimbalPivot') this.gltfGimbalPivot = obj;
      });
      this.fallbackGroup.visible = false;
      this.gimbalAnchor.set(0, 0.56, -1.98);
      this.bodyTilt.add(model);
    } catch (err) {
      // Keep procedural fallback helicopter visible when GLB is unavailable
      console.warn('NewsChopper: news_chopper.glb unavailable, keeping fallback chopper', err);
    }
  }

  /** Temporarily blind the News Chopper (e.g. Harbor Lighthouse Fresnel flash). */
  dazzle(durationSec = 6.5): void {
    this.dazzleTimer = Math.max(this.dazzleTimer, durationSec);
  }

  isDazzled(): boolean {
    return this.dazzleTimer > 0;
  }

  /** Swat the CH.04 helicopter out of midair so it spirals away with searchlight killed. */
  swat(durationSec = 8.5): void {
    this.swattedTimer = Math.max(this.swattedTimer, durationSec);
    this.swoopTimer = 0;
    this.swoopCooldown = Math.max(this.swoopCooldown, 12.0);
    this.searchlightMat.uniforms.uPulse.value = 0.0;
    this.searchlightCone.visible = false;
  }

  isSwatted(): boolean {
    return this.swattedTimer > 0;
  }

  isActive(): boolean {
    return this.active && this.group.visible;
  }

  getWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this._pos);
  }

  /** Drop chopper into a dramatic low news pass when player launches airborne. */
  notifyPlayerAirborne(truckAlt: number): void {
    if (!this.active || this.swattedTimer > 0 || truckAlt < 1.5 || this.swoopCooldown > 0) return;
    this.swoopTimer = 3.6;
    this.swoopCooldown = 7.0;
  }

  /** Deterministic QA helper placing the active chopper ahead at low hittable altitude. */
  positionLowAheadForTest(
    truckPos: THREE.Vector3,
    truckForward: THREE.Vector3,
    alt = 6.2,
    aheadDist = 4.2,
  ): void {
    this.active = true;
    this.initializedPos = true;
    this.swattedTimer = 0;
    this.dazzleTimer = 0;
    this.swoopTimer = 4.0;
    this.currentAlt = alt;
    this.group.visible = true;
    this.searchlightCone.visible = true;

    const up = this._truckUp.copy(truckPos).normalize();
    const fwd = this._truckFwd.copy(parallelTransportForward(truckForward, up));
    this._pos
      .copy(up)
      .multiplyScalar(PLANET_RADIUS + alt)
      .addScaledVector(fwd, aheadDist)
      .normalize()
      .multiplyScalar(PLANET_RADIUS + alt);
    this._vel.set(0, 0, 0);
    this._prevVel.set(0, 0, 0);
    this.group.position.copy(this._pos);
  }

  captureReplayPose(): ChopperReplayPose {
    return {
      active: this.active && this.group.visible,
      pos: [this._pos.x, this._pos.y, this._pos.z],
      quat: [
        this.group.quaternion.x,
        this.group.quaternion.y,
        this.group.quaternion.z,
        this.group.quaternion.w,
      ],
      swatted: this.swattedTimer > 0,
    };
  }

  saveVisualPose(): ChopperSavedVisualPose {
    return {
      visible: this.group.visible,
      pos: this.group.position.clone(),
      quat: this.group.quaternion.clone(),
      bodyTiltRot: this.bodyTilt.rotation.clone(),
      searchlightVisible: this.searchlightCone.visible,
      searchlightPulse: Number(this.searchlightMat.uniforms.uPulse.value ?? 1.0),
    };
  }

  applyReplayPose(pose: ChopperReplayPose): void {
    if (!pose.active) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    this.group.position.set(pose.pos[0], pose.pos[1], pose.pos[2]);
    this.group.quaternion.set(pose.quat[0], pose.quat[1], pose.quat[2], pose.quat[3]);
    this.searchlightCone.visible = !pose.swatted;
    if (pose.swatted) {
      this.bodyTilt.rotation.set(0.35, 0.9, 0.65, 'YXZ');
      this.searchlightMat.uniforms.uPulse.value = 0.0;
    }
  }

  restoreVisualPose(saved: ChopperSavedVisualPose): void {
    this.group.visible = saved.visible;
    this.group.position.copy(saved.pos);
    this.group.quaternion.copy(saved.quat);
    this.bodyTilt.rotation.copy(saved.bodyTiltRot);
    this.searchlightCone.visible = saved.searchlightVisible;
    this.searchlightMat.uniforms.uPulse.value = saved.searchlightPulse;
  }

  reset(): void {
    this.active = false;
    this.initializedPos = false;
    this.currentAlt = SPAWN_ALT;
    this.orbitAngle = 0.65;
    this.bankAngle = 0;
    this.pitchAngle = 0;
    this.dazzleTimer = 0;
    this.swattedTimer = 0;
    this.swoopTimer = 0;
    this.swoopCooldown = 6.0;
    this.periodicSwoopTimer = 15.0;
    this._vel.set(0, 0, 0);
    this._prevVel.set(0, 0, 0);
    this.searchlightCone.visible = true;
    this.group.visible = false;
  }

  update(
    dt: number,
    truckPos: THREE.Vector3,
    truckForward: THREE.Vector3,
    wantedStars: number,
    isBusted: boolean,
    timeSec: number,
    swoopCooldownSec = 18.0,
  ): void {
    const shouldShow = wantedStars >= 4;
    if (!shouldShow) {
      if (this.active) this.reset();
      return;
    }

    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    if (this.dazzleTimer > 0) {
      this.dazzleTimer = Math.max(0, this.dazzleTimer - safeDt);
    }
    if (this.swattedTimer > 0) {
      this.swattedTimer = Math.max(0, this.swattedTimer - safeDt);
    }
    if (this.swoopCooldown > 0) {
      this.swoopCooldown = Math.max(0, this.swoopCooldown - safeDt);
    }
    if (this.swoopTimer > 0) {
      this.swoopTimer = Math.max(0, this.swoopTimer - safeDt);
    } else if (!isBusted && this.swattedTimer <= 0 && this.dazzleTimer <= 0) {
      this.periodicSwoopTimer -= safeDt;
      if (this.periodicSwoopTimer <= 0) {
        this.periodicSwoopTimer = Math.max(6.0, swoopCooldownSec);
        this.swoopTimer = 3.2;
      }
    }
    const isDazzled = this.dazzleTimer > 0;
    const isSwatted = this.swattedTimer > 0;
    const isSwooping = !isBusted && !isDazzled && !isSwatted && this.swoopTimer > 0;

    // Build orthonormal tangent basis at truck location on Small Earth
    if (truckPos.lengthSq() > 1e-6) {
      this._truckUp.copy(truckPos).normalize();
    } else {
      this._truckUp.set(0, 1, 0);
    }
    this._truckFwd.copy(parallelTransportForward(truckForward, this._truckUp));
    this._truckRight.crossVectors(this._truckFwd, this._truckUp).normalize();

    if (!this.active || !this.initializedPos) {
      this.active = true;
      this.initializedPos = true;
      this.currentAlt = SPAWN_ALT;
      this.orbitAngle = 0.65;
      // Spawn high behind/flanking the truck and swoop smoothly downward
      this._pos
        .copy(this._truckUp)
        .multiplyScalar(PLANET_RADIUS + SPAWN_ALT)
        .addScaledVector(this._truckFwd, -24)
        .addScaledVector(this._truckRight, 28)
        .normalize()
        .multiplyScalar(PLANET_RADIUS + SPAWN_ALT);
      this._vel.set(0, 0, 0);
      this._prevVel.set(0, 0, 0);
      this.group.visible = true;
    }

    // Smoothly descend from 42m down to orbiting 24m (swoop to 9.2m on low news pass, climb out while swatted/dazzled)
    const targetAlt = isSwatted
      ? ORBIT_ALT + 14.0
      : isDazzled
        ? ORBIT_ALT + 10.0
        : isSwooping
          ? SWOOP_ALT
          : ORBIT_ALT;
    const altLerp = 1 - Math.exp(-safeDt * (isSwooping ? 2.6 : 1.45));
    this.currentAlt += (targetAlt - this.currentAlt) * altLerp;

    // Advance orbit around the truck
    const orbitSpeed = isSwatted ? 1.45 : isBusted ? 0.58 : isDazzled ? 0.85 : 0.42;
    this.orbitAngle += safeDt * orbitSpeed;

    const orbitRadius = isSwatted
      ? 26.0
      : (isBusted ? BUSTED_ORBIT_RADIUS : isSwooping ? 6.5 : CHASE_ORBIT_RADIUS) +
        (isDazzled ? 12.0 : 0);
    const ahead = isBusted ? 0 : isSwooping ? 13.5 : CHASE_AHEAD_OFFSET;
    const radialBob = Math.sin(timeSec * 1.35) * (isSwooping ? 0.45 : 0.9);

    this._targetDir
      .copy(this._truckUp)
      .multiplyScalar(PLANET_RADIUS)
      .addScaledVector(this._truckFwd, ahead + Math.cos(this.orbitAngle) * orbitRadius)
      .addScaledVector(this._truckRight, Math.sin(this.orbitAngle) * orbitRadius);

    if (this._targetDir.lengthSq() > 1e-6) {
      this._targetDir.normalize();
    } else {
      this._targetDir.copy(this._truckUp);
    }

    this._targetPos.copy(this._targetDir).multiplyScalar(PLANET_RADIUS + this.currentAlt + radialBob);

    // Critically damped smooth spring flight
    this._prevVel.copy(this._vel);
    this._toTarget.subVectors(this._targetPos, this._pos);
    const followRate = isBusted ? 2.8 : 3.6;
    const stepLerp = 1 - Math.exp(-safeDt * followRate);
    this._vel.lerp(this._toTarget.multiplyScalar(2.4), stepLerp);

    // Clamp top speed to avoid teleport snap during big jumps
    const maxSpeed = 52;
    const speedSq = this._vel.lengthSq();
    if (speedSq > maxSpeed * maxSpeed) {
      this._vel.multiplyScalar(maxSpeed / Math.sqrt(speedSq));
    }

    this._pos.addScaledVector(this._vel, safeDt);
    // Re-project gently toward current altitude band on Small Earth
    const curR = this._pos.length();
    if (curR > 1e-5) {
      this._up.copy(this._pos).divideScalar(curR);
      const desiredR = PLANET_RADIUS + this.currentAlt + radialBob;
      const newR = curR + (desiredR - curR) * (1 - Math.exp(-safeDt * 4.5));
      this._pos.copy(this._up).multiplyScalar(newR);
    } else {
      this._up.copy(this._truckUp);
      this._pos.copy(this._up).multiplyScalar(PLANET_RADIUS + this.currentAlt);
    }

    // Heading: follow flight tangent during chase, aim inward/orbit tangent during BUSTED
    if (speedSq > 2.2) {
      this._fwd.copy(this._vel);
    } else {
      this._fwd.subVectors(truckPos, this._pos);
    }
    this._fwd.addScaledVector(this._up, -this._fwd.dot(this._up));
    if (this._fwd.lengthSq() < 1e-6) {
      this._fwd.copy(parallelTransportForward(this._truckFwd, this._up));
    } else {
      this._fwd.normalize();
    }

    this._right.crossVectors(this._fwd, this._up).normalize();
    this._back.copy(this._fwd).negate();
    this._basisMat.makeBasis(this._right, this._up, this._back);
    this._worldQuat.setFromRotationMatrix(this._basisMat);

    this.group.position.copy(this._pos);
    this.group.quaternion.copy(this._worldQuat);

    // Dynamic pitch & roll banking into turns (violent spin-out while swatted)
    this._accel.subVectors(this._vel, this._prevVel).divideScalar(safeDt);
    const fwdSpeed = this._vel.dot(this._fwd);
    const lateralAccel = this._accel.dot(this._right);
    const targetPitch = isSwatted
      ? 0.34 * Math.sin(timeSec * 8.2)
      : THREE.MathUtils.clamp(-fwdSpeed * 0.011, -0.26, 0.14);
    const dazzleWobble = isDazzled ? Math.sin(timeSec * 6.5) * 0.24 : 0;
    const targetBank = isSwatted
      ? 0.72 * Math.cos(timeSec * 9.5)
      : THREE.MathUtils.clamp(-lateralAccel * 0.018 + dazzleWobble, -0.42, 0.42);
    const tiltLerp = 1 - Math.exp(-safeDt * 5.2);
    this.pitchAngle += (targetPitch - this.pitchAngle) * tiltLerp;
    this.bankAngle += (targetBank - this.bankAngle) * tiltLerp;
    const swatSpinYaw = isSwatted ? timeSec * 10.5 : 0;
    this.bodyTilt.rotation.set(this.pitchAngle, swatSpinYaw, this.bankAngle, 'YXZ');

    // Spin rotors fast
    this.rotorAngle += safeDt * 34.0;
    if (this.gltfMainRotor) {
      this.gltfMainRotor.rotation.y = this.rotorAngle;
    } else {
      this.mainRotor.rotation.y = this.rotorAngle;
    }
    if (this.gltfTailRotor) {
      this.gltfTailRotor.rotation.x = this.rotorAngle * 1.45;
    } else {
      this.tailRotor.rotation.x = this.rotorAngle * 1.45;
    }

    // Blink red/white nav beacons at broadcast strobe cadence
    const strobe = Math.floor(timeSec * 5.0) % 4;
    if (this.gltfBeaconMat) {
      const col = strobe === 0 ? this._whiteColor : this._redColor;
      this.gltfBeaconMat.color.copy(col);
      this.gltfBeaconMat.emissive.copy(col);
      this.gltfBeaconMat.emissiveIntensity = strobe === 0 ? 5.5 : 3.2;
    } else {
      this.navBeaconMat.color.copy(strobe === 0 ? this._whiteColor : this._redColor);
    }

    // Aim searchlight cone directly from under-nose gimbal toward the skull truck
    // Compute directly from bodyTilt rotation to avoid reading stale matrixWorld.
    this._gimbalWorld.copy(this.gimbalAnchor).applyEuler(this.bodyTilt.rotation);
    this.searchlightCone.position.copy(this._gimbalWorld);

    this._beamTarget.copy(truckPos);
    if (isDazzled) {
      this._beamTarget
        .addScaledVector(this._truckRight, Math.sin(timeSec * 4.9) * 18.0)
        .addScaledVector(this._truckFwd, Math.cos(timeSec * 3.7) * 16.0);
    } else if (!isBusted) {
      // Tiny lively helicopter-camera operator tracking micro-sweep
      this._beamTarget
        .addScaledVector(this._truckRight, Math.sin(timeSec * 1.7) * 0.85)
        .addScaledVector(this._truckFwd, Math.cos(timeSec * 1.3) * 0.65);
    }

    const gimbalWorldAbs = this._accel.copy(this._gimbalWorld).applyQuaternion(this._worldQuat).add(this._pos);
    this._beamDir.subVectors(this._beamTarget, gimbalWorldAbs);
    const dist = this._beamDir.length();
    if (dist > 0.5) {
      this._beamDir.divideScalar(dist);
      this._beamQuat.setFromUnitVectors(this._negY, this._beamDir);
      this._parentInvQuat.copy(this._worldQuat).invert();
      this.searchlightCone.quaternion.multiplyQuaternions(this._parentInvQuat, this._beamQuat);
      this.searchlightCone.scale.set(1.0, Math.max(4.0, dist), 1.0);
      if (this.gltfGimbalPivot) {
        this._bodyQuat.setFromEuler(this.bodyTilt.rotation);
        this._bodyInvQuat.multiplyQuaternions(this._worldQuat, this._bodyQuat).invert();
        this._localTarget.copy(this._beamDir).applyQuaternion(this._bodyInvQuat);
        const yaw = Math.atan2(-this._localTarget.x, -this._localTarget.z);
        const horiz = Math.hypot(this._localTarget.x, this._localTarget.z);
        const pitch = THREE.MathUtils.clamp(Math.atan2(this._localTarget.y, Math.max(0.05, horiz)), -1.25, 0.25);
        this.gltfGimbalPivot.rotation.set(pitch, yaw, 0, 'YXZ');
      }
    }
    this.searchlightCone.visible = !isSwatted;
    this.searchlightMat.uniforms.uPulse.value = isSwatted
      ? 0.0
      : isDazzled
        ? 0.03 + 0.32 * (Math.sin(timeSec * 29.0) > 0.35 ? 1 : 0)
        : isBusted
          ? 1.08 + 0.14 * Math.sin(timeSec * 4.5)
          : 0.94 + 0.08 * Math.sin(timeSec * 7.2);
  }
}
