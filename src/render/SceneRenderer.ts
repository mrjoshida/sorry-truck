import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { GraphicsQuality } from '../core/GraphicsQuality';
import { ColorGradePass } from './ColorGradePass';

export type PerformanceTier = 'high' | 'medium' | 'low';

// Fixed world-space dusk sun direction for consistent long raking shadows across the globe
const WORLD_SUN_AZIMUTH = new THREE.Vector3(0.32, 0.46, -0.83).normalize();

/** Cap backing resolution to ~1080p desktop (Classic) or ~4MP sharp (Ultra) so Retina/4K stays crisp. */
function computeCappedPixelRatio(
  w: number,
  h: number,
  isMobile: boolean,
  quality: GraphicsQuality = 'classic',
): number {
  const isUltra = quality === 'ultra';
  const baseCap = isMobile ? (isUltra ? 1.6 : 1.25) : (isUltra ? 2.0 : 1.5);
  const maxPixels = isMobile
    ? (isUltra ? 1_650_000 : 1_100_000)
    : (isUltra ? 3_686_400 : 2_073_600);
  let dpr = Math.min(window.devicePixelRatio || 1, baseCap);
  const pxCount = Math.max(1, w * h);
  if (pxCount * dpr * dpr > maxPixels) {
    dpr = Math.max(0.85, Math.sqrt(maxPixels / pxCount));
  }
  return dpr;
}

