import * as THREE from 'three';
import type { GraphicsQuality } from '@sorry-truck/shared/core/GraphicsQuality';
import { HARBOR_LAT, HARBOR_LON, HARBOR_WATER_ANGLE as BASE_HARBOR_WATER_ANGLE } from './PlanetBuilder';
import { PLANET_RADIUS } from './PlanetMath';

// Derived from PlanetBuilder Harbor Bay constants: covers the painted water (0.19) plus
// the blocky shoreline band (up to 0.258) with organic coastal sand, surf foam, and calm dusk water.
const HARBOR_CAP_ANGLE = BASE_HARBOR_WATER_ANGLE + 0.068;

const HARBOR_CENTER = new THREE.Vector3(
  Math.cos(HARBOR_LAT) * Math.cos(HARBOR_LON),
  Math.sin(HARBOR_LAT),
  Math.cos(HARBOR_LAT) * Math.sin(HARBOR_LON),
).normalize();

/**
 * Rebuilt procedural PNW twilight Harbor Bay water & wet-shoreline shader.
 * Rendered in ULTRA graphics mode:
 * - Multi-directional rolling swells + wind capillary chop with strong normal relief
 * - Rich deep emerald-indigo wave troughs vs warm golden-amber sunset wave crests
 * - Dancing sun-path specular glitter + subtle harbor waterfront reflection shimmer
 * - Crisp infinite-resolution wet coastal sand + organic lacy lapping surf foam
 *   covering the low-res equirectangular shoreline pixels cleanly.
 */
export class HarborWater {
  readonly mesh: THREE.Mesh;
  private readonly uniforms: {
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uHarborCenter: { value: THREE.Vector3 };
    uCapAngle: { value: number };
  };

  constructor(scene: THREE.Scene) {
    const capGeo = new THREE.SphereGeometry(
      PLANET_RADIUS + 0.055,
      80,
      40,
      0,
      Math.PI * 2,
      0,
      HARBOR_CAP_ANGLE,
    );
    const alignQuat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      HARBOR_CENTER,
    );
    capGeo.applyQuaternion(alignQuat);

