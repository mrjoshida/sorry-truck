import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const ColorGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0.0 },
    uSpeed: { value: 0.0 },
    uImpact: { value: 0.0 },
    uBusted: { value: 0.0 },
    uFilterMode: { value: 0.0 },
    uUltra: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uSpeed;
    uniform float uImpact;
    uniform float uBusted;
    uniform float uFilterMode;
    uniform float uUltra;
    varying vec2 vUv;

    float rand(vec2 co) {
      return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 sampleUv = vUv;
      vec2 centered = vUv - 0.5;
      float dist = length(centered);

      // Clean raw mode: crisp minimal output without film grain, split-tone, or vignette
      if (uFilterMode > 2.5) {
        vec3 raw = clamp(texture2D(tDiffuse, sampleUv).rgb, 0.0, 1.0);
        raw = mix(raw, raw * raw * (3.0 - 2.0 * raw), 0.14);
        gl_FragColor = vec4(clamp(raw, 0.0, 1.0), 1.0);
        return;
      }

      // CH.04 VHS subtle tracking glitch band + tight analog chroma bleed
      float isVhs = step(0.5, uFilterMode) * (1.0 - step(1.5, uFilterMode));
      if (isVhs > 0.5) {
        float barY = fract(uTime * 0.16);
        float trackingBand = smoothstep(0.035, 0.0, abs(vUv.y - barY));
        sampleUv.x += (sin(vUv.y * 160.0 + uTime * 12.0) * 0.00055) +
          trackingBand * (sin(uTime * 38.0) * 0.0052);
      }

      // Subtle radial chromatic aberration at high speed, crash impact, or VHS tape mode
      float caStrength = max(0.0, uSpeed - 0.62) * 0.0042 + uImpact * 0.0075;
      vec2 caOffset = centered * dist * caStrength + vec2(isVhs * 0.0019, 0.0);

      vec3 col;
      col.r = texture2D(tDiffuse, clamp(sampleUv + caOffset, 0.0, 1.0)).r;
      col.g = texture2D(tDiffuse, clamp(sampleUv, 0.0, 1.0)).g;
      col.b = texture2D(tDiffuse, clamp(sampleUv - caOffset, 0.0, 1.0)).b;

      // Richer Kodak-2383-inspired S-curve filmic contrast (strictly clamped to [0, 1])
      vec3 c = clamp(col, 0.0, 1.0);

      if (uFilterMode > 1.5) {
        // NOIR INK: punchy graphic monochrome ink with selective vivid red & neon green pop
        float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
        float ink = smoothstep(0.08, 0.90, luma);
        ink = mix(ink, pow(max(1e-4, ink), 1.18), 0.5);
        vec3 mono = vec3(ink * 0.97, ink * 0.98, ink * 1.02);

        float redDom = c.r - max(c.g, c.b);
        float greenDom = c.g - max(c.r, c.b);
        float redMask = smoothstep(0.16, 0.42, redDom) * smoothstep(0.18, 0.55, c.r);
        float greenMask = smoothstep(0.14, 0.40, greenDom) * smoothstep(0.22, 0.60, c.g);
        col = mix(mono, c * vec3(1.18, 0.92, 0.92), clamp(redMask * 0.92, 0.0, 1.0));
        col = mix(col, c * vec3(0.85, 1.24, 0.85), clamp(greenMask * 0.88, 0.0, 1.0));

        float nGrain = (rand(vUv * 540.0 + fract(uTime * 1.11)) - 0.5) * 0.032;
        col += nGrain;
        float nVig = 1.0 - smoothstep(0.36, 0.92, dist) * 0.56;
        col *= nVig;
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        return;
      }

      if (isVhs > 0.5) {
        // CH.04 VHS: warm faded tape lift, crisp CRT scanlines, tracking static shimmer
        c = mix(c, c * c * (3.0 - 2.0 * c), 0.18);
        col = (c - 0.5) * 1.02 + 0.52;
        col *= vec3(1.04, 1.0, 0.93);
        float scan = 0.89 + 0.11 * sin(vUv.y * 620.0);
        col *= scan;
        float vGrain = (rand(vec2(vUv.x * 240.0, floor(vUv.y * 280.0)) + fract(uTime * 4.3)) - 0.5) * 0.065;
        col += vGrain;
        float vVig = 1.0 - smoothstep(0.40, 0.94, dist) * 0.44;
        col *= vVig;
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        return;
      }

      c = mix(c, c * c * (3.0 - 2.0 * c), 0.30);
      col = (c - 0.5) * 1.08 + 0.5;

      // Subtle saturation lift so PNW emerald, copper, and apricot stay crisp (zero grey haze)
      float satLuma = dot(clamp(col, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(satLuma), col, 1.08);

      // Kodak-2383 split-tone grading: cool indigo-teal shadows, warm amber highlights
      float luma = dot(clamp(col, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722));
      vec3 coolShadow = vec3(0.86, 0.93, 1.07);
      vec3 warmHigh = vec3(1.09, 0.99, 0.90);
      col *= mix(coolShadow, warmHigh, smoothstep(0.16, 0.84, luma));

      // Impact punch flash
      col += vec3(0.16, 0.09, 0.03) * uImpact * (0.45 + 0.55 * dist);

      // BUSTED moody bleak desaturation to ~0.42
      float gray = dot(clamp(col, 0.0, 1.0), vec3(0.299, 0.587, 0.114));
      col = mix(col, vec3(gray) * vec3(0.92, 0.98, 1.06), uBusted * 0.58);

      // Crisp subtle 35mm analog film grain (ultra uses ultra-fine clean grain so textures stay razor sharp)
      float grainAmp = mix(0.020, 0.007, uUltra);
      float grain = (rand(vUv * 512.0 + fract(uTime * 1.37)) - 0.5) * grainAmp;
      col += grain;

      // Clean edge vignette (deepens smoothly when BUSTED)
      float vigStrength = mix(mix(0.32, 0.24, uUltra), 0.60, uBusted);
      float vig = 1.0 - smoothstep(0.46, 0.96, dist) * vigStrength;
      col *= vig;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

export class ColorGradePass extends ShaderPass {
  constructor() {
    super(ColorGradeShader);
  }

  updateState(
    timeSec: number,
    speed01: number,
    impact01: number,
    busted01: number,
    filterMode = 0,
  ): void {
    this.uniforms.uTime.value = timeSec;
    this.uniforms.uSpeed.value = speed01;
    this.uniforms.uImpact.value = impact01;
    this.uniforms.uBusted.value = busted01;
    this.uniforms.uFilterMode.value = filterMode;
  }

  setFilterMode(filterMode: number): void {
    this.uniforms.uFilterMode.value = filterMode;
  }

  setUltra(ultra: boolean): void {
    this.uniforms.uUltra.value = ultra ? 1.0 : 0.0;
  }
}
