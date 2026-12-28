import * as THREE from 'three';
import { GIFEncoder, applyPalette, quantize, type GIFEncoderInstance } from 'gifenc';
import type { HighlightClip } from '../core/HighlightRecorder';
import { parallelTransportForwardInto } from '../world/PlanetMath';
import type { SorryTruck } from '../entities/SorryTruck';
import type { PoliceDirector } from '../entities/PoliceDirector';
import type { NewsChopper } from '../entities/NewsChopper';
import type { LoggingTrailer } from '../entities/LoggingTrailer';
import type { RollingLogPool } from '../entities/RollingLogPool';

export const REPLAY_GIF_WIDTH = 384;
export const REPLAY_GIF_HEIGHT = 216;
export const REPLAY_GIF_DELAY_MS = 85;
const REPLAY_MAX_COLORS = 128;
const REPLAY_BASE_FOV = 48;
const GIF_PIXEL_COUNT = REPLAY_GIF_WIDTH * REPLAY_GIF_HEIGHT;
const GIF_RGBA_BYTES = GIF_PIXEL_COUNT * 4;
const GIF_INITIAL_CAPACITY = 256 * 1024;
const DOWNLOAD_REVOKE_DELAY_MS = 15_000;

export interface DitherSkipRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface HudSprite {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

// Precomputed 4x4 ordered Bayer threshold matrix normalized to [-0.5, +0.5).
const BAYER_4X4_NORM = new Float32Array([
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
].map((v) => (v + 0.5) / 16 - 0.5));

// Precomputed sRGB LUT for converting UnsignedByteType linear render-target readback pixels.
const LINEAR_TO_SRGB_LUT = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  const lin = Math.min(1, (i / 255) * 1.12);
  LINEAR_TO_SRGB_LUT[i] = Math.round(Math.pow(lin, 1 / 2.2) * 255);
}

// Precomputed radial vignette alpha (matches Canvas radialGradient toward rgba(5,8,14,0.42)).
const VIGNETTE_ALPHA = new Float32Array(GIF_PIXEL_COUNT);
// Precomputed normalized premultiplied screen-blend weights for the warm radial impact flash.
const FLASH_WEIGHTS = new Float32Array(GIF_PIXEL_COUNT * 3);
{
  const w = REPLAY_GIF_WIDTH;
  const h = REPLAY_GIF_HEIGHT;
  const vigCx = w * 0.5;
  const vigCy = h * 0.5;
  const vigR0 = h * 0.34;
  const vigSpan = Math.max(1, w * 0.62 - vigR0);

  const flCx = w * 0.5;
  const flCy = h * 0.46;
  const flR0 = h * 0.05;
  const flSpan = Math.max(1, w * 0.58 - flR0);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const vt = Math.max(0, Math.min(1, (Math.hypot(x - vigCx, y - vigCy) - vigR0) / vigSpan));
      VIGNETTE_ALPHA[p] = vt * 0.42;

      const ft = Math.max(0, Math.min(1, (Math.hypot(x - flCx, y - flCy) - flR0) / flSpan));
      let fr = 0;
      let fg = 0;
      let fb = 0;
      let fa = 0;
      if (ft <= 0.55) {
        const s = ft / 0.55;
        fr = 255;
        fg = 224 + (138 - 224) * s;
        fb = 150 + (61 - 150) * s;
        fa = 0.42 + (0.22 - 0.42) * s;
      } else {
        const s = (ft - 0.55) / 0.45;
        fr = 255;
        fg = 138 + (96 - 138) * s;
        fb = 61 + (36 - 61) * s;
        fa = 0.22 * (1 - s);
      }
      const p3 = p * 3;
      FLASH_WEIGHTS[p3] = (fr / 255) * fa;
      FLASH_WEIGHTS[p3 + 1] = (fg / 255) * fa;
      FLASH_WEIGHTS[p3 + 2] = (fb / 255) * fa;
    }
  }
}

function isInsideSkipRect(
  x: number,
  y: number,
  skipRects?: ReadonlyArray<DitherSkipRect>,
): boolean {
  if (!skipRects) return false;
  for (let i = 0; i < skipRects.length; i++) {
    const r = skipRects[i];
    if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) {
      return true;
    }
  }
  return false;
}

