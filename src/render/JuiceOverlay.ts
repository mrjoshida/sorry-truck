import * as THREE from 'three';

interface PopupSlot {
  active: boolean;
  wx: number;
  wy: number;
  wz: number;
  text: string;
  color: string;
  age: number;
  life: number;
  driftX: number;
  driftY: number;
  rot: number;
  sx: number;
  sy: number;
  scale: number;
  alpha: number;
  boxW: number;
  boxH: number;
}

interface SpeedStreak {
  angle: number;
  innerFrac: number;
  lengthFrac: number;
  widthPx: number;
  phase: number;
}

const POPUP_POOL_SIZE = 24;
const MAX_ACTIVE_POPUPS = 4;
const POPUP_LIFE_SEC = 0.95;
const STREAK_COUNT = 28;
const SPEED_THRESHOLD = 0.78;
const FONT_FAMILY = "'Bungee', 'Arial Black', Impact, sans-serif";

const STAGGER_X = [-120, 120, -45, 45];

/**
 * Lightweight 2D Canvas overlay for world-space floating comic popups (+$, TIMBER!!, HONK!!)
 * and radial speed lines. Resizes strictly via ResizeObserver (zero forced layout per frame).
 */
export class JuiceOverlay {
  private readonly mountRoot: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly resizeObserver: ResizeObserver | null = null;
  private readonly onWindowResize: (() => void) | null = null;

  private cssWidth = 1;
  private cssHeight = 1;
  private dpr = 1;
  private boostFlash = 0;
  private speedTime = 0;
  private canvasCleared = true;
  private staggerCursor = 0;

  private readonly popups: PopupSlot[] = [];
  private readonly visibleIndices: number[] = [];
  private readonly streaks: SpeedStreak[] = [];
  private readonly _proj = new THREE.Vector3();