    this.uniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.32, 0.46, -0.83).normalize() },
      uHarborCenter: { value: HARBOR_CENTER.clone() },
      uCapAngle: { value: HARBOR_CAP_ANGLE },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -3,
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        varying vec3 vNormalDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalDir = normalize(wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uHarborCenter;
        uniform float uCapAngle;

        varying vec3 vWorldPos;
        varying vec3 vNormalDir;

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
          float v = 0.0;
          float a = 0.5;
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          for (int i = 0; i < 4; i++) {
            v += a * vnoise(p);
            p = rot * p * 2.04 + vec2(11.3, 7.1);
            a *= 0.5;
          }
          return v;
        }

        // Smooth rolling PNW harbor swells + gentle wind ripples (no high-freq TV-static aliasing!)
        float waveHeight(vec2 p, float t) {
          float w = 0.0;
          // 3 broad, slow directional swells
          w += sin(dot(p, vec2(1.15, 0.58)) + t * 1.05) * 0.36;
          w += sin(dot(p, vec2(-0.76, 1.24)) - t * 0.88) * 0.28;
          w += sin(dot(p, vec2(0.38, -1.42)) + t * 1.22) * 0.16;
          // Two smooth scrolling FBM octaves for organic liquid surface
          w += (fbm(p * 0.65 + vec2(t * 0.20, -t * 0.14)) - 0.5) * 0.44;
          w += (vnoise(p * 1.75 - vec2(t * 0.34, t * 0.22)) - 0.5) * 0.18;
          return w;
        }

        void main() {
          vec3 N = normalize(vNormalDir);
          float cosAng = clamp(dot(N, uHarborCenter), -1.0, 1.0);
          float ang = acos(cosAng);
          float cap01 = clamp(ang / uCapAngle, 0.0, 1.0);
          if (cap01 >= 0.996) discard;

          // Constant tangent basis anchored at uHarborCenter so rel = vWorldPos - center*R
          // gives true planar meter coordinates across the entire curved bay (never dot(N,T)=0!)
          vec3 refAxis = abs(uHarborCenter.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
          vec3 T0 = normalize(cross(refAxis, uHarborCenter));
          vec3 B0 = normalize(cross(uHarborCenter, T0));
          // Project T0/B0 onto the local surface tangent plane for normal perturbation
          vec3 projT = T0 - N * dot(T0, N);
          vec3 T = length(projT) > 1e-5 ? normalize(projT) : T0;
          vec3 B = normalize(cross(N, T));

          // True local coordinates in meters from the center of Harbor Bay (3x lower freq to prevent aliasing)
          vec3 rel = vWorldPos - uHarborCenter * 110.0;
          vec2 uvM = vec2(dot(rel, T0), dot(rel, B0)) * 0.24;

          // Strong 2-octave organic shoreline warp so the bay reads as a natural cove, never a compass circle
          float coastWarp = (fbm(uvM * 0.32 + vec2(3.4, -2.1)) - 0.5) * 0.13
                          + (vnoise(uvM * 0.78 - vec2(1.2, 4.7)) - 0.5) * 0.045;
          float waterEdge = 0.72 + coastWarp;
          // 0 at deep center, 1 at waterline
          float water01 = clamp(cap01 / max(0.2, waterEdge), 0.0, 1.0);

          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(uSunDir);
          float viewNdotV = clamp(dot(N, V), 0.0, 1.0);
          vec3 halfRaw = L + V;
          vec3 H = length(halfRaw) > 1e-5 ? normalize(halfRaw) : N;

          // --- NATURAL PNW WET PEBBLE & MOSSY SHORE (covers low-res equirectangular shoreline stripes) ---
          float sandGrain = fbm(uvM * 4.5);
          float mossPatch = smoothstep(0.45, 0.78, fbm(uvM * 1.4 + vec2(5.2, -3.1)));
          vec3 dryShore = mix(vec3(0.24, 0.20, 0.15), vec3(0.16, 0.21, 0.13), mossPatch * 0.55)
                        * (0.86 + 0.24 * sandGrain);
          vec3 wetSand = vec3(0.10, 0.09, 0.08) * (0.85 + 0.24 * sandGrain);
          float wetnessBand = 1.0 - smoothstep(waterEdge - 0.015, waterEdge + 0.07, cap01);
          vec3 beachCol = mix(dryShore, wetSand, wetnessBand);
          float beachNdotL = max(0.28, dot(N, L) * 0.5 + 0.5);
          beachCol *= beachNdotL;
          float beachSpec = pow(max(1e-4, dot(N, H)), 36.0) * wetnessBand * 0.22;
          beachCol += vec3(0.92, 0.56, 0.28) * beachSpec;

          // --- MOODY PNW DUSK HARBOR WATER (grazing-angle AA prevents specular confetti!) ---
          float eps = 0.12;
          float hC = waveHeight(uvM, uTime);
          float hX = waveHeight(uvM + vec2(eps, 0.0), uTime);
          float hY = waveHeight(uvM + vec2(0.0, eps), uTime);
          vec2 grad = vec2(hX - hC, hY - hC) / eps;

          // Grazing-angle attenuation (Toksvig-style AA) keeps distant waves silky & flicker-free
          float grazingAA = smoothstep(0.06, 0.44, viewNdotV);
          float waveStrength = mix(0.16, 0.05, smoothstep(0.70, 0.98, water01)) * (0.28 + 0.72 * grazingAA);
          vec3 rippleN = normalize(N - (T * grad.x + B * grad.y) * waveStrength);

          // Physically balanced Fresnel so water mirrors the moody dusk sky naturally
          float NdotV = clamp(dot(rippleN, V), 0.0, 1.0);
          float fresnel = clamp(0.05 + 0.72 * pow(max(1e-4, 1.0 - NdotV), 3.4), 0.05, 0.78);

          // Dusk sky reflection gradient matched to SceneRenderer (deep slate-navy -> warm apricot horizon)
          vec3 R = reflect(-V, rippleN);
          float rUp = clamp(dot(R, N), -0.1, 1.0);
          vec3 skyHorizon = vec3(0.74, 0.39, 0.22);
          vec3 skyMid = vec3(0.13, 0.22, 0.34);
          vec3 skyZenith = vec3(0.04, 0.07, 0.15);
          vec3 skyRefl = mix(skyHorizon, skyMid, smoothstep(-0.02, 0.22, rUp));
          skyRefl = mix(skyRefl, skyZenith, smoothstep(0.16, 0.62, rUp));

          // Moody PNW dusk slate-teal water body (no tropical swimming-pool cyan!)
          vec3 deepCol = vec3(0.032, 0.075, 0.115);   // #08131d
          vec3 midCol = vec3(0.055, 0.125, 0.165);    // #0e202a
          vec3 shallowCol = vec3(0.095, 0.185, 0.205); // #182f34
          float depthT = smoothstep(0.20, 0.85, water01);
          vec3 waterBody = mix(deepCol, midCol, smoothstep(0.0, 0.65, depthT));
          waterBody = mix(waterBody, shallowCol, smoothstep(0.62, 0.98, water01));

          vec3 waterCol = mix(waterBody, skyRefl, fresnel);

          // Silky golden sunset reflection ribbon (broadened slightly at grazing angles to prevent aliasing)
          float specPower = mix(28.0, 120.0, grazingAA);
          float specBroad = pow(max(1e-4, dot(rippleN, H)), 24.0) * 0.30;
          float specGlint = pow(max(1e-4, dot(rippleN, H)), specPower) * (0.72 + 0.95 * grazingAA);
          vec3 sunTint = vec3(0.98, 0.66, 0.36);
          waterCol += sunTint * (specBroad + specGlint);

          // Subtle, broken-up shoreline surf wisps (never a bright uniform white ring)
          float foamNoise = fbm(uvM * 3.2 + vec2(uTime * 0.14, -uTime * 0.10));
          float swashPhase = (1.0 - water01) * 24.0 - uTime * 1.45 + foamNoise * 4.5;
          float lapCrest = smoothstep(0.72, 0.96, sin(swashPhase)) * smoothstep(0.82, 0.97, water01) * smoothstep(0.42, 0.78, foamNoise);
          float shoreEdgeFoam = smoothstep(0.955, 0.995, water01) * smoothstep(0.45, 0.82, foamNoise);
          float foam = clamp(max(lapCrest * 0.36, shoreEdgeFoam * 0.48), 0.0, 0.52);
          vec3 foamCol = vec3(0.74, 0.71, 0.68);
          waterCol = mix(waterCol, foamCol, foam);

          // Blend seamlessly from water into wet coastal shore
          float isWater = 1.0 - smoothstep(waterEdge - 0.024, waterEdge + 0.016, cap01);
          vec3 finalCol = mix(beachCol, waterCol, isWater);

          // Organic noisy outer feather so shore melts invisibly into surrounding grass/earth
          float outerNoise = (fbm(uvM * 1.6 - vec2(2.3, 1.9)) - 0.5) * 0.09;
          float outerAlpha = 1.0 - smoothstep(0.78 + outerNoise, 0.97 + outerNoise, cap01);
          gl_FragColor = vec4(finalCol, clamp(outerAlpha, 0.0, 1.0));
        }
      `,
    });

    this.mesh = new THREE.Mesh(capGeo, mat);
    this.mesh.name = 'UltraHarborWater';
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  setVisible(visible: boolean): void {
    this.mesh.visible = visible;
  }

  setGraphicsQuality(quality: GraphicsQuality): void {
    this.mesh.visible = quality === 'ultra';
  }

  update(timeSec: number, sunDir?: THREE.Vector3): void {
    if (!this.mesh.visible) return;
    this.uniforms.uTime.value = timeSec;
    if (sunDir) {
      this.uniforms.uSunDir.value.copy(sunDir).normalize();
    }
  }
}