/**
 * Applies 4x4 ordered Bayer dithering directly to RGBA bytes prior to palette quantization
 * to break up concentric sky bands while keeping protected HUD text boxes razor sharp.
 */
export function applyOrderedBayerDither(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  spread = 11,
  skipRects?: ReadonlyArray<DitherSkipRect>,
): void {
  for (let y = 0; y < height; y++) {
    const bayerRow = (y & 3) * 4;
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (isInsideSkipRect(x, y, skipRects)) continue;
      const d = BAYER_4X4_NORM[bayerRow + (x & 3)] * spread;
      const idx = rowOff + x * 4;
      const r = rgba[idx] + d;
      const g = rgba[idx + 1] + d;
      const b = rgba[idx + 2] + d;
      rgba[idx] = r < 0 ? 0 : r > 255 ? 255 : Math.round(r);
      rgba[idx + 1] = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
      rgba[idx + 2] = b < 0 ? 0 : b > 255 ? 255 : Math.round(b);
    }
  }
}

// Reusable module-level buffers & scratch vectors (zero per-run or per-frame heap churn).
let sharedRT: THREE.WebGLRenderTarget | null = null;
let sharedPixels: Uint8Array | null = null;
let sharedFrameRgba: Uint8ClampedArray | null = null;
let sharedCam: THREE.PerspectiveCamera | null = null;
let sharedGifEncoder: GIFEncoderInstance | null = null;
let sharedHudCanvas: HTMLCanvasElement | null = null;
let sharedHudCtx: CanvasRenderingContext2D | null = null;
let cachedRecOn: HudSprite | null = null;
let cachedRecOff: HudSprite | null = null;
let cachedChyronLabel: string | null = null;
let cachedChyronSprite: HudSprite | null = null;
let cachedCashText: string | null = null;
let cachedCashWidth = 66;
let cachedCashSprite: HudSprite | null = null;
let activeExportId = 0;

const _prevViewport = new THREE.Vector4();
const _tmpPos = new THREE.Vector3();
const _tmpFwd = new THREE.Vector3();
const _tmpUp = new THREE.Vector3();
const _tmpRight = new THREE.Vector3();
const _tmpCamUp = new THREE.Vector3();
const _tmpCamPos = new THREE.Vector3();
const _tmpLook = new THREE.Vector3();
const _tmpTrailerPos = new THREE.Vector3();

interface ScratchResources {
  rt: THREE.WebGLRenderTarget;
  pixels: Uint8Array;
  frameRgba: Uint8ClampedArray;
  cam: THREE.PerspectiveCamera;
  gif: GIFEncoderInstance;
  hudCtx: CanvasRenderingContext2D;
}

function ensureScratchResources(): ScratchResources | null {
  if (typeof document === 'undefined') return null;

  if (!sharedRT) {
    sharedRT = new THREE.WebGLRenderTarget(REPLAY_GIF_WIDTH, REPLAY_GIF_HEIGHT, {
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });
  }
  if (!sharedPixels) {
    sharedPixels = new Uint8Array(GIF_RGBA_BYTES);
  }
  if (!sharedFrameRgba) {
    sharedFrameRgba = new Uint8ClampedArray(GIF_RGBA_BYTES);
  }
  if (!sharedCam) {
    sharedCam = new THREE.PerspectiveCamera(
      REPLAY_BASE_FOV,
      REPLAY_GIF_WIDTH / REPLAY_GIF_HEIGHT,
      0.25,
      650,
    );
    sharedCam.layers.enable(0);
    sharedCam.layers.enable(1);
  }
  if (!sharedGifEncoder) {
    sharedGifEncoder = GIFEncoder({ initialCapacity: GIF_INITIAL_CAPACITY });
  }
  if (!sharedHudCanvas) {
    sharedHudCanvas = document.createElement('canvas');
    sharedHudCanvas.width = REPLAY_GIF_WIDTH;
    sharedHudCanvas.height = 28;
  }
  if (!sharedHudCtx) {
    sharedHudCtx = sharedHudCanvas.getContext('2d', { willReadFrequently: true });
    if (!sharedHudCtx) return null;
  }

  return {
    rt: sharedRT,
    pixels: sharedPixels,
    frameRgba: sharedFrameRgba,
    cam: sharedCam,
    gif: sharedGifEncoder,
    hudCtx: sharedHudCtx,
  };
}

