import * as THREE from 'three';
import type { GraphicsQuality } from '../core/GraphicsQuality';
import { HARBOR_LAT, HARBOR_LON, HARBOR_WATER_ANGLE as BASE_HARBOR_WATER_ANGLE } from './PlanetBuilder';
import { PLANET_RADIUS } from './PlanetMath';

// Derived from PlanetBuilder Harbor Bay constants so the water dome stays aligned with the shoreline.
const HARBOR_WATER_ANGLE = BASE_HARBOR_WATER_ANGLE + 0.002; // slight feather overlap (~21.1m radius on R=110m sphere)

const HARBOR_CENTER = new THREE.Vector3(
  Math.cos(HARBOR_LAT) * Math.cos(HARBOR_LON),
  Math.sin(HARBOR_LAT),
  Math.cos(HARBOR_LAT) * Math.sin(HARBOR_LON),
).normalize();

/**
 * Spherical curved animated twilight water dome nestled over Harbor Bay.
 * Rendered in ULTRA graphics mode for realistic Fresnel sky reflections,
 * animated capillary + swell wave normals, sunset glitter path, and
 * soft depth-faded shoreline lapping foam (zero hard edge or z-fighting).
 */
export class HarborWater {
  readonly mesh: THREE.Mesh;
  private readonly uniforms: {
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uHarborCenter: { value: THREE.Vector3 };
    uWaterAngle: { value: number };
  };

  constructor(scene: THREE.Scene) {
    // Spherical cap geometry sitting slightly above PLANET_RADIUS (R + 0.085m)
    const capGeo = new THREE.SphereGeometry(
      PLANET_RADIUS + 0.085,
      48,
      24,
      0,
      Math.PI * 2,
      0,
      HARBOR_WATER_ANGLE,
    );
    // Align sphere north pole (+Y) onto HARBOR_CENTER
    const alignQuat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      HARBOR_CENTER,
    );
    capGeo.applyQuaternion(alignQuat);

    this.uniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.32, 0.46, -0.83).normalize() },
      uHarborCenter: { value: HARBOR_CENTER.clone() },
      uWaterAngle: { value: HARBOR_WATER_ANGLE },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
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
        uniform float uWaterAngle;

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

        float waveHeight(vec2 p, float t) {
          float w = 0.0;
          // Primary gentle harbor swell
          w += sin(p.x * 1.45 + p.y * 0.72 + t * 1.35) * 0.34;
          w += sin(p.x * -0.95 + p.y * 1.62 - t * 1.08) * 0.28;
          // Mid capillary chop
          w += (vnoise(p * 1.35 + vec2(t * 0.32, -t * 0.24)) - 0.5) * 0.42;
          // Fine surface shimmer ripples
          w += (vnoise(p * 3.6 - vec2(t * 0.55, t * 0.41)) - 0.5) * 0.22;
          return w;
        }

        void main() {
          vec3 N = normalize(vNormalDir);
          float cosAng = clamp(dot(N, uHarborCenter), -1.0, 1.0);
          float ang = acos(cosAng);
          // 0 at deepest center, 1 at shore edge
          float radial01 = clamp(ang / uWaterAngle, 0.0, 1.0);
          if (radial01 >= 0.995) discard;

          // Build stable tangent basis around Harbor Center
          vec3 refAxis = abs(uHarborCenter.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
          vec3 T = normalize(cross(refAxis, N));
          vec3 B = normalize(cross(N, T));

          // Local planar coordinates in meters on the cove surface
          vec2 uvM = vec2(dot(vWorldPos, T), dot(vWorldPos, B)) * 0.42;

          // Finite-difference analytical ripple normal
          float eps = 0.06;
          float hC = waveHeight(uvM, uTime);
          float hX = waveHeight(uvM + vec2(eps, 0.0), uTime);
          float hY = waveHeight(uvM + vec2(0.0, eps), uTime);
          vec2 grad = vec2(hX - hC, hY - hC) / eps;

          // Dampen wave amplitude very close to shore so lapping stays natural
          float waveScale = mix(0.11, 0.045, smoothstep(0.68, 0.98, radial01));
          vec3 rippleN = normalize(N - (T * grad.x + B * grad.y) * waveScale);

          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(uSunDir);

          // True Schlick Fresnel for water (F0 = 0.02)
          float NdotV = max(0.0, dot(rippleN, V));
          float fresnel = 0.02 + 0.98 * pow(1.0 - NdotV, 4.2);

          // Twilight sky reflection gradient matched to SceneRenderer dusk sky
          vec3 R = reflect(-V, rippleN);
          float rUp = clamp(dot(R, N), -0.2, 1.0);
          vec3 skyHorizon = vec3(0.86, 0.48, 0.30);
          vec3 skyMid = vec3(0.17, 0.30, 0.45);
          vec3 skyZenith = vec3(0.07, 0.11, 0.22);
          vec3 skyRefl = mix(skyHorizon, skyMid, smoothstep(0.0, 0.28, rUp));
          skyRefl = mix(skyRefl, skyZenith, smoothstep(0.22, 0.72, rUp));

          // Deep PNW emerald-navy water absorption + turquoise shallow tint near shore
          vec3 deepCol = vec3(0.025, 0.078, 0.125);
          vec3 shallowCol = vec3(0.075, 0.185, 0.215);
          float shoreDepth = smoothstep(0.55, 0.95, radial01);
          vec3 waterBody = mix(deepCol, shallowCol, shoreDepth);

          // Combine refraction body & Fresnel sky reflection
          vec3 col = mix(waterBody, skyRefl * 1.12, clamp(fresnel * 1.15, 0.08, 0.92));

          // Crisp sunset specular glitter path across ripples
          vec3 H = normalize(L + V);
          float specBroad = pow(max(0.0, dot(rippleN, H)), 48.0) * 0.45;
          float specSharp = pow(max(0.0, dot(rippleN, H)), 240.0) * 1.85;
          vec3 sunTint = vec3(1.0, 0.72, 0.44);
          col += sunTint * (specBroad + specSharp);

          // Animated lapping shoreline foam rings
          float foamBand = smoothstep(0.76, 0.96, radial01);
          float foamNoise = vnoise(uvM * 1.9 + vec2(uTime * 0.18, -uTime * 0.14));
          float lapWave = sin((1.0 - radial01) * 42.0 - uTime * 2.1 + foamNoise * 3.5);
          float foamLine = smoothstep(0.25, 0.85, lapWave) * foamBand * (0.45 + 0.55 * foamNoise);
          float shoreCrest = smoothstep(0.90, 0.97, radial01) * (0.55 + 0.45 * foamNoise);
          float foam = clamp(max(foamLine * 0.65, shoreCrest * 0.78), 0.0, 0.88);
          vec3 foamCol = vec3(0.84, 0.88, 0.92);
          col = mix(col, foamCol, foam);

          // Smooth shoreline alpha feather so there is zero hard edge against wet sand
          float alpha = (1.0 - smoothstep(0.88, 0.992, radial01)) * 0.94;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.mesh = new THREE.Mesh(capGeo, mat);
    this.mesh.name = 'UltraHarborWater';
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  setVisible(visible: boolean): void {
    this.mesh.visible = visible;
  }

  setGraphicsQuality(quality: GraphicsQuality): void {
    this.mesh.visible = quality === 'ultra';
  }

  update(timeSec: number, sunDir: THREE.Vector3): void {
    if (!this.mesh.visible) return;
    this.uniforms.uTime.value = timeSec;
    this.uniforms.uSunDir.value.copy(sunDir);
  }
}