/** Build a twilight-matched procedural IBL scene so chrome, glass, and puddles reflect real sunset tones. */
function createTwilightEnvScene(): { scene: THREE.Scene; dispose: () => void } {
  const envScene = new THREE.Scene();
  const domeGeo = new THREE.SphereGeometry(20, 24, 16);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        float h = vDir.y;
        vec3 zenith = vec3(0.08, 0.14, 0.30);
        vec3 mid = vec3(0.22, 0.38, 0.56);
        vec3 horizon = vec3(1.15, 0.58, 0.32);
        vec3 ground = vec3(0.08, 0.10, 0.16);
        vec3 col = h >= 0.0
          ? mix(mix(horizon, mid, smoothstep(0.0, 0.25, h)), zenith, smoothstep(0.20, 0.72, h))
          : mix(horizon * 0.65, ground, smoothstep(0.0, -0.35, h));
        // Warm golden sunset lobe
        vec3 sunDir = normalize(vec3(0.36, 0.24, -0.90));
        float sunDot = max(1e-4, dot(vDir, sunDir));
        col += vec3(2.8, 1.55, 0.78) * pow(sunDot, 14.0);
        // Cool twilight cyan rim opposite the sun
        float oppDot = max(1e-4, dot(vDir, -sunDir));
        col += vec3(0.25, 0.45, 0.78) * pow(oppDot, 4.0) * 0.65;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));
  return {
    scene: envScene,
    dispose: () => {
      domeGeo.dispose();
      domeMat.dispose();
    },
  };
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
  private graphicsQuality: GraphicsQuality = 'classic';
  private classicEnvTex!: THREE.Texture;
  private ultraEnvTex: THREE.Texture | null = null;
  private hemiLight!: THREE.HemisphereLight;
  private skyUniforms!: {
    uLocalUp: { value: THREE.Vector3 };
    uSunDir: { value: THREE.Vector3 };
    uUltra: { value: number };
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
    this.classicEnvTex = envRT.texture;
    this.scene.environment = this.classicEnvTex;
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
    this.hemiLight = new THREE.HemisphereLight(0x52749e, 0x1a1e2e, 0.72);
    this.hemiLight.layers.enable(1);
    this.scene.add(this.hemiLight);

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

    // Post-processing: Classic lightweight RenderTarget (Ultra upgrades desktop to 4x MSAA)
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
      uUltra: { value: 0.0 },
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
        uniform float uUltra;
        uniform vec3 zenithColor;
        uniform vec3 midColor;
        uniform vec3 horizonColor;
        uniform vec3 glowColor;
        uniform vec3 nadirColor;
        varying vec3 vWorldPos;

        float skyHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }

        float skyNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), f.x),
            mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        float skyFbm(vec2 p) {
          float v = 0.0;
          float a = 0.52;
          for (int i = 0; i < 4; i++) {
            v += a * skyNoise(p);
            p = p * 2.08 + vec2(13.7, 7.3);
            a *= 0.5;
          }
          return v;
        }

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
          float sunDot = max(1e-4, dot(viewDir, sunD));
          float horizMask = smoothstep(-0.24, 0.06, h) * (1.0 - smoothstep(0.55, 0.95, h));
          col += horizonColor * pow(sunDot, 4.0) * 0.44 * horizMask;
          col += glowColor * pow(sunDot, 22.0) * 0.62 * horizMask;
          float disc = smoothstep(0.9960, 0.9982, sunDot);
          col = mix(col, glowColor * 1.48 + vec3(0.24, 0.16, 0.06), disc);

          vec3 tangentCoord = viewDir - up * h;
          if (uUltra > 0.5) {
            // Ultra: volumetric multi-octave FBM twilight cloud deck with sunset rim-lit undersides
            vec3 refAxis = abs(up.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
            vec3 skyT = normalize(cross(refAxis, up));
            vec3 skyB = normalize(cross(up, skyT));
            float projScale = 1.0 / (max(h, 0.06) + 0.22);
            vec2 cloudUv = vec2(dot(tangentCoord, skyT), dot(tangentCoord, skyB)) * projScale * 1.45;
            float nMain = skyFbm(cloudUv);
            float nDetail = skyFbm(cloudUv * 2.4 + vec2(4.1, -2.8));
            float density = smoothstep(0.42, 0.78, nMain * 0.72 + nDetail * 0.28);
            float altMask = smoothstep(0.02, 0.15, h) * (1.0 - smoothstep(0.50, 0.88, h));
            float cloudMask = density * altMask;

            // Sunlit coral-gold cloud belly vs deep cool indigo-slate cloud tops
            float rimLight = smoothstep(0.32, 0.74, nDetail) * pow(sunDot, 1.8);
            vec3 cloudDark = mix(zenithColor * 1.35, midColor * 0.95, 0.5);
            vec3 cloudWarm = mix(horizonColor * 1.15, glowColor * 1.25, rimLight);
            vec3 cloudCol = mix(cloudDark, cloudWarm, clamp(pow(sunDot, 1.6) * 0.85 + rimLight * 0.45, 0.0, 1.0));
            col = mix(col, cloudCol, cloudMask * 0.58);

            // Subtle crisp early-dusk stars near deep cobalt zenith
            if (h > 0.34) {
              vec2 starCell = floor(cloudUv * 54.0);
              float sVal = skyHash(starCell);
              if (sVal > 0.992) {
                float starBright = smoothstep(0.34, 0.72, h) * (1.0 - cloudMask) * ((sVal - 0.992) / 0.008);
                col += vec3(0.88, 0.92, 1.0) * starBright * 0.55;
              }
            }
          } else {
            // Classic: Subtle layered dusk cloud bands catching warm apricot underside rim
            float wave = sin(tangentCoord.x * 11.0 + tangentCoord.z * 7.0) *
                         cos(tangentCoord.z * 9.0 - tangentCoord.y * 8.0);
            float cloudBand = smoothstep(0.08, 0.58, wave) *
                              smoothstep(-0.02, 0.12, h) *
                              (1.0 - smoothstep(0.28, 0.68, h));
            vec3 cloudTint = mix(midColor * 1.18, glowColor * 1.05, pow(sunDot, 2.5));
            col = mix(col, cloudTint, cloudBand * 0.28);
          }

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

  getGraphicsQuality(): GraphicsQuality {
    return this.graphicsQuality;
  }

  getSunDir(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this._sunDir);
  }

  setGraphicsQuality(quality: GraphicsQuality): void {
    if (this.graphicsQuality === quality) return;
    this.graphicsQuality = quality;
    const isUltra = quality === 'ultra';

    // 1. Custom twilight-matched PMREM IBL for Ultra vs classic RoomEnvironment
    if (isUltra) {
      if (!this.ultraEnvTex) {
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        const env = createTwilightEnvScene();
        const envRT = pmrem.fromScene(env.scene, 0.02);
        this.ultraEnvTex = envRT.texture;
        env.dispose();
        pmrem.dispose();
      }
      this.scene.environment = this.ultraEnvTex;
      if ('environmentIntensity' in this.scene) {
        this.scene.environmentIntensity = 0.88;
      }
      // Lift cool twilight shadow fill so shadowed brick/concrete walls retain rich form (no crushed #050505 blacks)
      this.hemiLight.color.setHex(0x6c8ec4);
      this.hemiLight.groundColor.setHex(0x3a2b22);
      this.hemiLight.intensity = 0.94;
      this.sunLight.intensity = 2.95;
      // Subtle warm-amber PNW dusk aerial haze separating foreground props from distant horizon buildings
      this.scene.fog = new THREE.FogExp2(0x7c5550, 0.0040);
    } else {
      this.scene.environment = this.classicEnvTex;
      if ('environmentIntensity' in this.scene) {
        this.scene.environmentIntensity = 0.44;
      }
      this.hemiLight.color.setHex(0x52749e);
      this.hemiLight.groundColor.setHex(0x1a1e2e);
      this.hemiLight.intensity = 0.72;
      this.sunLight.intensity = 2.65;
      this.scene.fog = new THREE.FogExp2(0x3a4a66, 0.0028);
    }

    // 2. Crisp 2048x2048 shadow map in Ultra vs 1024x1024 in Classic
    const targetShadowSize = isUltra ? 2048 : 1024;
    if (this.sunLight.shadow.mapSize.x !== targetShadowSize) {
      this.sunLight.shadow.mapSize.set(targetShadowSize, targetShadowSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }
    this.sunLight.shadow.bias = isUltra ? -0.00032 : -0.0005;
    this.sunLight.shadow.normalBias = isUltra ? 0.025 : 0.04;
    this.renderer.shadowMap.needsUpdate = true;

    // 3. Sky shader volumetric clouds + zenith stars
    this.skyUniforms.uUltra.value = isUltra ? 1.0 : 0.0;

    // 4. Refined bloom & cleaner Ultra post-processing
    this.bloomPass.strength = isUltra ? 0.28 : 0.34;
    this.bloomPass.radius = isUltra ? 0.52 : 0.46;
    this.bloomPass.threshold = isUltra ? 0.94 : 0.98;
    this.colorGradePass.setUltra(isUltra);

    // 5. Desktop 4x MSAA in Ultra only (Classic stays lightweight at samples = 0)
    const targetSamples = !this.isMobile && isUltra ? 4 : 0;
    if (this.composer.renderTarget1.samples !== targetSamples) {
      const w = window.innerWidth;
      const h = Math.max(1, window.innerHeight);
      const dpr = computeCappedPixelRatio(w, h, this.isMobile, quality);
      const rt = new THREE.WebGLRenderTarget(
        Math.max(1, Math.floor(w * dpr)),
        Math.max(1, Math.floor(h * dpr)),
        { samples: targetSamples, type: THREE.HalfFloatType },
      );
      this.composer.reset(rt);
    }

    // 6. Higher DPR cap for crisp Ultra rendering
    this.handleResize();
  }

  getPerformanceTier(): PerformanceTier {
    return this.perfTier;
  }

  setPerformanceTier(tier: PerformanceTier): void {
    if (this.perfTier === tier) return;
    this.perfTier = tier;
    this.bloomPass.enabled = tier !== 'low';
  }

  /** Keep directional shadow frustum centered around the player truck with a low raking golden-hour angle. */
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
    const dpr = computeCappedPixelRatio(w, h, this.isMobile, this.graphicsQuality);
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
