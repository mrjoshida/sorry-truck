import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { ColorGradePass } from '@sorry-truck/shared/render/ColorGradePass';
import { initSharedAssetLoader } from '@sorry-truck/shared/assets/AssetLoader';
import type { GraphicsQuality } from '@sorry-truck/shared/core/GraphicsQuality';
import { BIOME_PALETTES, type RoadSample } from '../world/HighwaySpline';

export const HOG_FILTER_MODES = [
  'DUSK',
  'VHS',
  'NOIR',
  'CLEAN',
  'COMIC',
  'FLIR',
  'CRT',
  'DASHCAM',
] as const;

export class HogRashRenderer {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly outputPass: OutputPass;
  private readonly colorGradePass: ColorGradePass;
  private readonly fog: THREE.FogExp2;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly chaseFillLight: THREE.DirectionalLight;
  private readonly headlight: THREE.PointLight;
  private readonly envRT: THREE.WebGLRenderTarget;
  private lastSceneCalls = 0;
  private lastSceneTriangles = 0;
  private readonly skyUniforms: {
    uTop: { value: THREE.Color };
    uHorizon: { value: THREE.Color };
    uSunColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
  };
  private readonly skyMesh: THREE.Mesh;
  private quality: GraphicsQuality = 'classic';
  private filterMode = 0;
  private readonly tmpA = new THREE.Color();
  private readonly tmpB = new THREE.Color();
  private readonly tmpC = new THREE.Color();

