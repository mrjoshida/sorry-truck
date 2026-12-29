import * as THREE from 'three';
import { PLANET_RADIUS } from '../world/PlanetMath';

export type PhotoFilter = 'dusk' | 'vhs' | 'noir' | 'clean' | 'comic' | 'flir' | 'crt' | 'dashcam';

export interface PhotoFilterOption {
  id: PhotoFilter;
  label: string;
  shortLabel: string;
  index: number;
}

export const PHOTO_FILTERS: readonly PhotoFilterOption[] = [
  { id: 'dusk', label: 'DUSK 35MM', shortLabel: 'DUSK', index: 0 },
  { id: 'vhs', label: 'CH.04 VHS', shortLabel: 'VHS', index: 1 },
  { id: 'noir', label: 'NOIR INK', shortLabel: 'NOIR', index: 2 },
  { id: 'clean', label: 'CLEAN LENS', shortLabel: 'CLEAN', index: 3 },
  { id: 'comic', label: 'COMIC INK', shortLabel: 'COMIC', index: 4 },
  { id: 'flir', label: 'FLIR CH.04', shortLabel: 'FLIR', index: 5 },
  { id: 'crt', label: 'ARCADE CRT', shortLabel: 'CRT', index: 6 },
  { id: 'dashcam', label: 'DASHCAM 98', shortLabel: 'DASH', index: 7 },
] as const;

export const PHOTO_FILTER_INDEX: Readonly<Record<PhotoFilter, number>> = {
  dusk: 0,
  vhs: 1,
  noir: 2,
  clean: 3,
  comic: 4,
  flir: 5,
  crt: 6,
  dashcam: 7,
};

export const BROADCAST_LOOK_STORAGE_KEY = 'sorry_truck_look';

export function isValidPhotoFilter(value: unknown): value is PhotoFilter {
  return typeof value === 'string' && value in PHOTO_FILTER_INDEX;
}

export function loadSavedBroadcastLook(): PhotoFilter {
  try {
    const raw = localStorage.getItem(BROADCAST_LOOK_STORAGE_KEY);
    return isValidPhotoFilter(raw) ? raw : 'dusk';
  } catch {
    return 'dusk';
  }
}

export function saveBroadcastLook(filter: PhotoFilter): void {
  try {
    localStorage.setItem(BROADCAST_LOOK_STORAGE_KEY, filter);
  } catch {
    // Ignore storage quota or privacy errors
  }
}

export function nextBroadcastLook(current: PhotoFilter): PhotoFilter {
  const idx = PHOTO_FILTERS.findIndex((f) => f.id === current);
  const next = (idx + 1) % PHOTO_FILTERS.length;
  return PHOTO_FILTERS[next]?.id ?? 'dusk';
}

export function getBroadcastLookShortLabel(filter: PhotoFilter): string {
  return PHOTO_FILTERS.find((f) => f.id === filter)?.shortLabel ?? 'DUSK';
}

export function getBroadcastLookLabel(filter: PhotoFilter): string {
  return PHOTO_FILTERS.find((f) => f.id === filter)?.label ?? 'DUSK 35MM';
}

export const PHOTO_PITCH_MIN = -0.25;
export const PHOTO_PITCH_MAX = 1.15;
export const PHOTO_DISTANCE_MIN = 6;
export const PHOTO_DISTANCE_MAX = 38;
export const PHOTO_ROLL_MIN = -22;
export const PHOTO_ROLL_MAX = 22;

export const DEFAULT_PHOTO_YAW_OFFSET = 0.52;
export const DEFAULT_PHOTO_PITCH_OFFSET = 0.24;
export const DEFAULT_PHOTO_DISTANCE = 13.5;
export const DEFAULT_PHOTO_ROLL_DEG = 0;
export const DEFAULT_PHOTO_FILTER: PhotoFilter = 'dusk';

const PHOTO_LOOK_HEIGHT = 1.35;
const PHOTO_MIN_SPHERE_CLEARANCE = 0.85;
const PHOTO_YAW_KEY_SPEED = 1.45;
const PHOTO_PITCH_KEY_SPEED = 0.95;
const PHOTO_ZOOM_KEY_SPEED = 12.0;
const PHOTO_DRAG_YAW_SENS = 0.0065;
const PHOTO_DRAG_PITCH_SENS = 0.005;
const PHOTO_WHEEL_ZOOM_SENS = 0.015;
const PHOTO_STYLE_ID = 'photo-mode-styles';
const PHOTO_BAR_ID = 'photo-mode-bar';
const PHOTO_FLASH_ID = 'photo-flash';

