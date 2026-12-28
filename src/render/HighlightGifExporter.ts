import * as THREE from 'three';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import type { HighlightClip } from '../core/HighlightRecorder';
import { parallelTransportForward } from '../world/PlanetMath';
import type { SorryTruck } from '../entities/SorryTruck';
import type { PoliceDirector } from '../entities/PoliceDirector';
import type { NewsChopper } from '../entities/NewsChopper';

export const REPLAY_GIF_WIDTH = 384;
export const REPLAY_GIF_HEIGHT = 216;
export const REPLAY_GIF_DELAY_MS = 85;
const REPLAY_MAX_COLORS = 128;
const REPLAY_BASE_FOV = 48;

export interface DitherSkipRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Precomputed 4x4 ordered Bayer threshold matrix normalized to [-0.5, +0.5).
const BAYER_4X4_NORM = new Float32Array([
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
].map((v) => (v + 0.5) / 16 - 0.5));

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

// Precomputed sRGB LUT for converting UnsignedByteType linear render-target readback pixels.
const LINEAR_TO_SRGB_LUT = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  const lin = Math.min(1, (i / 255) * 1.12);
  LINEAR_TO_SRGB_LUT[i] = Math.round(Math.pow(lin, 1 / 2.2) * 255);
}

let sharedRT: THREE.WebGLRenderTarget | null = null;
let sharedPixels: Uint8Array | null = null;
let sharedCanvas: HTMLCanvasElement | null = null;
let sharedCtx: CanvasRenderingContext2D | null = null;
let sharedImageData: ImageData | null = null;
let sharedCam: THREE.PerspectiveCamera | null = null;

function ensureScratchResources(): {
  rt: THREE.WebGLRenderTarget;
  pixels: Uint8Array;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  imageData: ImageData;
  cam: THREE.PerspectiveCamera;
} | null {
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
    sharedPixels = new Uint8Array(REPLAY_GIF_WIDTH * REPLAY_GIF_HEIGHT * 4);
  }
  if (!sharedCanvas) {
    sharedCanvas = document.createElement('canvas');
    sharedCanvas.width = REPLAY_GIF_WIDTH;
    sharedCanvas.height = REPLAY_GIF_HEIGHT;
  }
  if (!sharedCtx) {
    sharedCtx = sharedCanvas.getContext('2d', { willReadFrequently: true });
    if (!sharedCtx) return null;
  }
  if (!sharedImageData) {
    sharedImageData = sharedCtx.createImageData(REPLAY_GIF_WIDTH, REPLAY_GIF_HEIGHT);
  }
  if (!sharedCam) {
    sharedCam = new THREE.PerspectiveCamera(48, REPLAY_GIF_WIDTH / REPLAY_GIF_HEIGHT, 0.25, 650);
    sharedCam.layers.enable(0);
    sharedCam.layers.enable(1);
  }

  return {
    rt: sharedRT,
    pixels: sharedPixels,
    canvas: sharedCanvas,
    ctx: sharedCtx,
    imageData: sharedImageData,
    cam: sharedCam,
  };
}

