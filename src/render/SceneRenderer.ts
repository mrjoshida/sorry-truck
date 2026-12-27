import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { ColorGradePass } from './ColorGradePass';

export type PerformanceTier = 'high' | 'medium' | 'low';

// Fixed world-space dusk sun direction for consistent long raking shadows across the globe
const WORLD_SUN_AZIMUTH = new THREE.Vector3(0.32, 0.46, -0.83).normalize();

/** Cap backing resolution to ~1080p desktop / ~1.1MP mobile so Retina/4K screens stay silky smooth. */
function computeCappedPixelRatio(w: number, h: number, isMobile: boolean): number {
  const baseCap = isMobile ? 1.25 : 1.5;
  const maxPixels = isMobile ? 1_100_000 : 2_073_600;
  let dpr = Math.min(window.devicePixelRatio || 1, baseCap);
  const pxCount = Math.max(1, w * h);
  if (pxCount * dpr * dpr > maxPixels) {
    dpr = Math.max(0.85, Math.sqrt(maxPixels / pxCount));
  }
  return dpr;
}

export class SceneRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly composer: EffectComposer;
  readonly bloomPass: UnrealBloomPass;
  readonly colorGradePass: ColorGradePass;
  readonly sunLight: THREE.DirectionalLight;
  readonly isMobile: boolean;

  private readonly _up = new THREE.Vector3(1, 0, 0);
  private readonly _tangent = new THREE.Vector3();
  private readonly _sunDir = new THREE.Vector3();
  private perfTier: PerformanceTier = 'high';
  private skyUniforms!: {
    uLocalUp: { value: THREE.Vector3 };
    uSunDir: { value: THREE.Vector3 };
    zenithColor: { value: THREE.Color };
    midColor: { value: THREE.Color };
    horizonColor: { value: THREE.Color };
    glowColor: { value: THREE.Color };
    nadirColor: { value: THREE.Color };
  };

  constructor(canvas: HTMLCanvasElement) {
    this.isMobile = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !this.isMobile,
      powerPreference: 'high-performance',
    });
    // Cap DPR and total pixel budget (~1080p desktop / ~1.1MP mobile) to avoid Retina fill-rate spikes
    const initDpr = computeCappedPixelRatio(window.innerWidth, window.innerHeight, this.isMobile);
    this.renderer.setPixelRatio(initDpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false;

    this.scene = new THREE.Scene();
    // Subdued PBR environment fill so warm apricot key / cool indigo shadow contrast pops
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = envRT.texture;
    if ('environmentIntensity' in this.scene) {
      this.scene.environmentIntensity = 0.44;
    }
    pmrem.dispose();

    const duskFogColor = new THREE.Color(0x3a4a66);
    this.scene.background = duskFogColor;
    this.scene.fog = new THREE.FogExp2(0x3a4a66, 0.0028);

    this.camera = new THREE.PerspectiveCamera(
      62,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.3,
      550,
    );
    // Main camera sees Layer 0 (world) and Layer 1 (hero truck, lights, sky dome)
    this.camera.layers.enable(0);
    this.camera.layers.enable(1);

    // Cool Pacific twilight-indigo sky vs deep slate ground shadow fill
    const hemi = new THREE.HemisphereLight(0x52749e, 0x1a1e2e, 0.72);
    hemi.layers.enable(1);
    this.scene.add(hemi);

    // Warm apricot-gold low raking golden-hour key light
    this.sunLight = new THREE.DirectionalLight(0xff9c54, 2.65);
    this.sunLight.position.set(80, 120, -140);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 340;
    const d = 46;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.04;
    this.sunLight.layers.enable(1);
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.addSkyBackdrop();
    this.focusShadowsOn(new THREE.Vector3(110, 0, 0), true);

    // Post-processing: Render -> Half-res Expressive Bloom -> ACES Output -> Kodak 2383 ColorGrade
    const halfW = Math.max(1, Math.floor(window.innerWidth * 0.5));
    const halfH = Math.max(1, Math.floor(window.innerHeight * 0.5));
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(initDpr);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(halfW, halfH),
      0.34,
      0.46,
      0.98,
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
    this.colorGradePass = new ColorGradePass();
    this.composer.addPass(this.colorGradePass);

    window.addEventListener('resize', this.handleResize);
  }

  private addSkyBackdrop(): void {
    const geo = new THREE.SphereGeometry(420, 32, 20);
    this.skyUniforms = {
      uLocalUp: { value: new THREE.Vector3(1, 0, 0) },
      uSunDir: { value: new THREE.Vector3(0.36, 0.42, -0.83).normalize() },
      zenithColor: { value: new THREE.Color(0x141c36) },
      midColor: { value: new THREE.Color(0x2b4c6f) },
      horizonColor: { value: new THREE.Color(0xe67e4d) },
      glowColor: { value: new THREE.Color(0xf5b874) },
      nadirColor: { value: new THREE.Color(0x1b2438) },
    };
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: this.skyUniforms,
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uLocalUp;
        uniform vec3 uSunDir;
        uniform vec3 zenithColor;
        uniform vec3 midColor;
        uniform vec3 horizonColor;
        uniform vec3 glowColor;
        uniform vec3 nadirColor;
        varying vec3 vWorldPos;
        void main() {
          vec3 up = normalize(uLocalUp);
          vec3 viewDir = normalize(vWorldPos - cameraPosition);
          vec3 sunD = normalize(uSunDir);
          float h = dot(viewDir, up);

          // Smooth 4-stop PNW twilight gradient with C1 continuity across h = 0 (zero horizon seam)
          vec3 col;
          if (h >= 0.0) {
            float tGlow = smoothstep(0.0, 0.11, h);
            float tHoriz = smoothstep(0.04, 0.26, h);
            float tMid = smoothstep(0.20, 0.60, h);
            col = mix(glowColor, horizonColor, tGlow);
            col = mix(col, midColor, tHoriz);
            col = mix(col, zenithColor, tMid);
          } else {
            float tGlowDown = smoothstep(0.0, -0.14, h);
            float tNadir = smoothstep(-0.08, -0.38, h);
            col = mix(glowColor, horizonColor * 0.85, tGlowDown);
            col = mix(col, nadirColor, tNadir);
          }

          // Stylized glowing solar horizon halo + crisp Firewatch solar disc
          float sunDot = max(0.0, dot(viewDir, sunD));
          float horizMask = smoothstep(-0.24, 0.06, h) * (1.0 - smoothstep(0.55, 0.95, h));
          col += horizonColor * pow(sunDot, 4.0) * 0.44 * horizMask;
          col += glowColor * pow(sunDot, 22.0) * 0.62 * horizMask;
          float disc = smoothstep(0.9960, 0.9982, sunDot);
          col = mix(col, glowColor * 1.48 + vec3(0.24, 0.16, 0.06), disc);

          // Subtle layered dusk cloud bands catching warm apricot underside rim
          vec3 tangentCoord = viewDir - up * h;
          float wave = sin(tangentCoord.x * 11.0 + tangentCoord.z * 7.0) *
                       cos(tangentCoord.z * 9.0 - tangentCoord.y * 8.0);
          float cloudBand = smoothstep(0.08, 0.58, wave) *
                            smoothstep(-0.02, 0.12, h) *
                            (1.0 - smoothstep(0.28, 0.68, h));
          vec3 cloudTint = mix(midColor * 1.18, glowColor * 1.05, pow(sunDot, 2.5));
          col = mix(col, cloudTint, cloudBand * 0.28);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const skyMesh = new THREE.Mesh(geo, mat);
    // Visible in both main scene (0) and Facecam inset (1)
    skyMesh.layers.enable(1);
    this.scene.add(skyMesh);
  }

  setGradingState(
    timeSec: number,
    speed01: number,
    impact01: number,
    busted01: number,
    filterMode = 0,
  ): void {
    this.colorGradePass.updateState(timeSec, speed01, impact01, busted01, filterMode);
  }

  setFilterMode(filterMode: number): void {
    this.colorGradePass.setFilterMode(filterMode);
  }

  setBloomEnabled(enabled: boolean): void {
    this.bloomPass.enabled = enabled;
  }

  getPerformanceTier(): PerformanceTier {
    return this.perfTier;
  }

  setPerformanceTier(tier: PerformanceTier): void {
    if (this.perfTier === tier) return;
    this.perfTier = tier;
    this.bloomPass.enabled = tier !== 'low';
  }

  /** Keep directional shadow frustum centered around the player truck with a low raking golden-hour angle (30Hz). */
  focusShadowsOn(targetPos: THREE.Vector3, refreshShadowMap = true): void {
    this._up.copy(targetPos).normalize();
    const dot = WORLD_SUN_AZIMUTH.dot(this._up);
    this._tangent.copy(WORLD_SUN_AZIMUTH).addScaledVector(this._up, -dot);
    if (this._tangent.lengthSq() < 1e-4) {
      this._tangent.set(-this._up.z, 0, this._up.x);
      if (this._tangent.lengthSq() < 1e-4) this._tangent.set(1, 0, 0);
    }
    this._tangent.normalize();
    this._sunDir
      .copy(this._up)
      .multiplyScalar(0.36)
      .addScaledVector(this._tangent, 0.93)
      .normalize();

    this.sunLight.position.copy(targetPos).addScaledVector(this._sunDir, 130);
    this.sunLight.target.position.copy(targetPos);
    this.sunLight.target.updateMatrixWorld();
    this.skyUniforms.uLocalUp.value.copy(this._up);
    this.skyUniforms.uSunDir.value.copy(this._sunDir);
    if (refreshShadowMap) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  render(): void {
    this.renderer.clear();
    this.composer.render();
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    const dpr = computeCappedPixelRatio(w, h, this.isMobile);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
  };

  dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.renderer.dispose();
  }
}