export interface PhotoModeState {
  active: boolean;
  yawOffset: number;
  pitchOffset: number;
  distance: number;
  rollDeg: number;
  filter: PhotoFilter;
  stampEnabled: boolean;
}

export type PhotoModeKeyInput = ReadonlySet<string> | Readonly<Record<string, boolean>> | undefined;

export interface PhotoModeOptions {
  root?: HTMLElement;
  canvas?: HTMLCanvasElement | null;
  onActiveChange?: (active: boolean, state: PhotoModeState) => void;
  onFilterChange?: (filter: PhotoFilter, filterIndex: number) => void;
  onSnap?: () => void;
  onBeforeCapture?: () => void;
  onStateChange?: (state: PhotoModeState) => void;
}

// Reusable scratch vectors so render-loop calls allocate zero garbage
const _up = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _ref = new THREE.Vector3();
const _horiz = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _lookDir = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _levelUp = new THREE.Vector3();
const _rollRight = new THREE.Vector3();
const _applyPos = new THREE.Vector3();
const _applyLook = new THREE.Vector3();
const _applyUp = new THREE.Vector3();

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

export function clampPhotoPitch(pitchOffset: number): number {
  return THREE.MathUtils.clamp(
    finiteOr(pitchOffset, DEFAULT_PHOTO_PITCH_OFFSET),
    PHOTO_PITCH_MIN,
    PHOTO_PITCH_MAX,
  );
}

export function clampPhotoDistance(distance: number): number {
  return THREE.MathUtils.clamp(
    finiteOr(distance, DEFAULT_PHOTO_DISTANCE),
    PHOTO_DISTANCE_MIN,
    PHOTO_DISTANCE_MAX,
  );
}

export function clampPhotoRollDeg(rollDeg: number): number {
  return THREE.MathUtils.clamp(
    finiteOr(rollDeg, DEFAULT_PHOTO_ROLL_DEG),
    PHOTO_ROLL_MIN,
    PHOTO_ROLL_MAX,
  );
}

export function filterToIndex(filter: PhotoFilter): number {
  return PHOTO_FILTER_INDEX[filter] ?? 0;
}

export function createDefaultPhotoState(): PhotoModeState {
  return {
    active: false,
    yawOffset: DEFAULT_PHOTO_YAW_OFFSET,
    pitchOffset: DEFAULT_PHOTO_PITCH_OFFSET,
    distance: DEFAULT_PHOTO_DISTANCE,
    rollDeg: DEFAULT_PHOTO_ROLL_DEG,
    filter: DEFAULT_PHOTO_FILTER,
    stampEnabled: true,
  };
}

export function clampPhotoState(state: PhotoModeState): PhotoModeState {
  return {
    active: Boolean(state.active),
    yawOffset: finiteOr(state.yawOffset, DEFAULT_PHOTO_YAW_OFFSET),
    pitchOffset: clampPhotoPitch(state.pitchOffset),
    distance: clampPhotoDistance(state.distance),
    rollDeg: clampPhotoRollDeg(state.rollDeg),
    filter: state.filter in PHOTO_FILTER_INDEX ? state.filter : DEFAULT_PHOTO_FILTER,
    stampEnabled: Boolean(state.stampEnabled),
  };
}

/**
 * Compute camera position, look target, and Dutch-tilted up vector on the curved planet sphere.
 * When `yawOffset === 0`, the camera sits directly behind the truck looking forward.
 * Positive `yawOffset` orbits toward the truck's right side; positive `rollDeg` tilts horizon clockwise.
 */