  constructor(canvas: HTMLCanvasElement, initialQuality: GraphicsQuality) {
    this.quality = initialQuality;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.info.autoReset = false;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, initialQuality === 'ultra' ? 2.0 : 1.5));

    initSharedAssetLoader(this.renderer);

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.36;
    pmrem.dispose();
    this.fog = new THREE.FogExp2('#1d2740', 0.0046);
    this.scene.fog = this.fog;

    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(60, w / h, 0.2, 650);

    // Dynamic biome sky dome with dusk sun disc
    this.skyUniforms = {
      uTop: { value: new THREE.Color('#101830') },
      uHorizon: { value: new THREE.Color('#e07a3d') },
      uSunColor: { value: new THREE.Color('#ffbe6b') },
      uSunDir: { value: new THREE.Vector3(0.22, 0.16, -0.96).normalize() },
    };
    const skyGeom = new THREE.SphereGeometry(520, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.skyUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uTop;
        uniform vec3 uHorizon;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y * 1.15, 0.0, 1.0);
          vec3 col = mix(uHorizon, uTop, pow(max(0.0, h), 0.58));
          float glowBand = pow(max(0.0, 1.0 - abs(d.y)), 6.0);
          col += uHorizon * glowBand * 0.28;
          float sunDot = max(0.0, dot(d, normalize(uSunDir)));
          col += uSunColor * (pow(sunDot, 220.0) * 1.85 + pow(sunDot, 16.0) * 0.32);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(skyGeom, skyMat);
    this.scene.add(this.skyMesh);

    // Three-point outdoor lighting tuned for golden-hour contrast without skull/chrome blowout
    this.hemiLight = new THREE.HemisphereLight('#7a9ad4', '#382e26', 1.05);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight('#ffb870', 2.05);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 5;
    this.keyLight.shadow.camera.far = 140;
    const sc = 36;
    this.keyLight.shadow.camera.left = -sc;
    this.keyLight.shadow.camera.right = sc;
    this.keyLight.shadow.camera.top = sc;
    this.keyLight.shadow.camera.bottom = -sc;
    this.keyLight.shadow.bias = -0.0005;
    this.scene.add(this.keyLight, this.keyLight.target);

    // Subtle cool chase-side fill keeps dark leather readable without washing out shadows
    this.chaseFillLight = new THREE.DirectionalLight('#8cb4ee', 0.62);
    this.scene.add(this.chaseFillLight, this.chaseFillLight.target);

    this.headlight = new THREE.PointLight('#ffdfaa', 6.5, 28, 1.8);
    this.scene.add(this.headlight);

    // Post-processing composer (RenderPass -> NaN-safe Bloom -> OutputPass -> ColorGradePass)
    this.composer = new EffectComposer(this.renderer);
    const renderPass = new RenderPass(this.scene, this.camera);
    const origRender = renderPass.render.bind(renderPass);
    renderPass.render = (r, wb, rb, dt, maskActive) => {
      r.info.reset();
      origRender(r, wb, rb, dt, maskActive);
      this.lastSceneCalls = r.info.render.calls;
      this.lastSceneTriangles = r.info.render.triangles;
    };
    this.composer.addPass(renderPass);
    const halfW = Math.max(1, Math.floor(w * 0.5));
    const halfH = Math.max(1, Math.floor(h * 0.5));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(halfW, halfH), 0.14, 0.28, 1.08);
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
    this.bloomPass.enabled = initialQuality === 'ultra';
    this.composer.addPass(this.bloomPass);
    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);
    this.colorGradePass = new ColorGradePass();
    this.colorGradePass.setUltra(initialQuality === 'ultra');
    this.colorGradePass.setResolution(w, h);
    this.composer.addPass(this.colorGradePass);

    this.resize(w, h);
  }

  setQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    const dpr = Math.min(window.devicePixelRatio || 1, quality === 'ultra' ? 2.0 : 1.5);
    this.renderer.setPixelRatio(dpr);
    this.bloomPass.enabled = quality === 'ultra';
    this.colorGradePass.setUltra(quality === 'ultra');
    this.resize(window.innerWidth, window.innerHeight);
  }

  getQuality(): GraphicsQuality {
    return this.quality;
  }

  setFilterMode(mode: number): void {
    this.filterMode = ((Math.floor(mode) % HOG_FILTER_MODES.length) + HOG_FILTER_MODES.length) % HOG_FILTER_MODES.length;
    this.colorGradePass.setFilterMode(this.filterMode);
  }

  getFilterMode(): number {
    return this.filterMode;
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
    this.colorGradePass.setResolution(w, h);
  }

  applyBiomeAtmosphere(sample: RoadSample, playerWorld: THREE.Vector3): void {
    const a = BIOME_PALETTES[sample.biome];
    const b = BIOME_PALETTES[sample.nextBiome];
    const t = sample.biomeBlend;

    this.skyUniforms.uTop.value.copy(this.tmpA.set(a.skyTop).lerp(this.tmpB.set(b.skyTop), t));
    this.skyUniforms.uHorizon.value.copy(this.tmpA.set(a.skyHorizon).lerp(this.tmpB.set(b.skyHorizon), t));
    this.skyUniforms.uSunColor.value.copy(this.tmpA.set(a.sunColor).lerp(this.tmpB.set(b.sunColor), t));
    this.skyUniforms.uSunDir.value.set(0.18, a.sunElev * (1 - t) + b.sunElev * t, -0.96).normalize();

    this.tmpC.set(a.fogColor).lerp(this.tmpB.set(b.fogColor), t);
    this.fog.color.copy(this.tmpC);
    this.fog.density = a.fogDensity * (1 - t) + b.fogDensity * t;

    this.hemiLight.color.copy(this.tmpA.set(a.hemiSky).lerp(this.tmpB.set(b.hemiSky), t));
    this.hemiLight.groundColor.copy(this.tmpA.set(a.hemiGround).lerp(this.tmpB.set(b.hemiGround), t));
    this.hemiLight.intensity = 1.05;
    this.keyLight.color.copy(this.tmpA.set(a.keyColor).lerp(this.tmpB.set(b.keyColor), t));
    this.keyLight.intensity = (a.keyIntensity * (1 - t) + b.keyIntensity * t) * 0.85;

    this.skyMesh.position.copy(playerWorld);
    this.keyLight.position.set(playerWorld.x + 28, playerWorld.y + 34, playerWorld.z - 22);
    this.keyLight.target.position.set(playerWorld.x, playerWorld.y, playerWorld.z - 16);
    this.chaseFillLight.position.set(playerWorld.x - 16, playerWorld.y + 18, playerWorld.z + 24);
    this.chaseFillLight.target.position.set(playerWorld.x, playerWorld.y + 1.0, playerWorld.z);
    this.headlight.position.set(playerWorld.x, playerWorld.y + 1.5, playerWorld.z - 4.2);

    this.colorGradePass.setWeather(
      0,
      a.fogFactor * (1 - t) + b.fogFactor * t,
      a.nightFactor * (1 - t) + b.nightFactor * t,
    );
  }

  render(timeSec: number, speed01: number, impact01: number, busted01: number): void {
    this.colorGradePass.updateState(timeSec, speed01, impact01, busted01, this.filterMode);
    this.composer.render();
  }

  getDrawStats(): { drawCalls: number; triangles: number } {
    return {
      drawCalls: this.lastSceneCalls,
      triangles: this.lastSceneTriangles,
    };
  }

  dispose(): void {
    this.envRT.dispose();
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    this.bloomPass.dispose();
    this.outputPass.dispose();
    this.colorGradePass.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