function rasterizeRecSprite(ctx: CanvasRenderingContext2D, dotOn: boolean): HudSprite {
  const w = 118;
  const h = 26;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(10, 14, 20, 0.86)';
  ctx.fillRect(1, 1, 114, 22);
  ctx.strokeStyle = '#f7f3e3';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(1, 1, 114, 22);
  if (dotOn) {
    ctx.fillStyle = '#ff2a3c';
    ctx.beginPath();
    ctx.arc(13, 12, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#f7f3e3';
  ctx.font = 'bold 11px "Space Mono", Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('CH.04 REPLAY', 23, 12.5);
  return {
    width: w,
    height: h,
    data: ctx.getImageData(0, 0, w, h).data,
  };
}

function getRecSprite(ctx: CanvasRenderingContext2D, dotOn: boolean): HudSprite {
  if (dotOn) {
    if (!cachedRecOn) cachedRecOn = rasterizeRecSprite(ctx, true);
    return cachedRecOn;
  }
  if (!cachedRecOff) cachedRecOff = rasterizeRecSprite(ctx, false);
  return cachedRecOff;
}

function getChyronSprite(ctx: CanvasRenderingContext2D, rawLabel: string): HudSprite {
  const safeLabel = (rawLabel || 'HIGHWAY MAYHEM').slice(0, 28).toUpperCase();
  if (cachedChyronSprite && cachedChyronLabel === safeLabel) {
    return cachedChyronSprite;
  }
  const w = REPLAY_GIF_WIDTH;
  const h = 28;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(10, 14, 20, 0.88)';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#d91e26';
  ctx.fillRect(0, 0, 6, h);
  ctx.fillStyle = '#facc15';
  ctx.fillRect(0, 0, w, 2);
  ctx.fillStyle = '#facc15';
  ctx.font = 'bold 12px "Bungee", "Arial Black", Impact, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(safeLabel, 13, 15);
  ctx.fillStyle = '#f7f3e3';
  ctx.font = 'bold 10px "Space Mono", Menlo, monospace';
  ctx.textAlign = 'right';
  ctx.fillText("I'M SORRRY!", w - 10, 15);
  cachedChyronLabel = safeLabel;
  cachedChyronSprite = {
    width: w,
    height: h,
    data: ctx.getImageData(0, 0, w, h).data,
  };
  return cachedChyronSprite;
}

function getCashSprite(
  ctx: CanvasRenderingContext2D,
  dollarsOwed: number,
): { sprite: HudSprite; cashW: number } {
  const cashText = `$${Math.max(0, Math.round(dollarsOwed)).toLocaleString()}`;
  if (cachedCashSprite && cachedCashText === cashText) {
    return { sprite: cachedCashSprite, cashW: cachedCashWidth };
  }
  ctx.font = 'bold 11px "Space Mono", Menlo, monospace';
  const cashW = Math.min(130, Math.max(66, Math.ceil(ctx.measureText(cashText).width + 14)));
  const spriteW = cashW + 4;
  const spriteH = 26;
  ctx.clearRect(0, 0, spriteW, spriteH);
  ctx.fillStyle = 'rgba(10, 14, 20, 0.86)';
  ctx.fillRect(1, 1, cashW, 22);
  ctx.strokeStyle = '#4ade80';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(1, 1, cashW, 22);
  ctx.fillStyle = '#4ade80';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(cashText, cashW - 5, 12.5);
  cachedCashText = cashText;
  cachedCashWidth = cashW;
  cachedCashSprite = {
    width: spriteW,
    height: spriteH,
    data: ctx.getImageData(0, 0, spriteW, spriteH).data,
  };
  return { sprite: cachedCashSprite, cashW };
}

function compositeSprite(
  dst: Uint8ClampedArray,
  dstW: number,
  dstH: number,
  sprite: HudSprite,
  offX: number,
  offY: number,
): void {
  const src = sprite.data;
  const sw = sprite.width;
  const sh = sprite.height;
  for (let sy = 0; sy < sh; sy++) {
    const dy = offY + sy;
    if (dy < 0 || dy >= dstH) continue;
    const srcRow = sy * sw * 4;
    const dstRow = dy * dstW * 4;
    for (let sx = 0; sx < sw; sx++) {
      const dx = offX + sx;
      if (dx < 0 || dx >= dstW) continue;
      const si = srcRow + sx * 4;
      const sa = src[si + 3];
      if (sa === 0) continue;
      const di = dstRow + dx * 4;
      if (sa === 255) {
        dst[di] = src[si];
        dst[di + 1] = src[si + 1];
        dst[di + 2] = src[si + 2];
        dst[di + 3] = 255;
      } else {
        const a = sa / 255;
        const inv = 1 - a;
        dst[di] = Math.round(src[si] * a + dst[di] * inv);
        dst[di + 1] = Math.round(src[si + 1] * a + dst[di + 1] * inv);
        dst[di + 2] = Math.round(src[si + 2] * a + dst[di + 2] * inv);
        dst[di + 3] = 255;
      }
    }
  }
}

export interface ExportHighlightGifParams {
  clip: HighlightClip;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  truck: SorryTruck;
  police: PoliceDirector;
  chopper: NewsChopper;
  trailer?: LoggingTrailer;
  rollingLogs?: RollingLogPool;
  updateVisibility: (pos: THREE.Vector3) => void;
  focusShadowsOn: (pos: THREE.Vector3, refresh: boolean) => void;
  setReflectorVisible: (visible: boolean) => void;
  getLiveReflectorVisible: () => boolean;
}

export interface ExportHighlightGifAsyncParams extends ExportHighlightGifParams {
  chunkSize?: number;
  shouldCancel?: () => boolean;
  onProgress?: (doneFrames: number, totalFrames: number) => void;
}

export interface ExportHighlightGifResult {
  blob: Blob;
  bytes: Uint8Array;
  frameCount: number;
  label: string;
}

function encodeReplayChunk(
  params: ExportHighlightGifParams,
  scratch: ScratchResources,
  startIdx: number,
  endIdx: number,
  chyronSprite: HudSprite,
): void {
  const { rt, pixels, frameRgba, cam, gif, hudCtx } = scratch;
  const { renderer, scene, truck, police, chopper, trailer, rollingLogs } = params;
  const frames = params.clip.frames;
  const total = frames.length;
  const rawPeak = Number.isFinite(params.clip.peakIdx) ? params.clip.peakIdx : 0;
  const peakIdx = Math.max(0, Math.min(total - 1, rawPeak));

  const prevTarget = renderer.getRenderTarget();
  const prevScissorTest = renderer.getScissorTest();
  renderer.getViewport(_prevViewport);
  const prevClearAlpha = renderer.getClearAlpha();
  const prevReflectorVis = params.getLiveReflectorVisible();
  const savedTruck = truck.saveReplayState();
  const savedPolice = police.saveVisualPoses();
  const savedChopper = chopper.saveVisualPose();
  const savedTrailer = trailer?.saveVisualPose() ?? null;
  const prevLogsVis = rollingLogs?.getVisible() ?? null;

  try {
    params.setReflectorVisible(false);
    if (rollingLogs) rollingLogs.setVisible(false);
    renderer.setScissorTest(false);
    renderer.setClearAlpha(1.0);
    renderer.setRenderTarget(rt);
    renderer.setViewport(0, 0, REPLAY_GIF_WIDTH, REPLAY_GIF_HEIGHT);

    const isTrailerShatterClip = frames.some(
      (f) => f.trailer?.wreckRoll !== undefined || f.trailer?.wreckProgress01 !== undefined,
    );
    const shatterSide =
      frames.find((f) => f.trailer?.wreckSideSign !== undefined)?.trailer?.wreckSideSign ?? 1;

    const rowStride = REPLAY_GIF_WIDTH * 4;
    for (let i = startIdx; i < endIdx; i++) {
      const kf = frames[i];
      truck.applyReplayPose(kf.truck);
      police.applyReplayPoses(kf.police, i);
      chopper.applyReplayPose(kf.chopper);
      if (trailer) trailer.applyReplayPose(kf.trailer);

      _tmpPos.set(kf.truck.pos[0], kf.truck.pos[1], kf.truck.pos[2]);
      _tmpUp.copy(_tmpPos).normalize();
      _tmpFwd.set(kf.truck.forward[0], kf.truck.forward[1], kf.truck.forward[2]);
      parallelTransportForwardInto(_tmpFwd, _tmpUp, _tmpFwd);
      _tmpRight.crossVectors(_tmpFwd, _tmpUp).normalize();

      const t = total > 1 ? i / (total - 1) : 0;
      const peakWeight = Math.exp(-Math.pow((i - peakIdx) / 3.6, 2));
      const dollyScale = 1 - peakWeight * 0.13;
      const hasTrailer = Boolean(kf.trailer?.visible);
      const dutchRad = peakWeight * 0.075;

      if (isTrailerShatterClip) {
        // Dedicated side-rear 3/4 shatter hero camera: frames pursuing cops slamming into the
        // lumber trailer while the flannel Timber Boss cab pulls ahead.
        const sideOff = (10.6 + Math.sin(t * Math.PI) * 1.4) * dollyScale * shatterSide;
        const fwdOff = (-2.6 + t * 4.2) * dollyScale;
        const upOff = 4.3 + Math.min(1.4, kf.truck.altitude * 0.12);
        _tmpCamPos
          .copy(_tmpPos)
          .addScaledVector(_tmpFwd, fwdOff)
          .addScaledVector(_tmpRight, sideOff)
          .addScaledVector(_tmpUp, upOff);
        if (hasTrailer && kf.trailer) {
          _tmpTrailerPos.set(kf.trailer.pos[0], kf.trailer.pos[1], kf.trailer.pos[2]);
          _tmpLook
            .copy(_tmpPos)
            .multiplyScalar(0.34)
            .addScaledVector(_tmpTrailerPos, 0.66)
            .addScaledVector(_tmpUp, 1.45);
        } else {
          _tmpLook
            .copy(_tmpPos)
            .addScaledVector(_tmpFwd, -3.5)
            .addScaledVector(_tmpUp, 1.45);
        }
      } else {
        // Gentle dynamic Front-3/4 Hero Action Camera with peak-frame dolly-in, slight Dutch tilt,
        // and wider framing whenever the articulated Timber Boss logging trailer is attached.
        const sideOff =
          ((hasTrailer ? 7.8 : 5.4) + Math.sin(t * Math.PI * 1.4) * (hasTrailer ? 1.0 : 0.9)) *
          dollyScale;
        const fwdOff =
          ((hasTrailer ? 9.4 : 8.4) - Math.sin(t * Math.PI) * 0.7) * dollyScale;
        const upOff = (hasTrailer ? 3.25 : 2.55) + Math.min(1.6, kf.truck.altitude * 0.12);

        _tmpCamPos
          .copy(_tmpPos)
          .addScaledVector(_tmpFwd, fwdOff)
          .addScaledVector(_tmpRight, sideOff)
          .addScaledVector(_tmpUp, upOff);
        if (hasTrailer && kf.trailer) {
          _tmpTrailerPos.set(kf.trailer.pos[0], kf.trailer.pos[1], kf.trailer.pos[2]);
          _tmpLook
            .copy(_tmpPos)
            .multiplyScalar(0.55)
            .addScaledVector(_tmpTrailerPos, 0.45)
            .addScaledVector(_tmpUp, 1.55);
        } else {
          _tmpLook
            .copy(_tmpPos)
            .addScaledVector(_tmpFwd, -1.35)
            .addScaledVector(_tmpUp, 1.65);
        }
      }

      _tmpCamUp
        .copy(_tmpUp)
        .multiplyScalar(Math.cos(dutchRad))
        .addScaledVector(_tmpRight, Math.sin(dutchRad))
        .normalize();

      cam.fov = REPLAY_BASE_FOV - peakWeight * 4.5;
      cam.updateProjectionMatrix();
      cam.up.copy(_tmpCamUp);
      cam.position.copy(_tmpCamPos);
      cam.lookAt(_tmpLook);
      cam.updateMatrixWorld();

      params.updateVisibility(_tmpPos);
      // Always refresh shadows on the first frame of each chunk (previous chunk's finally restored live shadows)
      params.focusShadowsOn(_tmpPos, i === startIdx || i % 6 === 0);

      renderer.clear();
      renderer.render(scene, cam);
      renderer.readRenderTargetPixels(rt, 0, 0, REPLAY_GIF_WIDTH, REPLAY_GIF_HEIGHT, pixels);

      // Single-pass flip Y -> sRGB LUT -> warm radial impact flash -> vignette directly into sharedFrameRgba
      const flashRaw = kf.impactFlash ?? 0;
      const flash = Number.isFinite(flashRaw) ? Math.max(0, Math.min(1, flashRaw)) : 0;
      const applyFlash = flash > 0.02;

      for (let y = 0; y < REPLAY_GIF_HEIGHT; y++) {
        const srcRow = (REPLAY_GIF_HEIGHT - 1 - y) * rowStride;
        const dstRow = y * rowStride;
        const pRow = y * REPLAY_GIF_WIDTH;
        for (let x = 0; x < REPLAY_GIF_WIDTH; x++) {
          const sx = x * 4;
          const p = pRow + x;
          let r = LINEAR_TO_SRGB_LUT[pixels[srcRow + sx]];
          let g = LINEAR_TO_SRGB_LUT[pixels[srcRow + sx + 1]];
          let b = LINEAR_TO_SRGB_LUT[pixels[srcRow + sx + 2]];

          if (applyFlash) {
            const p3 = p * 3;
            r += (255 - r) * (FLASH_WEIGHTS[p3] * flash);
            g += (255 - g) * (FLASH_WEIGHTS[p3 + 1] * flash);
            b += (255 - b) * (FLASH_WEIGHTS[p3 + 2] * flash);
          }

          const vigA = VIGNETTE_ALPHA[p];
          if (vigA > 0) {
            const inv = 1 - vigA;
            r = r * inv + 5 * vigA;
            g = g * inv + 8 * vigA;
            b = b * inv + 14 * vigA;
          }

          const di = dstRow + sx;
          frameRgba[di] = r < 0 ? 0 : r > 255 ? 255 : r;
          frameRgba[di + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
          frameRgba[di + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
          frameRgba[di + 3] = 255;
        }
      }

      // Dither the entire 3D twilight scene + flash + vignette, then stamp crisp cached HUD sprites on top
      applyOrderedBayerDither(frameRgba, REPLAY_GIF_WIDTH, REPLAY_GIF_HEIGHT, 11);
      compositeSprite(frameRgba, REPLAY_GIF_WIDTH, REPLAY_GIF_HEIGHT, getRecSprite(hudCtx, i % 4 < 2), 7, 7);
      const { sprite: cashSprite, cashW } = getCashSprite(hudCtx, kf.dollarsOwed);
      compositeSprite(
        frameRgba,
        REPLAY_GIF_WIDTH,
        REPLAY_GIF_HEIGHT,
        cashSprite,
        REPLAY_GIF_WIDTH - cashW - 9,
        7,
      );
      compositeSprite(
        frameRgba,
        REPLAY_GIF_WIDTH,
        REPLAY_GIF_HEIGHT,
        chyronSprite,
        0,
        REPLAY_GIF_HEIGHT - 28,
      );

      const palette = quantize(frameRgba, REPLAY_MAX_COLORS);
      const indexed = applyPalette(frameRgba, palette);

      gif.writeFrame(indexed, REPLAY_GIF_WIDTH, REPLAY_GIF_HEIGHT, {
        palette,
        delay: REPLAY_GIF_DELAY_MS,
        repeat: 0,
      });
    }
  } finally {
    cam.fov = REPLAY_BASE_FOV;
    cam.updateProjectionMatrix();
    renderer.setRenderTarget(prevTarget);
    renderer.setViewport(_prevViewport);
    renderer.setScissorTest(prevScissorTest);
    renderer.setClearAlpha(prevClearAlpha);
    truck.restoreReplayState(savedTruck);
    police.restoreVisualPoses(savedPolice);
    chopper.restoreVisualPose(savedChopper);
    if (trailer && savedTrailer) trailer.restoreVisualPose(savedTrailer);
    if (rollingLogs && prevLogsVis !== null) rollingLogs.setVisible(prevLogsVis);
    params.updateVisibility(savedTruck.pos);
    params.focusShadowsOn(savedTruck.pos, true);
    params.setReflectorVisible(prevReflectorVis);
  }
}

function finalizeGif(gif: GIFEncoderInstance, frameCount: number, label: string): ExportHighlightGifResult {
  gif.finish();
  const rawBytes = gif.bytesView();
  const copyBytes = new Uint8Array(rawBytes.byteLength);
  copyBytes.set(rawBytes);
  const blob = new Blob([copyBytes.buffer], { type: 'image/gif' });
  return {
    blob,
    bytes: copyBytes,
    frameCount,
    label,
  };
}

async function yieldToMain(): Promise<void> {
  const navScheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (navScheduler && typeof navScheduler.yield === 'function') {
    await navScheduler.yield();
    return;
  }
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Synchronous zero-churn Highlight GIF export (used by QA debug bridge).
 * Reuses pre-allocated render target, RGBA buffer, GIF encoder, and cached HUD sprites.
 */
export function exportHighlightGif(
  params: ExportHighlightGifParams,
): ExportHighlightGifResult | null {
  if (params.clip.frames.length === 0) return null;
  const scratch = ensureScratchResources();
  if (!scratch) return null;

  activeExportId++;
  scratch.gif.reset();
  const chyronSprite = getChyronSprite(scratch.hudCtx, params.clip.label);
  encodeReplayChunk(params, scratch, 0, params.clip.frames.length, chyronSprite);
  return finalizeGif(scratch.gif, params.clip.frames.length, params.clip.label);
}

/**
 * Async chunked zero-churn Highlight GIF export that yields between small frame batches
 * via `scheduler.yield()` (with `setTimeout(0)` fallback) and cancels cleanly when
 * `shouldCancel()` returns true or a newer export starts.
 */
export async function exportHighlightGifAsync(
  params: ExportHighlightGifAsyncParams,
): Promise<ExportHighlightGifResult | null> {
  const total = params.clip.frames.length;
  if (total === 0 || params.shouldCancel?.()) return null;
  const scratch = ensureScratchResources();
  if (!scratch) return null;

  const myExportId = ++activeExportId;
  const isCancelled = () => myExportId !== activeExportId || Boolean(params.shouldCancel?.());
  const chunkSize = Math.max(1, Math.floor(params.chunkSize ?? 2));

  scratch.gif.reset();
  const chyronSprite = getChyronSprite(scratch.hudCtx, params.clip.label);

  for (let start = 0; start < total; start += chunkSize) {
    if (isCancelled()) return null;
    const end = Math.min(total, start + chunkSize);
    encodeReplayChunk(params, scratch, start, end, chyronSprite);
    params.onProgress?.(end, total);
    if (end < total) {
      await yieldToMain();
      if (isCancelled()) return null;
    }
  }

  if (isCancelled()) return null;
  return finalizeGif(scratch.gif, total, params.clip.label);
}

export function canNativeShareHighlightGif(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined' || typeof File === 'undefined') {
    return false;
  }
  const isTouch = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  if (!isTouch || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const probe = new File([new Uint8Array([0x47, 0x49, 0x46])], 'replay.gif', { type: 'image/gif' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

export async function shareOrSaveHighlightGif(
  blob: Blob,
  label: string,
): Promise<'shared' | 'saved' | 'cancelled' | 'failed'> {
  if (!blob || blob.size <= 0 || typeof document === 'undefined') {
    return 'failed';
  }
  try {
    const slug = (label || 'replay')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 24) || 'replay';
    const d = new Date();
    const dateStamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const filename = `im-sorry-${slug}-${dateStamp}.gif`;

    if (canNativeShareHighlightGif()) {
      const file = new File([blob], filename, { type: 'image/gif' });
      try {
        await navigator.share({
          files: [file],
          title: "I'm Sorrry! Replay",
          text: `Caught in 4K on CH.04: ${label}`,
        });
        return 'shared';
      } catch (err) {
        if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') {
          return 'cancelled';
        }
        // Fall through cleanly to browser download on non-abort share failures.
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_REVOKE_DELAY_MS);
    return 'saved';
  } catch {
    return 'failed';
  }
}

export function disposeHighlightGifResources(): void {
  activeExportId++;
  if (sharedRT) {
    sharedRT.dispose();
    sharedRT = null;
  }
  sharedPixels = null;
  sharedFrameRgba = null;
  sharedCam = null;
  sharedGifEncoder = null;
  sharedHudCanvas = null;
  sharedHudCtx = null;
  cachedRecOn = null;
  cachedRecOff = null;
  cachedChyronLabel = null;
  cachedChyronSprite = null;
  cachedCashText = null;
  cachedCashSprite = null;
}