  constructor(mountRoot: HTMLElement) {
    this.mountRoot = mountRoot;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'juice-overlay-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.canvas.style.position = 'absolute';
    this.canvas.style.inset = '0';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.pointerEvents = 'none';
    this.canvas.style.zIndex = '9';
    this.canvas.style.display = 'block';

    this.ctx = this.canvas.getContext('2d');
    this.mountRoot.appendChild(this.canvas);

    for (let i = 0; i < POPUP_POOL_SIZE; i++) {
      this.popups.push({
        active: false,
        wx: 0,
        wy: 0,
        wz: 0,
        text: '',
        color: '#facc15',
        age: 0,
        life: POPUP_LIFE_SEC,
        driftX: 0,
        driftY: 64,
        rot: 0,
        sx: 0,
        sy: 0,
        scale: 1,
        alpha: 1,
        boxW: 120,
        boxH: 34,
      });
    }

    // Deterministic jittered radial streak ring around screen edges
    for (let i = 0; i < STREAK_COUNT; i++) {
      const baseAngle = (i / STREAK_COUNT) * Math.PI * 2;
      const hash = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
      const frac = hash - Math.floor(hash);
      const hash2 = Math.sin(i * 39.3468 + 11.135) * 24634.6345;
      const frac2 = hash2 - Math.floor(hash2);
      this.streaks.push({
        angle: baseAngle + (frac - 0.5) * 0.14,
        innerFrac: 0.64 + frac2 * 0.16,
        lengthFrac: 0.24 + frac * 0.2,
        widthPx: 1.8 + frac2 * 2.4,
        phase: frac * Math.PI * 2,
      });
    }

    this.applySize(mountRoot.clientWidth || window.innerWidth, mountRoot.clientHeight || window.innerHeight);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        this.applySize(entry.contentRect.width, entry.contentRect.height);
      });
      this.resizeObserver.observe(mountRoot);
    } else {
      this.onWindowResize = () => {
        this.applySize(window.innerWidth, window.innerHeight);
      };
      window.addEventListener('resize', this.onWindowResize);
    }
  }

  private applySize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === this.cssWidth && h === this.cssHeight && dpr === this.dpr) return;
    this.cssWidth = w;
    this.cssHeight = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    if (this.ctx) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  spawnPopup(worldPos: THREE.Vector3, text: string, color = '#facc15'): void {
    if (!text) return;
    let activeCount = 0;
    let oldestActive: PopupSlot | null = null;
    let freeSlot: PopupSlot | null = null;
    for (let i = 0; i < this.popups.length; i++) {
      const candidate = this.popups[i];
      if (candidate.active) {
        activeCount++;
        if (!oldestActive || candidate.age > oldestActive.age) {
          oldestActive = candidate;
        }
      } else if (!freeSlot) {
        freeSlot = candidate;
      }
    }

    const slot =
      activeCount >= MAX_ACTIVE_POPUPS && oldestActive
        ? oldestActive
        : (freeSlot ?? oldestActive ?? this.popups[0]);

    slot.active = true;
    slot.wx = worldPos.x;
    slot.wy = worldPos.y;
    slot.wz = worldPos.z;
    slot.text = text;
    slot.color = color;
    slot.age = 0;
    slot.life = POPUP_LIFE_SEC;
    const lane = this.staggerCursor % STAGGER_X.length;
    this.staggerCursor += 1;
    slot.driftX = STAGGER_X[lane];
    slot.driftY = 74 + (lane % 3) * 16;
    slot.rot = (lane % 2 === 0 ? -1 : 1) * (0.03 + (lane % 3) * 0.018);
  }

  triggerBoostLines(strength = 1.0): void {
    const clamped = Number.isFinite(strength) ? Math.min(Math.max(strength, 0.2), 1.4) : 1.0;
    this.boostFlash = Math.max(this.boostFlash, clamped);
  }

  clear(): void {
    for (let i = 0; i < this.popups.length; i++) {
      this.popups[i].active = false;
    }
    this.boostFlash = 0;
    if (this.ctx && !this.canvasCleared) {
      this.ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
      this.canvasCleared = true;
    }
  }

  render(dt: number, camera: THREE.Camera, speed01: number, active: boolean): void {
    const ctx = this.ctx;
    if (!ctx) return;

    if (!active) {
      if (this.boostFlash > 0) this.boostFlash = 0;
      if (!this.canvasCleared) {
        ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
        this.canvasCleared = true;
      }
      return;
    }

    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    this.speedTime += safeDt * 18.0;
    if (this.boostFlash > 0) {
      this.boostFlash = Math.max(0, this.boostFlash - safeDt * 2.25);
    }

    const speedRatio =
      speed01 > SPEED_THRESHOLD ? Math.min(1, (speed01 - SPEED_THRESHOLD) / (1 - SPEED_THRESHOLD)) : 0;
    const lineIntensity = Math.max(speedRatio * 0.78, this.boostFlash);

    let hasActivePopup = false;
    for (let i = 0; i < this.popups.length; i++) {
      const p = this.popups[i];
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
      } else {
        hasActivePopup = true;
      }
    }

    const drawLines = lineIntensity > 0.05;
    if (!hasActivePopup && !drawLines) {
      if (!this.canvasCleared) {
        ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
        this.canvasCleared = true;
      }
      return;
    }

    ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
    this.canvasCleared = false;

    const w = this.cssWidth;
    const h = this.cssHeight;

    // 1. Radial Comic Speed Lines around perimeter
    if (drawLines) {
      const cx = w * 0.5;
      const cy = h * 0.5;
      const maxR = Math.hypot(cx, cy);
      ctx.save();
      ctx.translate(cx, cy);
      for (let i = 0; i < this.streaks.length; i++) {
        const s = this.streaks[i];
        const flicker = 0.55 + 0.45 * Math.sin(this.speedTime + s.phase);
        const alpha = Math.min(0.58, lineIntensity * flicker * 0.48);
        if (alpha < 0.04) continue;

        const r0 = maxR * (s.innerFrac + 0.05 * Math.sin(this.speedTime * 0.9 + s.phase * 2));
        const r1 = r0 + maxR * s.lengthFrac * (0.7 + 0.55 * lineIntensity);
        const cos = Math.cos(s.angle);
        const sin = Math.sin(s.angle);
        const perpX = -sin * s.widthPx * (0.75 + 0.45 * lineIntensity);
        const perpY = cos * s.widthPx * (0.75 + 0.45 * lineIntensity);

        ctx.fillStyle = `rgba(247, 243, 227, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(cos * r0, sin * r0);
        ctx.lineTo(cos * r1 + perpX, sin * r1 + perpY);
        ctx.lineTo(cos * r1 - perpX, sin * r1 - perpY);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // 2. World-Space Floating Comic Popups with screen-space de-overlap relaxation
    if (hasActivePopup) {
      const isCompact = w < 640;
      const baseFontPx = isCompact ? 18 : 25;
      const charPx = isCompact ? 12.5 : 17.5;
      const baseRowH = isCompact ? 28 : 38;
      const minY = isCompact ? 218 : 80;
      const maxY = h - (isCompact ? 196 : 92);
      const missionGuardRight = isCompact ? 214 : 252;
      const missionGuardBottom = isCompact ? 222 : 128;

      ctx.font = `900 ${baseFontPx}px ${FONT_FAMILY}`;
      this.visibleIndices.length = 0;
      for (let i = 0; i < this.popups.length; i++) {
        const p = this.popups[i];
        if (!p.active) continue;

        this._proj.set(p.wx, p.wy, p.wz).project(camera);
        if (
          !Number.isFinite(this._proj.x) ||
          !Number.isFinite(this._proj.y) ||
          this._proj.z < -1 ||
          this._proj.z > 1 ||
          this._proj.x < -1.18 ||
          this._proj.x > 1.18 ||
          this._proj.y < -1.18 ||
          this._proj.y > 1.18
        ) {
          continue;
        }

        const t = p.age / p.life;
        // Springy overshoot settle: 1.35 -> 1.0 over first ~0.18s
        let scale = 1.0;
        if (t < 0.18) {
          const u = t / 0.18;
          const eased = 1 - Math.pow(1 - u, 3);
          scale = 1.35 + (1.0 - 1.35) * eased;
        } else if (t > 0.72) {
          scale = 1.0 - ((t - 0.72) / 0.28) * 0.12;
        }

        const alpha = t < 0.62 ? 1 : Math.max(0, 1 - (t - 0.62) / 0.38);
        const rise = 1 - Math.pow(1 - t, 2.1);

        p.sx = (this._proj.x * 0.5 + 0.5) * w + p.driftX * rise;
        p.sy = (-this._proj.y * 0.5 + 0.5) * h - p.driftY * rise - 24;
        p.scale = scale;
        p.alpha = alpha;
        const measuredW = ctx.measureText(p.text).width;
        p.boxW = Math.max(measuredW, p.text.length * charPx) * scale + 26;
        p.boxH = baseRowH * scale;
        this.visibleIndices.push(i);
      }

      // Sort oldest-first so earlier popups stay higher and newer bursts stack cleanly underneath/above
      this.visibleIndices.sort((ia, ib) => this.popups[ib].age - this.popups[ia].age);

      // Pairwise vertical de-overlap pass (zero heap allocations)
      for (let pass = 0; pass < 5; pass++) {
        for (let a = 0; a < this.visibleIndices.length; a++) {
          const pa = this.popups[this.visibleIndices[a]];
          for (let b = a + 1; b < this.visibleIndices.length; b++) {
            const pb = this.popups[this.visibleIndices[b]];
            const dx = pb.sx - pa.sx;
            const dy = pb.sy - pa.sy;
            const minSepX = (pa.boxW + pb.boxW) * 0.52;
            const minSepY = (pa.boxH + pb.boxH) * 0.62;
            if (Math.abs(dx) < minSepX && Math.abs(dy) < minSepY) {
              const push = minSepY - Math.abs(dy) + 12;
              // Push older popup up into open sky when space permits, otherwise push newer down
              if (pa.sy - push >= minY) {
                pa.sy -= push;
              } else {
                pb.sy += push;
              }
            }
          }
        }
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.font = `900 ${baseFontPx}px ${FONT_FAMILY}`;

      for (let idx = 0; idx < this.visibleIndices.length; idx++) {
        const p = this.popups[this.visibleIndices[idx]];
        const halfW = p.boxW * 0.5;
        const halfH = p.boxH * 0.5;
        const edgePadX = 16;
        const clampedX = Math.min(
          Math.max(p.sx, halfW + edgePadX),
          Math.max(halfW + edgePadX, w - halfW - edgePadX),
        );
        let clampedY = Math.min(Math.max(p.sy, minY + halfH * 0.4), Math.max(minY, maxY));
        // Keep top-left popups cleanly below #mission-card (no clipped leading letters!)
        if (clampedX - halfW < missionGuardRight && clampedY - halfH < missionGuardBottom) {
          clampedY = Math.min(maxY, Math.max(clampedY, missionGuardBottom + halfH + 8));
        }

        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.translate(clampedX, clampedY);
        ctx.rotate(p.rot);
        ctx.scale(p.scale, p.scale);

        // Hard ink offset shadow
        ctx.fillStyle = '#111317';
        ctx.fillText(p.text, 3, 4);

        // Chunky ink stroke
        ctx.lineWidth = isCompact ? 4.5 : 6;
        ctx.strokeStyle = '#111317';
        ctx.strokeText(p.text, 0, 0);

        // Bright comic fill
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, 0, 0);

        ctx.restore();
      }
    }
  }

  dispose(): void {
    this.clear();
    this.resizeObserver?.disconnect();
    if (this.onWindowResize) {
      window.removeEventListener('resize', this.onWindowResize);
    }
    this.canvas.remove();
  }
}
