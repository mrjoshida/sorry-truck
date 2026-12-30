import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { GraphicsQuality } from '@sorry-truck/shared/core/GraphicsQuality';
import type { WeatherSnapshot } from '../core/WeatherDirector';
import { ColorGradePass } from '@sorry-truck/shared/render/ColorGradePass';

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
          vec3 zenith = vec3(0.04, 0.10, 0.28);
          vec3 mid = vec3(0.22, 0.44, 0.72);
          vec3 horizon = vec3(1.55, 0.72, 0.34);
          vec3 ground = vec3(0.07, 0.10, 0.18);
          vec3 col = h >= 0.0
            ? mix(mix(horizon, mid, smoothstep(0.0, 0.18, h)), zenith, smoothstep(0.16, 0.68, h))
            : mix(horizon * 0.66, ground, 1.0 - smoothstep(-0.35, 0.0, h));
          // Luminous golden sunset horizon ribbon
          vec3 sunDir = normalize(vec3(0.36, 0.24, -0.90));
          float sunDot = max(1e-4, dot(vDir, sunDir));
          col += vec3(4.1, 2.08, 0.94) * pow(sunDot, 12.0);
          // Cool twilight cyan-violet dusk bounce opposite the sun
          float oppDot = max(1e-4, dot(vDir, -sunDir));
          col += vec3(0.44, 0.78, 1.35) * pow(oppDot, 3.0) * 0.92;
          // Warm overhead highway sodium strip reflections for sweeping lacquer/chrome highlights
          float stripMask = smoothstep(0.58, 0.72, h) * (1.0 - smoothstep(0.74, 0.92, h));
          float stripAz = abs(vDir.x) + abs(vDir.z) > 1e-4 ? atan(vDir.z, vDir.x) : 0.0;
          float stripBand = smoothstep(0.35, 0.88, sin(stripAz * 6.0));
          col += vec3(2.0, 1.2, 0.66) * stripMask * stripBand * 0.95;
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
  readonly smaaPass: SMAAPass;
  readonly colorGradePass: ColorGradePass;
  readonly sunLight: THREE.DirectionalLight;
  readonly rimLight: THREE.DirectionalLight;
  readonly isMobile: boolean;

  private readonly _up = new THREE.Vector3(1, 0, 0);
  private readonly _tangent = new THREE.Vector3();
  private readonly _sunDir = new THREE.Vector3();
  private perfTier: PerformanceTier = 'high';
  private graphicsQuality: GraphicsQuality = 'classic';
  private weatherSnapshot: WeatherSnapshot | null = null;
  private readonly _baseFogColor = new THREE.Color(0x3a4a66);
  private readonly _baseZenith = new THREE.Color(0x141c36);
  private readonly _baseMid = new THREE.Color(0x2b4c6f);
  private readonly _baseHorizon = new THREE.Color(0xe67e4d);
  private readonly _baseGlow = new THREE.Color(0xf5b874);
  private readonly _baseNadir = new THREE.Color(0x1b2438);
  private readonly _fogMixColor = new THREE.Color(0x6b7f91);
  private readonly _stormFogColor = new THREE.Color(0x283548);
  private readonly _nightFogColor = new THREE.Color(0x1b1e3d);
  private readonly _stormZenith = new THREE.Color(0x0b1224);
  private readonly _nightZenith = new THREE.Color(0x08081e);
  private readonly _fogHorizon = new THREE.Color(0x7c8fa0);
  private readonly _stormHorizon = new THREE.Color(0x4b5c74);
  private readonly _nightHorizon = new THREE.Color(0x8a3a9c);
  private readonly _nightGlow = new THREE.Color(0x4ee6ff);
  private readonly _fogWork = new THREE.Color();
  private readonly _sunWork = new THREE.Color();
  private readonly _hemiWork = new THREE.Color();
  private readonly _rimWork = new THREE.Color();
  private readonly _nightRim = new THREE.Color(0xff4fd8);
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

    // 35mm Live cool twilight-cyan rim light opposite the warm sunset key (shadowless)
    this.rimLight = new THREE.DirectionalLight(0x6ec5ff, 0.0);
    this.rimLight.position.set(-80, 65, 130);
    this.rimLight.castShadow = false;
    this.rimLight.layers.enable(1);
    this.scene.add(this.rimLight);
    this.scene.add(this.rimLight.target);

    this.addSkyBackdrop();
    this.focusShadowsOn(new THREE.Vector3(110, 0, 0), true);

    // Post-processing: clean non-multisampled HalfFloatType targets (zero Metal MSAA resolve blackouts)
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
    // Sanitize non-finite / negative / runaway HalfFloat values before luminance & blur chain
    this.bloomPass.materialHighPassFilter.fragmentShader = /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform vec3 defaultColor;
      uniform float defaultOpacity;
      uniform float luminosityThreshold;
      uniform float smoothWidth;
      varying vec2 vUv;

      float safeHdr(float x) {
        return (x >= 0.0 && x <= 65000.0) ? clamp(x, 0.0, 12.0) : 0.0;
      }

      void main() {
        vec4 raw = texture2D(tDiffuse, vUv);
        vec3 safe = vec3(safeHdr(raw.r), safeHdr(raw.g), safeHdr(raw.b));
        float v = dot(safe, vec3(0.2126, 0.7152, 0.0722));
        vec4 outputColor = vec4(defaultColor.rgb, defaultOpacity);
        float alpha = smoothstep(luminosityThreshold, luminosityThreshold + smoothWidth, v);
        gl_FragColor = mix(outputColor, vec4(safe, 1.0), alpha);
      }
    `;
    this.bloomPass.materialHighPassFilter.needsUpdate = true;
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
    this.colorGradePass = new ColorGradePass();
    this.colorGradePass.setResolution(window.innerWidth * initDpr, window.innerHeight * initDpr);
    this.composer.addPass(this.colorGradePass);
    // Desktop 35mm Live anti-aliasing (safe post-process AA without MSAA ping-pong FBO hazards)
    this.smaaPass = new SMAAPass(
      Math.max(1, Math.floor(window.innerWidth * initDpr)),
      Math.max(1, Math.floor(window.innerHeight * initDpr)),
    );
    this.smaaPass.enabled = false;
    this.composer.addPass(this.smaaPass);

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

        float skyIgn(vec2 p) {
          return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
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
            float tGlowDown = 1.0 - smoothstep(-0.14, 0.0, h);
            float tNadir = 1.0 - smoothstep(-0.38, -0.08, h);
            col = mix(glowColor, horizonColor * 0.85, tGlowDown);
            col = mix(col, nadirColor, tNadir);
          }

          vec3 tangentCoord = viewDir - up * h;

          // Stylized glowing solar horizon halo + crisp Firewatch solar disc
          float sunDot = max(1e-4, dot(viewDir, sunD));
          float horizMask = smoothstep(-0.24, 0.06, h) * (1.0 - smoothstep(0.55, 0.95, h));
          col += horizonColor * pow(sunDot, 4.0) * 0.44 * horizMask;
          col += glowColor * pow(sunDot, 22.0) * 0.62 * horizMask;
          float disc = smoothstep(0.9960, 0.9982, sunDot);
          col = mix(col, glowColor * 1.48 + vec3(0.24, 0.16, 0.06), disc);

          // Opposite-horizon twilight lavender-rose glow band (Belt of Venus)
          vec3 sunHoriz = sunD - up * dot(sunD, up);
          float sunHorizLen = length(sunHoriz);
          vec3 antiSunDir = sunHorizLen > 1e-4 ? (-sunHoriz / sunHorizLen) : vec3(-1.0, 0.0, 0.0);
          float viewHorizLen = length(tangentCoord);
          vec3 viewHorizDir = viewHorizLen > 1e-4 ? (tangentCoord / viewHorizLen) : antiSunDir;
          float antiAz = max(1e-4, dot(viewHorizDir, antiSunDir) * 0.5 + 0.5);
          float antiFocus = pow(antiAz, 2.2);
          float beltElev = smoothstep(-0.02, 0.09, h) * (1.0 - smoothstep(0.14, 0.36, h));
          vec3 beltColor = mix(vec3(0.66, 0.43, 0.68), vec3(0.84, 0.48, 0.64), smoothstep(0.02, 0.14, h));
          float beltMix = antiFocus * beltElev * mix(0.28, 0.38, uUltra);
          col = mix(col, beltColor, beltMix);
          col += vec3(0.20, 0.10, 0.18) * antiFocus * beltElev * mix(0.32, 0.48, uUltra);

          if (uUltra > 0.5) {
            // 35mm Live: subtle golden crepuscular sun-rays fanning upward from the horizon disc
            vec3 refAxis = abs(up.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
            vec3 skyT = normalize(cross(refAxis, up));
            vec3 skyB = normalize(cross(up, skyT));
            float az = atan(dot(tangentCoord, skyB), dot(tangentCoord, skyT));
            float rayBand = 0.5 + 0.5 * sin(az * 14.0 + h * 1.5);
            float rayMask = pow(max(1e-4, sunDot), 3.0) * smoothstep(-0.02, 0.14, h) * (1.0 - smoothstep(0.26, 0.68, h));
            col += glowColor * rayBand * rayMask * 0.28;

            // Volumetric multi-layer FBM twilight clouds with backlit coral-gold rims
            float projScale = 1.0 / (max(h, 0.06) + 0.20);
            vec2 cloudUv = vec2(dot(tangentCoord, skyT), dot(tangentCoord, skyB)) * projScale * 1.55;
            float nMain = skyFbm(cloudUv);
            float nDetail = skyFbm(cloudUv * 2.5 + vec2(4.1, -2.8));
            float density = smoothstep(0.40, 0.76, nMain * 0.70 + nDetail * 0.30);
            float altMask = smoothstep(0.02, 0.14, h) * (1.0 - smoothstep(0.48, 0.86, h));
            float cloudMask = density * altMask;

            float rimLight = smoothstep(0.28, 0.72, nDetail) * pow(max(1e-4, sunDot), 1.6);
            vec3 cloudDark = mix(zenithColor * 1.32, midColor * 0.92, 0.5);
            vec3 cloudWarm = mix(horizonColor * 1.24, glowColor * 1.38, rimLight);
            vec3 cloudCol = mix(cloudDark, cloudWarm, clamp(pow(max(1e-4, sunDot), 1.5) * 0.90 + rimLight * 0.50, 0.0, 1.0));
            col = mix(col, cloudCol, cloudMask * 0.64);

            // Crisp pinpoint dusk stars hashed on 3D unit viewDir (never stretched across cloud UVs!)
            if (h > 0.26) {
              vec3 sCell = floor(viewDir * 190.0);
              float sVal = skyHash(sCell.xz + sCell.yy * 37.3);
              if (sVal > 0.991) {
                vec3 sCenter = (sCell + 0.5) / 190.0;
                float sDist = length(viewDir - normalize(sCenter)) * 190.0;
                float pinpoint = 1.0 - smoothstep(0.18, 0.52, sDist);
                float starBright = smoothstep(0.26, 0.68, h) * (1.0 - cloudMask) * pinpoint * ((sVal - 0.991) / 0.009);
                col += vec3(0.92, 0.95, 1.0) * starBright * 0.85;
              }
            }
          } else {
            // Classic: Subtle layered dusk cloud bands catching warm apricot underside rim
            float wave = sin(tangentCoord.x * 11.0 + tangentCoord.z * 7.0) *
                         cos(tangentCoord.z * 9.0 - tangentCoord.y * 8.0);
            float cloudBand = smoothstep(0.08, 0.58, wave) *
                              smoothstep(-0.02, 0.12, h) *
                              (1.0 - smoothstep(0.28, 0.68, h));
            vec3 cloudTint = mix(midColor * 1.18, glowColor * 1.05, pow(max(1e-4, sunDot), 2.5));
            col = mix(col, cloudTint, cloudBand * 0.28);
          }

          float skyDither = (skyIgn(gl_FragCoord.xy) - 0.5) * (0.85 / 255.0);
          col = max(col + skyDither, vec3(0.0));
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
        this.scene.environmentIntensity = 0.72;
      }
      // Balanced cool twilight fill vs grounded dark-earth bounce (rich shadows without washing out blue rig or pines)
      this.hemiLight.color.setHex(0x5c82bf);
      this.hemiLight.groundColor.setHex(0x221b1f);
      this.hemiLight.intensity = 0.82;
      this.sunLight.color.setHex(0xff9a4c);
      this.sunLight.intensity = 2.85;
      this.rimLight.color.setHex(0x66c2ff);
      this.rimLight.intensity = 0.78;
      // Subtle slate-plum dusk aerial haze separating foreground highway from misty skyline
      this.scene.fog = new THREE.FogExp2(0x5a4552, 0.0036);
    } else {
      this.scene.environment = this.classicEnvTex;
      if ('environmentIntensity' in this.scene) {
        this.scene.environmentIntensity = 0.44;
      }
      this.hemiLight.color.setHex(0x52749e);
      this.hemiLight.groundColor.setHex(0x1a1e2e);
      this.hemiLight.intensity = 0.72;
      this.sunLight.color.setHex(0xff9c54);
      this.sunLight.intensity = 2.65;
      this.rimLight.color.setHex(0x6ec5ff);
      this.rimLight.intensity = 0.0;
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

    // 4. Refined bloom & cleaner 35mm Live post-processing
    this.bloomPass.strength = isUltra ? 0.28 : 0.34;
    this.bloomPass.radius = isUltra ? 0.50 : 0.46;
    this.bloomPass.threshold = isUltra ? 0.96 : 0.98;
    this.colorGradePass.setUltra(isUltra);

    // 5. Desktop SMAA anti-aliasing in Ultra only (safe non-MSAA render targets everywhere)
    this.smaaPass.enabled = !this.isMobile && isUltra;

    // Preserve active dynamic weather tint/fog/intensity when toggling Classic <-> Ultra
    this.applyWeatherAtmosphere();

    // 6. Higher DPR cap for crisp 35mm Live rendering
    this.handleResize();
  }

  setWeatherAtmosphere(snapshot: WeatherSnapshot | null): void {
    this.weatherSnapshot = snapshot;
    this.applyWeatherAtmosphere();
  }

  private applyWeatherAtmosphere(): void {
    const isUltra = this.graphicsQuality === 'ultra';
    const baseFogHex = isUltra ? 0x5a4552 : 0x3a4a66;
    const baseFogDensity = isUltra ? 0.0036 : 0.0028;
    const baseSunHex = isUltra ? 0xff9a4c : 0xff9c54;
    const baseSunInt = isUltra ? 2.85 : 2.65;
    const baseHemiHex = isUltra ? 0x5c82bf : 0x52749e;
    const baseHemiInt = isUltra ? 0.82 : 0.72;
    const baseRimHex = isUltra ? 0x66c2ff : 0x6ec5ff;
    const baseRimInt = isUltra ? 0.78 : 0.0;

    const w = this.weatherSnapshot;
    const fog01 = w ? w.fog01 : 0;
    const rain01 = w ? w.rain01 : 0;
    const night01 = w ? w.night01 : 0;

    this._baseFogColor.setHex(baseFogHex);
    this._fogWork.copy(this._baseFogColor);
    if (fog01 > 0.001) this._fogWork.lerp(this._fogMixColor, Math.min(1, fog01 * 0.62));
    if (rain01 > 0.001) this._fogWork.lerp(this._stormFogColor, Math.min(1, rain01 * 0.45));
    if (night01 > 0.001) this._fogWork.lerp(this._nightFogColor, Math.min(1, night01 * 0.68));

    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this._fogWork);
      this.scene.fog.density = baseFogDensity * (w ? w.fogDensityScale : 1);
    }
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(this._fogWork);
    }

    this._sunWork.setHex(baseSunHex);
    if (rain01 > 0.001) this._sunWork.lerp(this._stormHorizon, rain01 * 0.35);
    if (night01 > 0.001) this._sunWork.lerp(this._nightHorizon, night01 * 0.48);
    this.sunLight.color.copy(this._sunWork);
    this.sunLight.intensity = baseSunInt * (w ? w.sunIntensityScale : 1);

    this._hemiWork.setHex(baseHemiHex);
    if (fog01 > 0.001) this._hemiWork.lerp(this._fogMixColor, fog01 * 0.35);
    if (night01 > 0.001) this._hemiWork.lerp(this._nightFogColor, night01 * 0.35);
    this.hemiLight.color.copy(this._hemiWork);
    this.hemiLight.intensity = baseHemiInt * (w ? w.hemiIntensityScale : 1);

    this._rimWork.setHex(baseRimHex);
    if (night01 > 0.001) this._rimWork.lerp(this._nightRim, night01 * 0.65);
    this.rimLight.color.copy(this._rimWork);
    this.rimLight.intensity = baseRimInt * (w ? w.rimIntensityScale : 1);

    this.skyUniforms.zenithColor.value.copy(this._baseZenith);
    this.skyUniforms.midColor.value.copy(this._baseMid);
    this.skyUniforms.horizonColor.value.copy(this._baseHorizon);
    this.skyUniforms.glowColor.value.copy(this._baseGlow);
    this.skyUniforms.nadirColor.value.copy(this._baseNadir);

    if (fog01 > 0.001) {
      this.skyUniforms.midColor.value.lerp(this._fogMixColor, fog01 * 0.55);
      this.skyUniforms.horizonColor.value.lerp(this._fogHorizon, fog01 * 0.62);
      this.skyUniforms.glowColor.value.lerp(this._fogHorizon, fog01 * 0.52);
    }
    if (rain01 > 0.001) {
      this.skyUniforms.zenithColor.value.lerp(this._stormZenith, rain01 * 0.55);
      this.skyUniforms.midColor.value.lerp(this._stormFogColor, rain01 * 0.48);
      this.skyUniforms.horizonColor.value.lerp(this._stormHorizon, rain01 * 0.52);
    }
    if (night01 > 0.001) {
      this.skyUniforms.zenithColor.value.lerp(this._nightZenith, night01 * 0.72);
      this.skyUniforms.midColor.value.lerp(this._nightFogColor, night01 * 0.58);
      this.skyUniforms.horizonColor.value.lerp(this._nightHorizon, night01 * 0.62);
      this.skyUniforms.glowColor.value.lerp(this._nightGlow, night01 * 0.42);
    }

    this.colorGradePass.setWeather(rain01, fog01, night01);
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
    this.rimLight.position
      .copy(targetPos)
      .addScaledVector(this._up, 38)
      .addScaledVector(this._tangent, -125);
    this.rimLight.target.position.copy(targetPos);
    this.rimLight.target.updateMatrixWorld();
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
    this.colorGradePass.setResolution(w * dpr, h * dpr);
    this.smaaPass.setSize(Math.max(1, Math.floor(w * dpr)), Math.max(1, Math.floor(h * dpr)));
  };

  dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.renderer.dispose();
  }
}