export function computePhotoCameraPose(
  truckPos: THREE.Vector3,
  truckForward: THREE.Vector3,
  state: PhotoModeState,
  outPos: THREE.Vector3,
  outLook: THREE.Vector3,
  outUp: THREE.Vector3,
): void {
  const truckLenSq = truckPos.lengthSq();
  if (truckLenSq > 1e-8) {
    _up.copy(truckPos).multiplyScalar(1 / Math.sqrt(truckLenSq));
  } else {
    _up.set(0, 1, 0);
  }

  // Parallel-transport truckForward onto tangent plane without allocating
  _fwd.copy(truckForward).addScaledVector(_up, -truckForward.dot(_up));
  if (_fwd.lengthSq() < 1e-8) {
    if (Math.abs(_up.y) < 0.9) {
      _ref.set(0, 1, 0);
    } else {
      _ref.set(1, 0, 0);
    }
    _fwd.crossVectors(_ref, _up);
  }
  _fwd.normalize();

  _right.crossVectors(_fwd, _up).normalize();

  const yaw = finiteOr(state.yawOffset, DEFAULT_PHOTO_YAW_OFFSET);
  const pitch = clampPhotoPitch(state.pitchOffset);
  const distance = clampPhotoDistance(state.distance);
  const rollRad = THREE.MathUtils.degToRad(clampPhotoRollDeg(state.rollDeg));

  const cosPitch = Math.cos(pitch);
  const sinPitch = Math.sin(pitch);

  // Horizontal direction from truck to camera (yaw=0 sits behind truck along -_fwd)
  _horiz
    .set(0, 0, 0)
    .addScaledVector(_fwd, -Math.cos(yaw))
    .addScaledVector(_right, Math.sin(yaw));

  _dir
    .set(0, 0, 0)
    .addScaledVector(_horiz, cosPitch)
    .addScaledVector(_up, sinPitch)
    .normalize();

  outLook.copy(truckPos).addScaledVector(_up, PHOTO_LOOK_HEIGHT);
  outPos.copy(outLook).addScaledVector(_dir, distance);

  // Keep camera above the curved planet road deck on extreme low-angle shots
  if (truckLenSq > 1e-4) {
    const minRadius = Math.max(PLANET_RADIUS + PHOTO_MIN_SPHERE_CLEARANCE, Math.sqrt(truckLenSq) - 0.1);
    const outLen = outPos.length();
    if (outLen > 1e-6 && outLen < minRadius) {
      outPos.multiplyScalar(minRadius / outLen);
    }
  }

  _lookDir.copy(outLook).sub(outPos);
  if (_lookDir.lengthSq() < 1e-8) {
    _lookDir.copy(_fwd);
  } else {
    _lookDir.normalize();
  }

  _camRight.crossVectors(_lookDir, _up);
  if (_camRight.lengthSq() < 1e-6) {
    _camRight.copy(_right);
  } else {
    _camRight.normalize();
  }

  _levelUp.crossVectors(_camRight, _lookDir).normalize();

  // Rodrigues rotation of levelUp around unit lookDir by rollRad (levelUp perp lookDir)
  _rollRight.crossVectors(_lookDir, _levelUp);
  outUp
    .set(0, 0, 0)
    .addScaledVector(_levelUp, Math.cos(rollRad))
    .addScaledVector(_rollRight, Math.sin(rollRad))
    .normalize();
}

function hasKey(keys: PhotoModeKeyInput, code: string): boolean {
  if (!keys) return false;
  if (typeof (keys as ReadonlySet<string>).has === 'function') {
    return (keys as ReadonlySet<string>).has(code);
  }
  return Boolean((keys as Readonly<Record<string, boolean>>)[code]);
}

function formatRollReadout(rollDeg: number): string {
  const rounded = Math.round(rollDeg);
  if (rounded === 0) return '0°';
  return rounded > 0 ? `+${rounded}°` : `${rounded}°`;
}

function formatArchiveStamp(filter: PhotoFilter, now: Date): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  return `CH.04 ARCHIVE · ${filter.toUpperCase()} · ${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawPhotoCornerStamp(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  filter: PhotoFilter,
): void {
  const s = Math.max(0.55, Math.min(1.6, width / 1280));
  const marginX = Math.round(28 * s);
  const marginY = Math.round(26 * s);

  // Crooked cream/ink vinyl bumper sticker in bottom-left
  ctx.save();
  const sw = 232 * s;
  const sh = 66 * s;
  ctx.translate(marginX, height - marginY - sh);
  ctx.rotate(-0.045);

  drawRoundedRect(ctx, 5 * s, 5 * s, sw, sh, 7 * s);
  ctx.fillStyle = '#111317';
  ctx.fill();

  drawRoundedRect(ctx, 0, 0, sw, sh, 7 * s);
  ctx.fillStyle = '#f6f1e1';
  ctx.fill();
  ctx.lineWidth = Math.max(2, 3.5 * s);
  ctx.strokeStyle = '#111317';
  ctx.stroke();

  drawRoundedRect(ctx, 6 * s, 6 * s, sw - 12 * s, sh - 12 * s, 4 * s);
  ctx.lineWidth = Math.max(1, 1.8 * s);
  ctx.strokeStyle = '#d91e26';
  ctx.stroke();

  ctx.fillStyle = '#d91e26';
  ctx.font = `900 ${Math.round(29 * s)}px "Bungee", "Arial Black", Impact, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText("I'm Sorrry!", sw * 0.5, sh * 0.53);
  ctx.restore();

  // Compact CH.04 ARCHIVE timestamp plate in bottom-right
  ctx.save();
  const label = formatArchiveStamp(filter, new Date());
  const fontSize = Math.max(10, Math.round(13 * s));
  ctx.font = `700 ${fontSize}px "Space Mono", "SFMono-Regular", Menlo, monospace`;
  const textW = ctx.measureText(label).width;
  const dotPad = 24 * s;
  const padX = 14 * s;
  const pillW = textW + dotPad + padX;
  const pillH = Math.round(32 * s);
  const px = width - marginX - pillW;
  const py = height - marginY - pillH;

  drawRoundedRect(ctx, px + 3 * s, py + 3 * s, pillW, pillH, 5 * s);
  ctx.fillStyle = '#111317';
  ctx.fill();

  drawRoundedRect(ctx, px, py, pillW, pillH, 5 * s);
  ctx.fillStyle = '#111317';
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, 2 * s);
  ctx.strokeStyle = '#f6f1e1';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(px + 15 * s, py + pillH * 0.5, Math.max(3, 4.5 * s), 0, Math.PI * 2);
  ctx.fillStyle = '#facc15';
  ctx.fill();

  ctx.fillStyle = '#f6f1e1';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, px + dotPad + 2 * s, py + pillH * 0.52);
  ctx.restore();
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

