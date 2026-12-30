import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import type { GraphicsQuality } from '@sorry-truck/shared/core/GraphicsQuality';
import { PLANET_RADIUS, parallelTransportForward } from '../world/PlanetMath';

const WET_PUDDLE_SHADER = {
  name: 'WetRoadReflectorShader',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uOpacity: { value: 0.30 },
    uUltra: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vRefUv;
    varying vec2 vLocalUv;
    varying vec3 vWorldPos;

    void main() {
      vLocalUv = uv;
      vRefUv = textureMatrix * vec4(position, 1.0);
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 color;
    uniform sampler2D tDiffuse;
    uniform float uOpacity;
    uniform float uUltra;
    varying vec4 vRefUv;
    varying vec2 vLocalUv;
    varying vec3 vWorldPos;

    float hash21(vec2 p) {
      p = fract(p * vec2(127.1, 311.7));
      p += dot(p, p + 34.5);
      return fract(p.x * p.y);
    }

    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }

    float fbm(vec2 p) {
      return vnoise(p) * 0.65 + vnoise(p * 2.15 + vec2(7.3, 1.9)) * 0.35;
    }

    void main() {
      vec2 centered = (vLocalUv - 0.5) * 2.0;
      float dist = length(centered);
      float edgeFade = 1.0 - smoothstep(0.28, 0.94, dist);
      if (edgeFade <= 0.005) discard;

      vec2 pCoord = vWorldPos.xz * 0.095 + vec2(vWorldPos.y * 0.055, -vWorldPos.y * 0.045);
      float n = fbm(pCoord);
      // In Ultra mode use crisp localized rain puddles over genuinely matte dry tarmac (no uniform plastic sheen!)
      float grain = uUltra > 0.5 ? (vnoise(pCoord * 6.5) - 0.5) * 0.14 : 0.0;
      float puddleMask = smoothstep(mix(0.42, 0.50, uUltra), mix(0.72, 0.78, uUltra), n + grain);
      float dampBase = mix(0.07, 0.022, uUltra);

      vec2 ripple = vec2(
        sin(vLocalUv.y * 44.0 + vWorldPos.x * 0.45) * 0.0032,
        cos(vLocalUv.x * 38.0 + vWorldPos.z * 0.45) * 0.0022
      ) * puddleMask * mix(1.0, 0.62, uUltra);
      vec4 projUv = vRefUv;
      projUv.xy += ripple * projUv.w;
      vec3 refl = texture2DProj(tDiffuse, projUv).rgb;

      vec3 viewDir = normalize(cameraPosition - vWorldPos);
      vec3 surfNorm = normalize(vWorldPos);
      float ndv = clamp(dot(viewDir, surfNorm), 0.0, 1.0);
      float fresnel = pow(max(1e-4, 1.0 - ndv), mix(2.4, 3.0, uUltra));
      float wetness = mix(dampBase, 1.0, puddleMask);
      float maxAlpha = mix(0.48, 0.54, uUltra);
      float alpha = clamp(edgeFade * wetness * (uOpacity * 0.68 + uOpacity * fresnel * mix(1.1, 1.62, uUltra)), 0.0, maxAlpha);
      if (alpha <= 0.008) discard;

      vec3 col = mix(refl * color * 1.25, refl * mix(1.15, 1.32, uUltra), mix(0.52, 0.70, uUltra));
      gl_FragColor = vec4(clamp(col, 0.0, 6.0), alpha);
    }
  `,
};

/**
 * Tangent-aligned planar wet-road reflector riding under/ahead of the player truck.
 * Optimized for smooth 60fps: 256px desktop / 192px mobile render target, 30Hz alternating
 * mirror updates (reuses previous frame on odd frames), and hooks to hide tiny clutter during reflection.
 */
export class PlanarRoadReflector {
  readonly mesh: Reflector;
  private readonly _mat4 = new THREE.Matrix4();
  private readonly _up = new THREE.Vector3();
  private readonly _fwd = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _pos = new THREE.Vector3();
  private shouldRenderThisFrame = true;
  private hasRenderedOnce = false;
  private readonly isMobile: boolean;
  private quality: GraphicsQuality = 'classic';

  constructor(
    scene: THREE.Scene,
    isMobile: boolean,
    onBeforeReflect?: () => void,
    onAfterReflect?: () => void,
  ) {
    this.isMobile = isMobile;
    const size = isMobile ? 192 : 256;
    const geo = new THREE.PlaneGeometry(24, 34);
    this.mesh = new Reflector(geo, {
      clipBias: 0.004,
      textureWidth: size,
      textureHeight: size,
      color: 0x6f8091,
      multisample: 0,
      shader: WET_PUDDLE_SHADER,
    });
    this.mesh.name = 'WetRoadPlanarReflector';
    this.mesh.renderOrder = 1;
    const mat = this.mesh.material as THREE.ShaderMaterial;
    mat.transparent = true;
    mat.depthWrite = false;
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -2;
    mat.polygonOffsetUnits = -2;

    // Wrap Reflector's internal offscreen mirror pass to throttle to 30Hz and hide tiny clutter
    const origBeforeRender = this.mesh.onBeforeRender.bind(this.mesh);
    this.mesh.onBeforeRender = (renderer, scn, camera, geometry, material, group) => {
      if (!this.shouldRenderThisFrame && this.hasRenderedOnce) {
        return;
      }
      onBeforeReflect?.();
      origBeforeRender(renderer, scn, camera, geometry, material, group);
      onAfterReflect?.();
      this.hasRenderedOnce = true;
    };

    scene.add(this.mesh);
  }

  setGraphicsQuality(quality: GraphicsQuality): void {
    if (this.quality === quality) return;
    this.quality = quality;
    const isUltra = quality === 'ultra';
    const targetSize = isUltra ? (this.isMobile ? 256 : 512) : (this.isMobile ? 192 : 256);
    const rt = this.mesh.getRenderTarget();
    if (rt && (rt.width !== targetSize || rt.height !== targetSize)) {
      rt.setSize(targetSize, targetSize);
    }
    const mat = this.mesh.material as THREE.ShaderMaterial;
    if (mat.uniforms.uUltra) mat.uniforms.uUltra.value = isUltra ? 1.0 : 0.0;
    if (mat.uniforms.uOpacity) mat.uniforms.uOpacity.value = isUltra ? 0.42 : 0.30;
    this.hasRenderedOnce = false;
  }

  /** Align reflector plane tangent to the R=110m sphere and toggle whether this frame re-renders the mirror texture. */
  update(truckPos: THREE.Vector3, truckForward: THREE.Vector3, allowReflectRender = true): void {
    this.shouldRenderThisFrame = allowReflectRender;
    this._up.copy(truckPos).normalize();
    this._fwd.copy(parallelTransportForward(truckForward, this._up));
    this._right.crossVectors(this._fwd, this._up).normalize();

    this._pos
      .copy(truckPos)
      .addScaledVector(this._fwd, 5.5)
      .normalize()
      .multiplyScalar(PLANET_RADIUS + 0.055);
    this._up.copy(this._pos).normalize();
    this._fwd.copy(parallelTransportForward(this._fwd, this._up));
    this._right.crossVectors(this._fwd, this._up).normalize();

    this._mat4.makeBasis(this._right, this._fwd, this._up);
    this.mesh.position.copy(this._pos);
    this.mesh.quaternion.setFromRotationMatrix(this._mat4);
  }

  setVisible(visible: boolean): void {
    this.mesh.visible = visible;
  }

  isVisible(): boolean {
    return this.mesh.visible;
  }
}
