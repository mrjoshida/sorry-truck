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
    uRain: { value: 0.0 },
    uFog: { value: 0.0 },
    uNight: { value: 0.0 },
    uInvRes: { value: { x: 1 / 1280, y: 1 / 720 } },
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
    uniform float uRain;
    uniform float uFog;
    uniform float uNight;
    uniform vec2 uInvRes;
    varying vec2 vUv;

    float safeChannel(float x) {
      return (x >= 0.0 && x <= 100.0) ? clamp(x, 0.0, 1.0) : 0.0;
    }

    vec3 safeRgb(vec3 c) {
      return vec3(safeChannel(c.r), safeChannel(c.g), safeChannel(c.b));
    }

    float rand(vec2 co) {
      return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
    }

    float ign(vec2 p) {
      return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
    }

    void main() {
      vec2 sampleUv = vUv;
      vec2 centered = vUv - 0.5;
      float dist = length(centered);

      // Clean lens mode (3): crisp minimal output without film grain, split-tone, or vignette
      if (uFilterMode > 2.5 && uFilterMode < 3.5) {
        vec3 raw = safeRgb(texture2D(tDiffuse, sampleUv).rgb);
        raw = mix(raw, raw * raw * (3.0 - 2.0 * raw), 0.14);
        raw += (ign(gl_FragCoord.xy) - 0.5) * (1.35 / 255.0);
        gl_FragColor = vec4(safeRgb(raw), 1.0);
        return;
      }

      // COMIC INK mode (4): 3x3 Sobel ink outlines + posterized bands + Ben-Day shadow halftones
      if (uFilterMode > 3.5 && uFilterMode < 4.5) {
        vec2 ox = vec2(uInvRes.x, 0.0);
        vec2 oy = vec2(0.0, uInvRes.y);
        vec3 lw = vec3(0.2126, 0.7152, 0.0722);
        float tl = dot(safeRgb(texture2D(tDiffuse, clamp(sampleUv - ox + oy, 0.0, 1.0)).rgb), lw);
        float tc = dot(safeRgb(texture2D(tDiffuse, clamp(sampleUv + oy, 0.0, 1.0)).rgb), lw);
        float tr = dot(safeRgb(texture2D(tDiffuse, clamp(sampleUv + ox + oy, 0.0, 1.0)).rgb), lw);
        float ml = dot(safeRgb(texture2D(tDiffuse, clamp(sampleUv - ox, 0.0, 1.0)).rgb), lw);
        float mr = dot(safeRgb(texture2D(tDiffuse, clamp(sampleUv + ox, 0.0, 1.0)).rgb), lw);
        float bl = dot(safeRgb(texture2D(tDiffuse, clamp(sampleUv - ox - oy, 0.0, 1.0)).rgb), lw);
        float bc = dot(safeRgb(texture2D(tDiffuse, clamp(sampleUv - oy, 0.0, 1.0)).rgb), lw);
        float br = dot(safeRgb(texture2D(tDiffuse, clamp(sampleUv + ox - oy, 0.0, 1.0)).rgb), lw);
        float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
        float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
        float edge = smoothstep(0.16, 0.42, sqrt(gx * gx + gy * gy));

        vec3 base = safeRgb(texture2D(tDiffuse, sampleUv).rgb);
        float baseL = dot(base, lw);
        // Gentle cel posterization while keeping vivid red & neon green colors crisp
        vec3 band = floor(base * 5.0 + 0.35) / 5.0;
        vec3 comicCol = mix(base, band, 0.48);
        float comLum = dot(comicCol, lw);
        comicCol = mix(vec3(comLum), comicCol, 1.32);
        // Diagonal Ben-Day halftone dots in mid-shadows
        vec2 invSafe = max(uInvRes, vec2(1e-5));
        vec2 pix = sampleUv / invSafe;
        float rotU = pix.x * 0.7071 - pix.y * 0.7071;
        float rotV = pix.x * 0.7071 + pix.y * 0.7071;
        float dotP = length(fract(vec2(rotU, rotV) / 7.0) - 0.5);
        float shadowMask = 1.0 - smoothstep(0.16, 0.56, baseL);
        float halftone = step(dotP, 0.34 * shadowMask);
        comicCol *= mix(1.0, 0.72, halftone * 0.55);
        // Warm newsprint cream highlights + crisp ink outlines
        comicCol *= vec3(1.03, 1.01, 0.96);
        comicCol = mix(comicCol, vec3(0.05, 0.05, 0.07), edge * 0.92);
        comicCol += vec3(0.14, 0.08, 0.02) * uImpact;
        gl_FragColor = vec4(safeRgb(comicCol), 1.0);
        return;
      }

      // FLIR THERMAL mode (5): helicopter thermal infrared false-color palette + subtle reticle corners
      if (uFilterMode > 4.5 && uFilterMode < 5.5) {
        vec3 rawF = safeRgb(texture2D(tDiffuse, sampleUv).rgb);
        float lumF = dot(rawF, vec3(0.2126, 0.7152, 0.0722));
        // Boost emissives (skull eyes, flames, headlights, strobes) as white-hot thermal signatures
        float heat = clamp(lumF * 1.18 + max(rawF.r, rawF.g) * 0.25 + uImpact * 0.18, 0.0, 1.0);
        heat = pow(max(1e-4, heat), 0.92);
        vec3 c0 = vec3(0.03, 0.04, 0.18);
        vec3 c1 = vec3(0.26, 0.06, 0.44);
        vec3 c2 = vec3(0.84, 0.18, 0.22);
        vec3 c3 = vec3(1.00, 0.68, 0.10);
        vec3 c4 = vec3(1.00, 0.99, 0.92);
        vec3 therm = heat < 0.25
          ? mix(c0, c1, heat / 0.25)
          : heat < 0.52
            ? mix(c1, c2, (heat - 0.25) / 0.27)
            : heat < 0.78
              ? mix(c2, c3, (heat - 0.52) / 0.26)
              : mix(c3, c4, (heat - 0.78) / 0.22);
        // Subtle sensor noise & soft horizontal scan drift
        float flirNoise = (rand(sampleUv * 420.0 + fract(uTime * 3.1)) - 0.5) * 0.045;
        therm += flirNoise;
        therm *= 0.93 + 0.07 * sin(vUv.y * 540.0 + uTime * 8.0);
        // Minimal centered crosshair corner brackets
        vec2 ac = abs(vUv - 0.5);
        float boxX = step(0.11, ac.x) * step(ac.x, 0.145) * step(ac.y, 0.09) * step(0.084, ac.y);
        float boxY = step(0.065, ac.y) * step(ac.y, 0.09) * step(ac.x, 0.145) * step(0.139, ac.x);
        float reticle = clamp(boxX + boxY, 0.0, 1.0);
        therm = mix(therm, vec3(0.95, 1.0, 0.95), reticle * 0.65);
        float fVig = 1.0 - smoothstep(0.42, 0.96, dist) * 0.42;
        therm *= fVig;
        gl_FragColor = vec4(safeRgb(therm), 1.0);
        return;
      }

      // ARCADE CRT mode (6): vibrant phosphor RGB aperture grille + crisp scanlines
      if (uFilterMode > 5.5 && uFilterMode < 6.5) {
        vec2 crtUv = sampleUv;
        vec2 off = crtUv - 0.5;
        crtUv = 0.5 + off * (1.0 + dot(off, off) * 0.09);
        vec3 arc = safeRgb(texture2D(tDiffuse, clamp(crtUv, 0.0, 1.0)).rgb);
        // Punchy 90s arcade contrast & saturation lift
        arc = mix(arc, arc * arc * (3.0 - 2.0 * arc), 0.28);
        float aLum = dot(arc, vec3(0.2126, 0.7152, 0.0722));
        arc = mix(vec3(aLum), arc, 1.28);
        vec2 invSafe = max(uInvRes, vec2(1e-5));
        float pxX = mod(floor(crtUv.x / invSafe.x), 3.0);
        vec3 grille = pxX < 1.0
          ? vec3(1.10, 0.94, 0.94)
          : pxX < 2.0
            ? vec3(0.94, 1.10, 0.94)
            : vec3(0.94, 0.94, 1.10);
        arc *= grille;
        float scanA = 0.85 + 0.15 * sin(crtUv.y / invSafe.y * 1.5708);
        arc *= scanA;
        arc += vec3(0.14, 0.08, 0.04) * uImpact;
        float edgeCut = (1.0 - smoothstep(0.49, 0.51, abs(crtUv.x - 0.5))) * (1.0 - smoothstep(0.49, 0.51, abs(crtUv.y - 0.5)));
        float aVig = 1.0 - smoothstep(0.42, 0.94, dist) * 0.36;
        arc *= aVig * edgeCut;
        gl_FragColor = vec4(safeRgb(arc), 1.0);
        return;
      }

      // DASHCAM 98 mode (7): cool CCD patrol cam, gentle interlacing, corner brackets
      if (uFilterMode > 6.5) {
        vec2 dcUv = 0.5 + centered * (1.0 + dot(centered, centered) * 0.045);
        vec2 cShift = vec2(0.0011, 0.0);
        vec3 dc;
        dc.r = safeChannel(texture2D(tDiffuse, clamp(dcUv + cShift, 0.0, 1.0)).r);
        dc.g = safeChannel(texture2D(tDiffuse, clamp(dcUv, 0.0, 1.0)).g);
        dc.b = safeChannel(texture2D(tDiffuse, clamp(dcUv - cShift, 0.0, 1.0)).b);
        float dcLum = dot(dc, vec3(0.2126, 0.7152, 0.0722));
        dc = mix(vec3(dcLum), dc, 0.78);
        dc = (dc - 0.5) * 1.06 + 0.51;
        // Cool sodium/teal 1998 CCD response
        dc *= mix(vec3(0.84, 0.96, 1.04), vec3(1.04, 1.02, 0.94), smoothstep(0.20, 0.85, dcLum));
        float interlace = 0.94 + 0.06 * sin(vUv.y * 480.0 + uTime * 3.0);
        dc *= interlace;
        float dcGrain = (rand(dcUv * 360.0 + fract(uTime * 2.7)) - 0.5) * 0.036;
        dc += dcGrain;
        // Subtle pixel-uniform patrol dashcam frame corner brackets
        vec2 invSafe = max(uInvRes, vec2(1e-5));
        vec2 pxDist = abs(vUv - 0.5) / invSafe;
        vec2 halfRes = 0.5 / invSafe;
        vec2 edgeDist = halfRes - pxDist;
        float thick = 3.5;
        float armLen = 36.0;
        float margin = 28.0;
        float inX = step(margin, edgeDist.x) * step(edgeDist.x, margin + armLen);
        float inY = step(margin, edgeDist.y) * step(edgeDist.y, margin + armLen);
        float barX = inX * step(margin, edgeDist.y) * step(edgeDist.y, margin + thick);
        float barY = inY * step(margin, edgeDist.x) * step(edgeDist.x, margin + thick);
        float brackets = clamp(barX + barY, 0.0, 1.0);
        dc = mix(dc, vec3(0.88, 0.98, 0.96), brackets * 0.34);
        dc += vec3(0.10, 0.12, 0.14) * uImpact;
        float dVig = 1.0 - smoothstep(0.40, 0.95, dist) * 0.38;
        dc *= dVig;
        dc += (ign(gl_FragCoord.xy) - 0.5) * (1.35 / 255.0);
        gl_FragColor = vec4(safeRgb(dc), 1.0);
        return;
      }

      // VHS TAPE subtle tracking glitch band + tight analog chroma bleed
      float isVhs = step(0.5, uFilterMode) * (1.0 - step(1.5, uFilterMode));
      if (isVhs > 0.5) {
        float barY = fract(uTime * 0.16);
        float trackingBand = 1.0 - smoothstep(0.0, 0.035, abs(vUv.y - barY));
        sampleUv.x += (sin(vUv.y * 160.0 + uTime * 12.0) * 0.00055) +
          trackingBand * (sin(uTime * 38.0) * 0.0052);
      }

      // Subtle radial chromatic aberration at high speed, crash impact, or VHS tape mode
      float caStrength = max(0.0, uSpeed - 0.62) * 0.0042 + uImpact * 0.0075;
      vec2 caOffset = centered * dist * caStrength + vec2(isVhs * 0.0019, 0.0);

      vec3 col;
      col.r = safeChannel(texture2D(tDiffuse, clamp(sampleUv + caOffset, 0.0, 1.0)).r);
      col.g = safeChannel(texture2D(tDiffuse, clamp(sampleUv, 0.0, 1.0)).g);
      col.b = safeChannel(texture2D(tDiffuse, clamp(sampleUv - caOffset, 0.0, 1.0)).b);

      // Midtone-masked micro-contrast sharpening in 35mm Live mode (keeps asphalt & chrome crisp, sky silky smooth)
      if (uUltra > 0.5 && isVhs < 0.5) {
        vec3 blur = (
          safeRgb(texture2D(tDiffuse, clamp(sampleUv + vec2(uInvRes.x, 0.0), 0.0, 1.0)).rgb) +
          safeRgb(texture2D(tDiffuse, clamp(sampleUv - vec2(uInvRes.x, 0.0), 0.0, 1.0)).rgb) +
          safeRgb(texture2D(tDiffuse, clamp(sampleUv + vec2(0.0, uInvRes.y), 0.0, 1.0)).rgb) +
          safeRgb(texture2D(tDiffuse, clamp(sampleUv - vec2(0.0, uInvRes.y), 0.0, 1.0)).rgb)
        ) * 0.25;
        float lumaMid = dot(safeRgb(col), vec3(0.2126, 0.7152, 0.0722));
        float sharpMask = smoothstep(0.06, 0.22, lumaMid) * (1.0 - smoothstep(0.76, 0.94, lumaMid));
        col = safeRgb(col + (col - blur) * (0.28 * sharpMask));
      }

      // Richer Kodak-2383-inspired S-curve filmic contrast (strictly clamped to [0, 1])
      vec3 c = safeRgb(col);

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
        gl_FragColor = vec4(safeRgb(col), 1.0);
        return;
      }

      if (isVhs > 0.5) {
        // VHS TAPE: warm faded tape lift, crisp CRT scanlines, tracking static shimmer
        c = mix(c, c * c * (3.0 - 2.0 * c), 0.18);
        col = (c - 0.5) * 1.02 + 0.52;
        col *= vec3(1.04, 1.0, 0.93);
        float scan = 0.89 + 0.11 * sin(vUv.y * 620.0);
        col *= scan;
        float vGrain = (rand(vec2(vUv.x * 240.0, floor(vUv.y * 280.0)) + fract(uTime * 4.3)) - 0.5) * 0.065;
        col += vGrain;
        float vVig = 1.0 - smoothstep(0.40, 0.94, dist) * 0.44;
        col *= vVig;
        gl_FragColor = vec4(safeRgb(col), 1.0);
        return;
      }

      c = mix(c, c * c * (3.0 - 2.0 * c), mix(0.30, 0.36, uUltra));
      col = (c - 0.5) * mix(1.08, 1.11, uUltra) + 0.5;

      // Subtle saturation lift so PNW emerald, copper, and apricot stay crisp (zero grey haze)
      float satLuma = dot(safeRgb(col), vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(satLuma), col, mix(1.08, 1.14, uUltra));

      // Kodak-2383 split-tone grading: cool indigo-teal shadows, warm amber highlights
      float luma = dot(safeRgb(col), vec3(0.2126, 0.7152, 0.0722));
      vec3 coolShadow = mix(vec3(0.86, 0.93, 1.07), vec3(0.80, 0.91, 1.12), uUltra);
      vec3 warmHigh = mix(vec3(1.09, 0.99, 0.90), vec3(1.14, 0.99, 0.85), uUltra);
      col *= mix(coolShadow, warmHigh, smoothstep(0.16, 0.84, luma));

      // Impact punch flash
      col += vec3(0.16, 0.09, 0.03) * uImpact * (0.45 + 0.55 * dist);

      // Ultra-gated subtle dynamic weather shifts (zero effect when weather uniforms are 0)
      if (uUltra > 0.5) {
        if (uRain > 0.01) {
          float rainEdge = smoothstep(0.18, 0.72, dist);
          float colId = floor((vUv.x + vUv.y * 0.14) * 140.0);
          float colSeed = fract(sin(colId * 127.1) * 43758.5453);
          float colX = fract((vUv.x + vUv.y * 0.14) * 140.0);
          float thinCol = (1.0 - smoothstep(0.08, 0.24, abs(colX - 0.5))) * step(0.62, colSeed);
          float fall = fract(vUv.y * 2.4 + uTime * (2.6 + colSeed * 1.4) + colSeed * 13.0);
          float streakMask = thinCol * smoothstep(0.0, 0.25, fall) * (1.0 - smoothstep(0.68, 0.98, fall)) * rainEdge;
          col = mix(col, col * vec3(0.90, 0.97, 1.06), uRain * 0.24);
          col += vec3(0.24, 0.32, 0.42) * streakMask * uRain * 0.28;
        }
        if (uFog > 0.01) {
          col = mix(col, vec3(0.56, 0.64, 0.72), clamp(uFog * 0.14, 0.0, 0.14));
        }
        if (uNight > 0.01) {
          float nLuma = dot(safeRgb(col), vec3(0.2126, 0.7152, 0.0722));
          vec3 nightShadow = vec3(0.76, 0.80, 1.12);
          vec3 nightGlow = vec3(1.14, 0.92, 1.18);
          col *= mix(vec3(1.0), mix(nightShadow, nightGlow, smoothstep(0.28, 0.82, nLuma)), uNight * 0.42);
        }
      }

      // Smooth twilight highlight roll-off (C1 soft shoulder, Metal-safe without pow)
      col = max(col, vec3(0.0));
      vec3 hiOver = max(col - vec3(0.78), vec3(0.0));
      vec3 rolled = min(col, vec3(0.78)) + (hiOver * 0.24) / (vec3(0.24) + hiOver);
      float hiLuma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float shoulderMix = smoothstep(0.78, 1.28, hiLuma) * 0.18;
      col = mix(rolled, vec3(dot(rolled, vec3(0.2126, 0.7152, 0.0722))) * vec3(1.03, 1.00, 0.96), shoulderMix);

      // BUSTED moody bleak desaturation to ~0.42
      float gray = dot(safeRgb(col), vec3(0.299, 0.587, 0.114));
      col = mix(col, vec3(gray) * vec3(0.92, 0.98, 1.06), uBusted * 0.58);

      // Crisp subtle 35mm analog film grain (35mm Live uses ultra-fine clean grain so textures stay razor sharp)
      float grainAmp = mix(0.020, 0.008, uUltra);
      float grain = (rand(vUv * 512.0 + fract(uTime * 1.37)) - 0.5) * grainAmp;
      col += grain;

      // Clean edge vignette (deepens smoothly when BUSTED)
      float vigStrength = mix(mix(0.32, 0.24, uUltra), 0.60, uBusted);
      float vig = 1.0 - smoothstep(0.46, 0.96, dist) * vigStrength;
      col *= vig;

      // Interleaved gradient noise anti-banding dither (~1.35/255) for twilight gradients
      float dither = (ign(gl_FragCoord.xy) - 0.5) * (1.35 / 255.0);
      col += dither;

      gl_FragColor = vec4(safeRgb(col), 1.0);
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

  setWeather(rain01: number, fog01: number, night01: number): void {
    this.uniforms.uRain.value = Number.isFinite(rain01) ? Math.max(0, Math.min(1, rain01)) : 0;
    this.uniforms.uFog.value = Number.isFinite(fog01) ? Math.max(0, Math.min(1, fog01)) : 0;
    this.uniforms.uNight.value = Number.isFinite(night01) ? Math.max(0, Math.min(1, night01)) : 0;
  }

  setResolution(width: number, height: number): void {
    this.uniforms.uInvRes.value.x = 1 / Math.max(1, width);
    this.uniforms.uInvRes.value.y = 1 / Math.max(1, height);
  }
}