function triggerDownloadUrl(url: string, filename: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

const PHOTO_MODE_CSS = `
#${PHOTO_BAR_ID}.hidden {
  display: none !important;
}

#${PHOTO_BAR_ID} {
  position: fixed;
  left: 50%;
  bottom: max(16px, env(safe-area-inset-bottom, 16px));
  transform: translateX(-50%);
  z-index: 48;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: calc(100vw - 20px);
  padding: 9px 12px 10px;
  background: var(--cream, #f7f3e3);
  color: var(--ink, #111317);
  border: 3px solid var(--ink, #111317);
  border-radius: 6px;
  box-shadow: 5px 5px 0 var(--ink, #111317);
  font-family: var(--font-mono, "Space Mono", ui-monospace, Menlo, monospace);
  pointer-events: auto;
}

#${PHOTO_BAR_ID} .photo-mode-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 6px;
  border-bottom: 2px solid var(--ink, #111317);
}

#${PHOTO_BAR_ID} .photo-mode-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

#${PHOTO_BAR_ID} .photo-mode-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px;
  background: var(--ink, #111317);
  color: var(--cream, #f7f3e3);
  border-radius: 3px;
  font-family: var(--font-display, "Bungee", "Arial Black", sans-serif);
  font-size: 0.68rem;
  letter-spacing: 0.05em;
  white-space: nowrap;
}

#${PHOTO_BAR_ID} .photo-mode-badge-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--hazard-yellow, #facc15);
  display: inline-block;
}

#${PHOTO_BAR_ID} .photo-mode-hint {
  font-size: 0.64rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: #464c56;
  white-space: nowrap;
}

#${PHOTO_BAR_ID} .photo-mode-meta-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}

#${PHOTO_BAR_ID} .photo-roll-readout {
  font-size: 0.66rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  color: var(--ink, #111317);
  min-width: 68px;
  text-align: right;
}

#${PHOTO_BAR_ID} .photo-reset-btn {
  appearance: none;
  border: 2px solid var(--ink, #111317);
  background: transparent;
  color: var(--ink, #111317);
  border-radius: 3px;
  padding: 2px 7px;
  font-family: inherit;
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  cursor: pointer;
}

#${PHOTO_BAR_ID} .photo-reset-btn:hover {
  background: var(--ink, #111317);
  color: var(--cream, #f7f3e3);
}

#${PHOTO_BAR_ID} .photo-mode-controls {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
}

#${PHOTO_BAR_ID} .photo-filter-group {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px;
}

#${PHOTO_BAR_ID} .photo-btn {
  appearance: none;
  border: 2px solid var(--ink, #111317);
  background: #ffffff;
  color: var(--ink, #111317);
  border-radius: 4px;
  padding: 5px 7px;
  font-family: inherit;
  font-size: 0.64rem;
  font-weight: 700;
  letter-spacing: 0.03em;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  box-shadow: 2px 2px 0 var(--ink, #111317);
  transition: transform 0.08s ease, box-shadow 0.08s ease, background-color 0.1s ease;
}

#${PHOTO_BAR_ID} .photo-btn:hover {
  transform: translate(-1px, -1px);
  box-shadow: 3px 3px 0 var(--ink, #111317);
}

#${PHOTO_BAR_ID} .photo-btn:active {
  transform: translate(1px, 1px);
  box-shadow: 1px 1px 0 var(--ink, #111317);
}

#${PHOTO_BAR_ID} .photo-btn.is-active {
  background: var(--hazard-yellow, #facc15);
  color: var(--ink, #111317);
}

#${PHOTO_BAR_ID} .photo-roll-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 4px;
}

#${PHOTO_BAR_ID} .photo-roll-label {
  font-size: 0.64rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--ink, #111317);
  white-space: nowrap;
}

#${PHOTO_BAR_ID} #photo-roll-slider {
  width: 102px;
  accent-color: var(--sorry-red, #d91e26);
  cursor: pointer;
  margin: 0;
}

#${PHOTO_BAR_ID} .photo-snap-btn {
  background: var(--hazard-yellow, #facc15);
  color: var(--ink, #111317);
  font-family: var(--font-display, "Bungee", "Arial Black", sans-serif);
  font-size: 0.7rem;
  letter-spacing: 0.04em;
  padding: 6px 12px;
}

#${PHOTO_BAR_ID} .photo-snap-btn.is-saved {
  background: var(--cash-green, #4ade80);
}

#${PHOTO_BAR_ID} .photo-resume-btn {
  background: var(--ink, #111317);
  color: var(--cream, #f7f3e3);
}

#${PHOTO_BAR_ID} .photo-resume-btn:hover {
  background: var(--sorry-red, #d91e26);
  color: var(--cream, #f7f3e3);
}

#${PHOTO_FLASH_ID} {
  position: fixed;
  inset: 0;
  background: #fffef6;
  opacity: 0;
  pointer-events: none;
  z-index: 60;
  transition: opacity 0.24s ease-out;
}

#${PHOTO_FLASH_ID}.is-flashing {
  opacity: 0.82;
  transition: none;
}

@media (max-width: 820px) {
  #${PHOTO_BAR_ID} {
    bottom: max(10px, env(safe-area-inset-bottom, 10px));
    padding: 8px 9px 9px;
    gap: 6px;
    width: calc(100vw - 16px);
  }

  #${PHOTO_BAR_ID} .photo-mode-hint {
    display: none;
  }

  #${PHOTO_BAR_ID} .photo-mode-controls {
    flex-wrap: wrap;
    gap: 6px;
  }

  #${PHOTO_BAR_ID} .photo-filter-group {
    flex-wrap: wrap;
    justify-content: center;
  }

  #${PHOTO_BAR_ID} .photo-btn {
    padding: 6px 8px;
    font-size: 0.62rem;
  }

  #${PHOTO_BAR_ID} #photo-roll-slider {
    width: 86px;
  }
}
`;

export class PhotoMode {
  private state: PhotoModeState = createDefaultPhotoState();
  private readonly options: PhotoModeOptions;
  private barEl: HTMLElement | null = null;
  private flashEl: HTMLElement | null = null;
  private rollSliderEl: HTMLInputElement | null = null;
  private rollValueEl: HTMLElement | null = null;
  private stampBtnEl: HTMLButtonElement | null = null;
  private snapBtnEl: HTMLButtonElement | null = null;
  private filterBtns = new Map<PhotoFilter, HTMLButtonElement>();
  private boundCanvas: HTMLCanvasElement | null = null;
  private activePointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private savedTimer: number | null = null;
  private flashTimer: number | null = null;
  private listenersAttached = false;
  private disposed = false;

  constructor(options: PhotoModeOptions = {}) {
    this.options = options;
    this.boundCanvas = options.canvas ?? null;
    if (typeof document !== 'undefined') {
      this.ensureDom();
      this.syncDom();
    }
  }

  isActive(): boolean {
    return this.state.active;
  }

  setActive(active: boolean, filter?: PhotoFilter): void {
    const prevActive = this.state.active;
    const prevFilter = this.state.filter;
    this.state.active = Boolean(active);
    if (filter !== undefined && filter in PHOTO_FILTER_INDEX) {
      this.state.filter = filter;
    }

    if (typeof document !== 'undefined' && !this.disposed) {
      this.ensureDom();
      if (this.state.active) {
        this.attachInputListeners();
      } else {
        this.detachInputListeners();
      }
      this.syncDom();
    }

    if (this.state.filter !== prevFilter) {
      this.options.onFilterChange?.(this.state.filter, this.getFilterModeIndex());
    }
    if (this.state.active !== prevActive) {
      this.options.onActiveChange?.(this.state.active, this.getState());
    }
    if (this.state.active !== prevActive || this.state.filter !== prevFilter) {
      this.options.onStateChange?.(this.getState());
    }
  }

  toggle(): boolean {
    this.setActive(!this.state.active);
    return this.state.active;
  }

  setFilter(filter: PhotoFilter): void {
    if (!(filter in PHOTO_FILTER_INDEX)) return;
    if (this.state.filter === filter) return;
    this.state.filter = filter;
    this.syncDom();
    this.options.onFilterChange?.(filter, this.getFilterModeIndex());
    this.options.onStateChange?.(this.getState());
  }

  setRollDeg(rollDeg: number): void {
    const next = clampPhotoRollDeg(rollDeg);
    if (next === this.state.rollDeg) return;
    this.state.rollDeg = next;
    this.syncDom();
    this.options.onStateChange?.(this.getState());
  }

  setStampEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    if (next === this.state.stampEnabled) return;
    this.state.stampEnabled = next;
    this.syncDom();
    this.options.onStateChange?.(this.getState());
  }

  getState(): PhotoModeState {
    return { ...this.state };
  }

  getFilterModeIndex(): number {
    return filterToIndex(this.state.filter);
  }

  applyCamera(
    camera: THREE.Camera,
    truckPos: THREE.Vector3,
    truckForward: THREE.Vector3,
    dt: number,
    keys?: PhotoModeKeyInput,
  ): void {
    const clampedDt = Math.min(Math.max(finiteOr(dt, 0), 0), 0.1);
    if (this.state.active && clampedDt > 0 && keys) {
      let yawDelta = 0;
      let pitchDelta = 0;
      let zoomDelta = 0;

      if (hasKey(keys, 'KeyA') || hasKey(keys, 'ArrowLeft')) yawDelta -= 1;
      if (hasKey(keys, 'KeyD') || hasKey(keys, 'ArrowRight')) yawDelta += 1;
      if (hasKey(keys, 'KeyW') || hasKey(keys, 'ArrowUp')) pitchDelta += 1;
      if (hasKey(keys, 'KeyS') || hasKey(keys, 'ArrowDown')) pitchDelta -= 1;
      if (hasKey(keys, 'KeyQ')) zoomDelta += 1;
      if (hasKey(keys, 'KeyE')) zoomDelta -= 1;

      if (yawDelta !== 0 || pitchDelta !== 0 || zoomDelta !== 0) {
        this.state.yawOffset += yawDelta * PHOTO_YAW_KEY_SPEED * clampedDt;
        this.state.pitchOffset = clampPhotoPitch(
          this.state.pitchOffset + pitchDelta * PHOTO_PITCH_KEY_SPEED * clampedDt,
        );
        this.state.distance = clampPhotoDistance(
          this.state.distance + zoomDelta * PHOTO_ZOOM_KEY_SPEED * clampedDt,
        );
      }
    }

    computePhotoCameraPose(truckPos, truckForward, this.state, _applyPos, _applyLook, _applyUp);
    camera.position.copy(_applyPos);
    camera.up.copy(_applyUp);
    camera.lookAt(_applyLook);
    camera.updateMatrixWorld();
  }

  async capturePng(sourceCanvas?: HTMLCanvasElement | null): Promise<boolean> {
    if (typeof document === 'undefined') return false;
    const targetCanvas =
      sourceCanvas ?? this.boundCanvas ?? (document.querySelector('#game-canvas') as HTMLCanvasElement | null);
    if (!targetCanvas || targetCanvas.width <= 0 || targetCanvas.height <= 0) return false;

    this.options.onBeforeCapture?.();

    const out = document.createElement('canvas');
    out.width = targetCanvas.width;
    out.height = targetCanvas.height;
    const ctx = out.getContext('2d');
    if (!ctx) return false;

    try {
      ctx.drawImage(targetCanvas, 0, 0, out.width, out.height);
    } catch {
      return false;
    }

    if (this.state.stampEnabled) {
      drawPhotoCornerStamp(ctx, out.width, out.height, this.state.filter);
    }

    const blob = await canvasToPngBlob(out);
    const filename = `im-sorry-photo-${this.state.filter}-${Date.now()}.png`;
    let downloaded = false;

    try {
      if (blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const objectUrl = URL.createObjectURL(blob);
        triggerDownloadUrl(objectUrl, filename);
        if (typeof window !== 'undefined') {
          window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
        }
        downloaded = true;
      } else if (typeof out.toDataURL === 'function') {
        triggerDownloadUrl(out.toDataURL('image/png'), filename);
        downloaded = true;
      }
    } catch {
      downloaded = false;
    }

    if (downloaded) {
      this.options.onSnap?.();
      this.triggerShutterFeedback();
    }

    return downloaded;
  }

  reset(): void {
    const prevFilter = this.state.filter;
    const keepActive = this.state.active;
    this.state = {
      ...createDefaultPhotoState(),
      active: keepActive,
    };
    this.syncDom();
    if (this.state.filter !== prevFilter) {
      this.options.onFilterChange?.(this.state.filter, this.getFilterModeIndex());
    }
    this.options.onStateChange?.(this.getState());
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detachInputListeners();
    if (typeof window !== 'undefined') {
      if (this.savedTimer !== null) {
        window.clearTimeout(this.savedTimer);
        this.savedTimer = null;
      }
      if (this.flashTimer !== null) {
        window.clearTimeout(this.flashTimer);
        this.flashTimer = null;
      }
    }
    this.barEl?.remove();
    this.barEl = null;
    this.flashEl?.remove();
    this.flashEl = null;
    this.filterBtns.clear();
    this.rollSliderEl = null;
    this.rollValueEl = null;
    this.stampBtnEl = null;
    this.snapBtnEl = null;
    if (typeof document !== 'undefined' && !document.getElementById(PHOTO_BAR_ID)) {
      document.getElementById(PHOTO_STYLE_ID)?.remove();
    }
  }

  private ensureDom(): void {
    if (this.barEl || typeof document === 'undefined') return;

    if (!document.getElementById(PHOTO_STYLE_ID) && document.head) {
      const style = document.createElement('style');
      style.id = PHOTO_STYLE_ID;
      style.textContent = PHOTO_MODE_CSS;
      document.head.appendChild(style);
    }

    const mountRoot = this.options.root ?? document.body;
    if (!mountRoot) return;

    const bar = document.createElement('div');
    bar.id = PHOTO_BAR_ID;
    bar.className = 'photo-mode-bar hidden';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Photo mode controls');
    bar.innerHTML = `
      <div class="photo-mode-meta">
        <div class="photo-mode-title-wrap">
          <span class="photo-mode-badge"><span class="photo-mode-badge-dot"></span>PHOTO MODE</span>
          <span class="photo-mode-hint">DRAG ORBIT · SCROLL ZOOM · WASD</span>
        </div>
        <div class="photo-mode-meta-right">
          <span class="photo-roll-readout" id="photo-roll-value">TILT 0°</span>
          <button type="button" class="photo-reset-btn" id="photo-reset-btn">RESET</button>
        </div>
      </div>
      <div class="photo-mode-controls">
        <div class="photo-filter-group" role="group" aria-label="Color filters">
          ${PHOTO_FILTERS.map(
            (f) =>
              `<button type="button" class="photo-btn photo-filter-btn" data-photo-filter="${f.id}" aria-pressed="false">${f.label}</button>`,
          ).join('')}
        </div>
        <label class="photo-roll-group" for="photo-roll-slider">
          <span class="photo-roll-label">TILT</span>
          <input id="photo-roll-slider" type="range" min="${PHOTO_ROLL_MIN}" max="${PHOTO_ROLL_MAX}" step="1" value="${DEFAULT_PHOTO_ROLL_DEG}" aria-label="Camera tilt angle" />
        </label>
        <button type="button" class="photo-btn photo-stamp-btn" id="photo-stamp-btn" aria-pressed="true">STAMP: ON</button>
        <button type="button" class="photo-btn photo-snap-btn" id="photo-snap-btn">SNAP PNG</button>
        <button type="button" class="photo-btn photo-resume-btn" id="photo-resume-btn">RESUME</button>
      </div>
    `;
    mountRoot.appendChild(bar);
    this.barEl = bar;

    const flash = document.createElement('div');
    flash.id = PHOTO_FLASH_ID;
    flash.setAttribute('aria-hidden', 'true');
    mountRoot.appendChild(flash);
    this.flashEl = flash;

    this.rollSliderEl = bar.querySelector('#photo-roll-slider');
    this.rollValueEl = bar.querySelector('#photo-roll-value');
    this.stampBtnEl = bar.querySelector('#photo-stamp-btn');
    this.snapBtnEl = bar.querySelector('#photo-snap-btn');

    for (const f of PHOTO_FILTERS) {
      const btn = bar.querySelector<HTMLButtonElement>(`[data-photo-filter="${f.id}"]`);
      if (btn) {
        this.filterBtns.set(f.id, btn);
        btn.addEventListener('click', () => this.setFilter(f.id));
      }
    }

    this.rollSliderEl?.addEventListener('input', () => {
      if (!this.rollSliderEl) return;
      this.setRollDeg(Number(this.rollSliderEl.value));
    });

    this.stampBtnEl?.addEventListener('click', () => {
      this.setStampEnabled(!this.state.stampEnabled);
    });

    this.snapBtnEl?.addEventListener('click', () => {
      void this.capturePng();
    });

    bar.querySelector<HTMLButtonElement>('#photo-reset-btn')?.addEventListener('click', () => {
      this.reset();
    });

    bar.querySelector<HTMLButtonElement>('#photo-resume-btn')?.addEventListener('click', () => {
      this.setActive(false);
    });
  }

  private syncDom(): void {
    if (!this.barEl) return;
    this.barEl.classList.toggle('hidden', !this.state.active);

    for (const [id, btn] of this.filterBtns.entries()) {
      const active = id === this.state.filter;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    if (this.rollSliderEl) {
      this.rollSliderEl.value = String(Math.round(this.state.rollDeg));
    }
    if (this.rollValueEl) {
      this.rollValueEl.textContent = `TILT ${formatRollReadout(this.state.rollDeg)}`;
    }
    if (this.stampBtnEl) {
      this.stampBtnEl.classList.toggle('is-active', this.state.stampEnabled);
      this.stampBtnEl.setAttribute('aria-pressed', this.state.stampEnabled ? 'true' : 'false');
      this.stampBtnEl.textContent = this.state.stampEnabled ? 'STAMP: ON' : 'STAMP: OFF';
    }
  }

  private triggerShutterFeedback(): void {
    if (typeof window === 'undefined') return;

    if (this.flashEl) {
      this.flashEl.classList.add('is-flashing');
      if (this.flashTimer !== null) window.clearTimeout(this.flashTimer);
      window.requestAnimationFrame(() => {
        this.flashTimer = window.setTimeout(() => {
          this.flashEl?.classList.remove('is-flashing');
          this.flashTimer = null;
        }, 30);
      });
    }

    if (this.snapBtnEl) {
      this.snapBtnEl.classList.add('is-saved');
      this.snapBtnEl.textContent = 'SAVED!';
      if (this.savedTimer !== null) window.clearTimeout(this.savedTimer);
      this.savedTimer = window.setTimeout(() => {
        if (this.snapBtnEl) {
          this.snapBtnEl.classList.remove('is-saved');
          this.snapBtnEl.textContent = 'SNAP PNG';
        }
        this.savedTimer = null;
      }, 950);
    }
  }

  private resolveCanvasTarget(): HTMLCanvasElement | null {
    if (this.boundCanvas) return this.boundCanvas;
    if (typeof document === 'undefined') return null;
    const found = document.querySelector('#game-canvas');
    return found instanceof HTMLCanvasElement ? found : null;
  }

  private attachInputListeners(): void {
    if (this.listenersAttached || typeof window === 'undefined') return;
    this.listenersAttached = true;
    const canvas = this.resolveCanvasTarget();
    const pointerTarget: EventTarget = canvas ?? window;
    this.boundCanvas = canvas;
    pointerTarget.addEventListener('pointerdown', this.onPointerDown as EventListener);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    window.addEventListener('wheel', this.onWheel, { passive: false });
  }

  private detachInputListeners(): void {
    if (!this.listenersAttached || typeof window === 'undefined') return;
    this.listenersAttached = false;
    this.activePointerId = null;
    const pointerTarget: EventTarget = this.boundCanvas ?? window;
    pointerTarget.removeEventListener('pointerdown', this.onPointerDown as EventListener);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('wheel', this.onWheel);
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.state.active) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as Node | null;
    if (target && this.barEl?.contains(target)) return;
    this.activePointerId = e.pointerId;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    const canvas = this.boundCanvas;
    if (canvas && typeof canvas.setPointerCapture === 'function') {
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointers without capture support
      }
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.state.active || this.activePointerId !== e.pointerId) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    this.state.yawOffset -= dx * PHOTO_DRAG_YAW_SENS;
    this.state.pitchOffset = clampPhotoPitch(this.state.pitchOffset + dy * PHOTO_DRAG_PITCH_SENS);
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (this.activePointerId !== e.pointerId) return;
    this.activePointerId = null;
  };

  private onWheel = (e: WheelEvent): void => {
    if (!this.state.active) return;
    const target = e.target as Node | null;
    if (target && this.barEl?.contains(target)) return;
    e.preventDefault();
    this.state.distance = clampPhotoDistance(this.state.distance + e.deltaY * PHOTO_WHEEL_ZOOM_SENS);
  };
}