function stampBroadcastOverlay(
  ctx: CanvasRenderingContext2D,
  frameIdx: number,
  label: string,
  dollarsOwed: number,
  impactFlash = 0,
): DitherSkipRect[] {
  const w = REPLAY_GIF_WIDTH;
  const h = REPLAY_GIF_HEIGHT;

  // Warm radial impact-flash glow underneath crisp HUD chrome so text stays high-contrast
  const flash = Number.isFinite(impactFlash) ? Math.max(0, Math.min(1, impactFlash)) : 0;
  if (flash > 0.02) {
    const prevOp = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = 'screen';
    const flashGrad = ctx.createRadialGradient(
      w * 0.5,
      h * 0.46,
      h * 0.05,
      w * 0.5,
      h * 0.46,
      w * 0.58,
    );
    flashGrad.addColorStop(0, `rgba(255, 224, 150, ${(flash * 0.42).toFixed(3)})`);
    flashGrad.addColorStop(0.55, `rgba(255, 138, 61, ${(flash * 0.22).toFixed(3)})`);
    flashGrad.addColorStop(1, 'rgba(255, 96, 36, 0)');
    ctx.fillStyle = flashGrad;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = prevOp;
  }

  // Subtle scanline/vignette edge framing for authentic CH.04 dash/helicam vibe
  const vig = ctx.createRadialGradient(w * 0.5, h * 0.5, h * 0.34, w * 0.5, h * 0.5, w * 0.62);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(5,8,14,0.42)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);

  // Top-left CH.04 REPLAY badge with blinking red REC dot
  ctx.fillStyle = 'rgba(10, 14, 20, 0.86)';
  ctx.fillRect(8, 8, 114, 22);
  ctx.strokeStyle = '#f7f3e3';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(8, 8, 114, 22);

  if (frameIdx % 4 < 2) {
    ctx.fillStyle = '#ff2a3c';
    ctx.beginPath();
    ctx.arc(20, 19, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#f7f3e3';
  ctx.font = 'bold 11px "Space Mono", Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('CH.04 REPLAY', 30, 19.5);

  // Top-right cash owed counter
  const cashText = `$${Math.max(0, Math.round(dollarsOwed)).toLocaleString()}`;
  ctx.font = 'bold 11px "Space Mono", Menlo, monospace';
  const cashW = Math.min(130, Math.max(66, ctx.measureText(cashText).width + 14));
  ctx.fillStyle = 'rgba(10, 14, 20, 0.86)';
  ctx.fillRect(w - cashW - 8, 8, cashW, 22);
  ctx.strokeStyle = '#4ade80';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(w - cashW - 8, 8, cashW, 22);
  ctx.fillStyle = '#4ade80';
  ctx.textAlign = 'right';
  ctx.fillText(cashText, w - 14, 19.5);

  // Bottom broadcast chyron bar
  ctx.fillStyle = 'rgba(10, 14, 20, 0.88)';
  ctx.fillRect(0, h - 28, w, 28);
  ctx.fillStyle = '#d91e26';
  ctx.fillRect(0, h - 28, 6, 28);
  ctx.fillStyle = '#facc15';
  ctx.fillRect(0, h - 28, w, 2);

  const safeLabel = (label || 'HIGHWAY MAYHEM').slice(0, 28).toUpperCase();
  ctx.fillStyle = '#facc15';
  ctx.font = 'bold 12px "Bungee", "Arial Black", Impact, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(safeLabel, 13, h - 13);

  ctx.fillStyle = '#f7f3e3';
  ctx.font = 'bold 10px "Space Mono", Menlo, monospace';
  ctx.textAlign = 'right';
  ctx.fillText("I'M SORRRY!", w - 10, h - 13);

  return [
    { x: 7, y: 7, w: 117, h: 25 },
    { x: Math.floor(w - cashW - 9), y: 7, w: Math.ceil(cashW + 3), h: 25 },
    { x: 0, y: h - 28, w, h: 28 },
  ];
}

export interface ExportHighlightGifParams {
  clip: HighlightClip;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  truck: SorryTruck;
  police: PoliceDirector;
  chopper: NewsChopper;
  updateVisibility: (pos: THREE.Vector3) => void;
  focusShadowsOn: (pos: THREE.Vector3, refresh: boolean) => void;
  setReflectorVisible: (visible: boolean) => void;
  getLiveReflectorVisible: () => boolean;
}

export interface ExportHighlightGifResult {
  blob: Blob;
  bytes: Uint8Array;
  frameCount: number;
  label: string;
}

/**
 * Re-renders the recorded peak highlight window from a low-angle Front-3/4 Hero
 * Action Camera into an offscreen RGBA8 WebGLRenderTarget and encodes it client-side
 * into a looping animated GIF via gifenc. Restores all live scene state in finally.
 */
export function exportHighlightGif(
  params: ExportHighlightGifParams,
): ExportHighlightGifResult | null {
  if (params.clip.frames.length === 0) return null;
  const scratch = ensureScratchResources();
  if (!scratch) return null;

  const { rt, pixels, ctx, imageData, cam } = scratch;
  const { renderer, scene, truck, police, chopper } = params;

  const prevTarget = renderer.getRenderTarget();
  const prevScissorTest = renderer.getScissorTest();
  const prevViewport = new THREE.Vector4();
  renderer.getViewport(prevViewport);
  const prevClearAlpha = renderer.getClearAlpha();
  const prevReflectorVis = params.getLiveReflectorVisible();
  const savedTruck = truck.saveReplayState();
  const savedPolice = police.saveVisualPoses();
  const savedChopper = chopper.saveVisualPose();

  const gif = GIFEncoder();
  const frames = params.clip.frames;
  const total = frames.length;
  const tmpPos = new THREE.Vector3();
  const tmpFwd = new THREE.Vector3();
  const tmpUp = new THREE.Vector3();
  const tmpRight = new THREE.Vector3();
  const tmpCamUp = new THREE.Vector3();
  const tmpCamPos = new THREE.Vector3();
  const tmpLook = new THREE.Vector3();
  const peakIdx = Math.max(0, Math.min(total - 1, params.clip.peakIdx ?? 0));

  try {
    params.setReflectorVisible(false);
    renderer.setScissorTest(false);
    renderer.setClearAlpha(1.0);
    renderer.setRenderTarget(rt);
    renderer.setViewport(0, 0, REPLAY_GIF_WIDTH, REPLAY_GIF_HEIGHT);

    for (let i = 0; i < total; i++) {
      const kf = frames[i];
      truck.applyReplayPose(kf.truck);
      police.applyReplayPoses(kf.police, i);
      chopper.applyReplayPose(kf.chopper);

      tmpPos.set(kf.truck.pos[0], kf.truck.pos[1], kf.truck.pos[2]);
      tmpUp.copy(tmpPos).normalize();
      tmpFwd.set(kf.truck.forward[0], kf.truck.forward[1], kf.truck.forward[2]);
      const safeFwd = parallelTransportForward(tmpFwd, tmpUp);
      tmpRight.crossVectors(safeFwd, tmpUp).normalize();

      // Gentle dynamic Front-3/4 Hero Action Camera with peak-frame dolly-in and slight Dutch tilt
      const t = total > 1 ? i / (total - 1) : 0;
      const peakWeight = Math.exp(-Math.pow((i - peakIdx) / 3.6, 2));
      const dollyScale = 1 - peakWeight * 0.13;
      const sideOff = (5.4 + Math.sin(t * Math.PI * 1.4) * 0.9) * dollyScale;
      const fwdOff = (8.4 - Math.sin(t * Math.PI) * 0.7) * dollyScale;
      const upOff = 2.55 + Math.min(1.6, kf.truck.altitude * 0.12);
      const dutchRad = peakWeight * 0.075;

      tmpCamPos
        .copy(tmpPos)
        .addScaledVector(safeFwd, fwdOff)
        .addScaledVector(tmpRight, sideOff)
        .addScaledVector(tmpUp, upOff);
      tmpLook
        .copy(tmpPos)
        .addScaledVector(safeFwd, -1.35)
        .addScaledVector(tmpUp, 1.65);

      tmpCamUp
        .copy(tmpUp)
        .multiplyScalar(Math.cos(dutchRad))
        .addScaledVector(tmpRight, Math.sin(dutchRad))
        .normalize();

      cam.fov = REPLAY_BASE_FOV - peakWeight * 4.5;
      cam.updateProjectionMatrix();
      cam.up.copy(tmpCamUp);
      cam.position.copy(tmpCamPos);
      cam.lookAt(tmpLook);
      cam.updateMatrixWorld();

      params.updateVisibility(tmpPos);
      params.focusShadowsOn(tmpPos, i === 0 || i % 6 === 0);

      renderer.clear();
      renderer.render(scene, cam);
      renderer.readRenderTargetPixels(rt, 0, 0, REPLAY_GIF_WIDTH, REPLAY_GIF_HEIGHT, pixels);

      // Flip Y into 2D ImageData and convert linear RGBA8 -> sRGB
      const dst = imageData.data;
      const rowStride = REPLAY_GIF_WIDTH * 4;
      for (let y = 0; y < REPLAY_GIF_HEIGHT; y++) {
        const srcRow = (REPLAY_GIF_HEIGHT - 1 - y) * rowStride;
        const dstRow = y * rowStride;
        for (let x = 0; x < rowStride; x += 4) {
          dst[dstRow + x] = LINEAR_TO_SRGB_LUT[pixels[srcRow + x]];
          dst[dstRow + x + 1] = LINEAR_TO_SRGB_LUT[pixels[srcRow + x + 1]];
          dst[dstRow + x + 2] = LINEAR_TO_SRGB_LUT[pixels[srcRow + x + 2]];
          dst[dstRow + x + 3] = 255;
        }
      }

      ctx.putImageData(imageData, 0, 0);
      const hudRects = stampBroadcastOverlay(
        ctx,
        i,
        params.clip.label,
        kf.dollarsOwed,
        kf.impactFlash ?? 0,
      );

      const stamped = ctx.getImageData(0, 0, REPLAY_GIF_WIDTH, REPLAY_GIF_HEIGHT).data;
      applyOrderedBayerDither(stamped, REPLAY_GIF_WIDTH, REPLAY_GIF_HEIGHT, 11, hudRects);
      const palette = quantize(stamped, REPLAY_MAX_COLORS);
      const indexed = applyPalette(stamped, palette);

      gif.writeFrame(indexed, REPLAY_GIF_WIDTH, REPLAY_GIF_HEIGHT, {
        palette,
        delay: REPLAY_GIF_DELAY_MS,
        repeat: 0,
      });
    }

    gif.finish();
    const rawBytes = gif.bytes();
    const copyBytes = new Uint8Array(rawBytes.byteLength);
    copyBytes.set(rawBytes);
    const blob = new Blob([copyBytes.buffer], { type: 'image/gif' });
    return {
      blob,
      bytes: copyBytes,
      frameCount: total,
      label: params.clip.label,
    };
  } finally {
    cam.fov = REPLAY_BASE_FOV;
    cam.updateProjectionMatrix();
    renderer.setRenderTarget(prevTarget);
    renderer.setViewport(prevViewport);
    renderer.setScissorTest(prevScissorTest);
    renderer.setClearAlpha(prevClearAlpha);
    truck.restoreReplayState(savedTruck);
    police.restoreVisualPoses(savedPolice);
    chopper.restoreVisualPose(savedChopper);
    params.updateVisibility(savedTruck.pos);
    params.focusShadowsOn(savedTruck.pos, true);
    params.setReflectorVisible(prevReflectorVis);
  }
}

export async function shareOrSaveHighlightGif(
  blob: Blob,
  label: string,
): Promise<'shared' | 'saved' | 'cancelled' | 'failed'> {
  try {
    const slug = (label || 'replay')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 24) || 'replay';
    const d = new Date();
    const dateStamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const filename = `im-sorry-${slug}-${dateStamp}.gif`;

    const isTouch =
      typeof window !== 'undefined' &&
      (window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window);

    if (isTouch && typeof navigator !== 'undefined' && typeof File !== 'undefined') {
      const file = new File([blob], filename, { type: 'image/gif' });
      const canShare =
        typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
      if (canShare && typeof navigator.share === 'function') {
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
        }
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    return 'saved';
  } catch {
    return 'failed';
  }
}

export function disposeHighlightGifResources(): void {
  if (sharedRT) {
    sharedRT.dispose();
    sharedRT = null;
  }
  sharedPixels = null;
  sharedCanvas = null;
  sharedCtx = null;
  sharedImageData = null;
  sharedCam = null;
}
