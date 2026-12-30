import type { InputManager } from '@sorry-truck/shared/input/InputManager';
import { triggerHaptic } from '../core/StuntTracker';

const HORN_SVG =
  '<svg class="t-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">' +
  '<path d="M3 10h4l5-4v12l-5-4H3z" fill="currentColor" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>' +
  '<path d="M15.5 8.5a4.8 4.8 0 0 1 0 7" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>' +
  '<path d="M18.6 5.8a8.4 8.4 0 0 1 0 12.4" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>' +
  '</svg>';

const MEGAPHONE_SVG =
  '<svg class="t-icon t-icon-sorry" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">' +
  '<path d="M3 10.5v3a1 1 0 0 0 1 1h2.5l1.8 4.2a1 1 0 0 0 1.85-.2l.95-3.3L19 18V6L8.5 9.5H4a1 1 0 0 0-1 1z" fill="currentColor"/>' +
  '<path d="M21 9.5v5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>' +
  '</svg>';

const SKID_SVG =
  '<svg class="t-icon t-icon-skid" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">' +
  '<path d="M5 19c1.5-4.5 6.5-6.5 7-11s-2-4-2-4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="3.2 2.6"/>' +
  '<path d="M11 19c1.5-4.5 6.5-6.5 7-11s-2-4-2-4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="3.2 2.6"/>' +
  '</svg>';

type DashMode = 'auto' | 'drift' | 'rev';

export class TouchControls {
  private readonly root: HTMLElement;
  private readonly input: InputManager;
  private enabled = false;
  private visible = false;
  private resetControlsFn: (() => void) | null = null;
  private dashStripEl: HTMLElement | null = null;
  private dashTextEl: HTMLElement | null = null;
  private sorryBtnEl: HTMLButtonElement | null = null;
  private sorrySubEl: HTMLElement | null = null;
  private prevDashMode: DashMode = 'auto';
  private prevCdActive = false;
  private prevCdText = 'READY';
  private prevCdPct = -1;
  private honkPulseTimer: number | null = null;
  private sorryPulseTimer: number | null = null;

  constructor(root: HTMLElement, input: InputManager) {
    this.root = root;
    this.input = input;
    const isCoarse =
      window.matchMedia('(pointer: coarse)').matches ||
      'ontouchstart' in window ||
      window.innerWidth <= 820 ||
      window.innerHeight <= 500;

    this.mount(input);
    if (isCoarse) this.enable();

    window.addEventListener(
      'touchstart',
      () => {
        if (!this.enabled) this.enable();
      },
      { passive: true, once: true },
    );
    window.addEventListener('blur', this.handleWindowReset);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  private handleWindowReset = (): void => {
    this.resetControlsFn?.();
  };

  private handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.resetControlsFn?.();
    }
  };

  private syncAutoThrottle(): void {
    this.input.setTouchState({ autoThrottle: this.enabled && this.visible });
  }

  private enable(): void {
    this.enabled = true;
    this.root.classList.add('touch-active');
    this.syncAutoThrottle();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.root.classList.toggle('hidden', !visible);
    if (!visible) {
      this.resetControlsFn?.();
      this.input.setTouchState({ throttle: 0, steer: 0, drift: false, autoThrottle: false });
    } else {
      this.syncAutoThrottle();
    }
  }

  setSorryCooldown(cooldownSec: number, maxCooldownSec = 2.8): void {
    if (!this.sorryBtnEl || !this.sorrySubEl) return;
    const active = cooldownSec > 0.05;
    const pct = active
      ? Math.max(0, Math.min(100, Math.round((cooldownSec / Math.max(0.1, maxCooldownSec)) * 100)))
      : 0;
    const text = active ? `${cooldownSec.toFixed(1)}s` : 'READY';

    if (active !== this.prevCdActive) {
      this.sorryBtnEl.classList.toggle('cooldown', active);
      this.prevCdActive = active;
    }
    if (pct !== this.prevCdPct) {
      this.sorryBtnEl.style.setProperty('--cd-pct', String(pct));
      this.prevCdPct = pct;
    }
    if (text !== this.prevCdText) {
      this.sorrySubEl.textContent = text;
      this.prevCdText = text;
    }
  }

  private updateDashMode(mode: DashMode): void {
    if (!this.dashStripEl || !this.dashTextEl || mode === this.prevDashMode) return;
    this.prevDashMode = mode;
    this.dashStripEl.classList.toggle('mode-auto', mode === 'auto');
    this.dashStripEl.classList.toggle('mode-drift', mode === 'drift');
    this.dashStripEl.classList.toggle('mode-rev', mode === 'rev');
    this.dashTextEl.textContent =
      mode === 'rev' ? 'REVERSE' : mode === 'drift' ? 'DRIFT' : 'FULL BORE';
  }

  private pulseButton(btn: HTMLElement, kind: 'honk' | 'sorry'): void {
    const existing = kind === 'honk' ? this.honkPulseTimer : this.sorryPulseTimer;
    if (existing !== null) window.clearTimeout(existing);
    btn.classList.remove('firing');
    void btn.offsetWidth;
    btn.classList.add('firing');
    const timer = window.setTimeout(() => {
      btn.classList.remove('firing');
      if (kind === 'honk') this.honkPulseTimer = null;
      else this.sorryPulseTimer = null;
    }, 340);
    if (kind === 'honk') this.honkPulseTimer = timer;
    else this.sorryPulseTimer = timer;
  }

  private mount(input: InputManager): void {
    this.root.innerHTML = `
      <div class="touch-layer">
        <div class="touch-left" id="t-steer-pad">
          <div class="t-dash-strip mode-auto" id="t-dash-strip" aria-hidden="true">
            <span class="t-dash-led"></span>
            <span class="t-dash-text" id="t-dash-text">FULL BORE</span>
          </div>
          <div class="t-steer-rocker" id="t-steer-rocker" style="--steer: 0">
            <button type="button" class="t-btn t-steer t-steer-half" id="t-left" aria-label="Steer left">
              <span class="t-steer-glyph" aria-hidden="true">&#9664;</span>
            </button>
            <div class="t-steer-divider" aria-hidden="true"></div>
            <button type="button" class="t-btn t-steer t-steer-half" id="t-right" aria-label="Steer right">
              <span class="t-steer-glyph" aria-hidden="true">&#9654;</span>
            </button>
            <div class="t-steer-track" aria-hidden="true">
              <div class="t-steer-thumb"></div>
            </div>
          </div>
        </div>

        <div class="touch-right">
          <div class="touch-actions">
            <button type="button" class="t-btn t-honk" id="t-honk" aria-label="Air horn">
              ${HORN_SVG}
              <span class="t-btn-label">HONK</span>
            </button>
            <button type="button" class="t-btn t-sorry" id="t-sorry" style="--cd-pct: 0" aria-label="Yell I'm Sorrry!">
              <span class="t-sorry-fill" aria-hidden="true"></span>
              <span class="t-sorry-ring" aria-hidden="true"></span>
              <span class="t-sorry-content">
                <span class="t-sorry-title">${MEGAPHONE_SVG}<span>I'M<br/>SORRRY!</span></span>
                <span class="t-sorry-sub" id="t-sorry-sub">READY</span>
              </span>
            </button>
          </div>
          <div class="touch-pedals">
            <button type="button" class="t-btn t-pedal t-rev" id="t-rev" aria-label="Reverse brake">
              <span class="t-pedal-led" aria-hidden="true"></span>
              <span class="t-pedal-main">REV</span>
              <span class="t-pedal-sub">HOLD</span>
            </button>
            <button type="button" class="t-btn t-pedal t-drift" id="t-drift" aria-label="Handbrake drift">
              <span class="t-pedal-led" aria-hidden="true"></span>
              <span class="t-drift-row">${SKID_SVG}<span class="t-pedal-main">DRIFT</span></span>
            </button>
          </div>
        </div>
      </div>
    `;

    this.dashStripEl = this.root.querySelector('#t-dash-strip');
    this.dashTextEl = this.root.querySelector('#t-dash-text');
    this.sorryBtnEl = this.root.querySelector('#t-sorry');
    this.sorrySubEl = this.root.querySelector('#t-sorry-sub');

    const rocker = this.root.querySelector('#t-steer-rocker') as HTMLElement;
    const leftBtn = this.root.querySelector('#t-left') as HTMLButtonElement;
    const rightBtn = this.root.querySelector('#t-right') as HTMLButtonElement;
    const revBtn = this.root.querySelector('#t-rev') as HTMLButtonElement;
    const driftBtn = this.root.querySelector('#t-drift') as HTMLButtonElement;
    const honkBtn = this.root.querySelector('#t-honk') as HTMLButtonElement;
    const sorryBtn = this.root.querySelector('#t-sorry') as HTMLButtonElement;

    let steerPointerId: number | null = null;
    let prevSteerSign = 0;
    const revPointers = new Set<number>();
    const driftPointers = new Set<number>();

    const syncDash = () => {
      if (revPointers.size > 0) this.updateDashMode('rev');
      else if (driftPointers.size > 0) this.updateDashMode('drift');
      else this.updateDashMode('auto');
    };

    const setSteerVisual = (steer: number) => {
      rocker.style.setProperty('--steer', steer.toFixed(3));
      rocker.classList.toggle('is-steering', Math.abs(steer) > 0.05);
      leftBtn.classList.toggle('pressed', steer < -0.05);
      rightBtn.classList.toggle('pressed', steer > 0.05);
    };

    const clearSteer = () => {
      steerPointerId = null;
      prevSteerSign = 0;
      setSteerVisual(0);
      input.setTouchState({ steer: 0 });
    };

    const computeSteerFromEvent = (e: PointerEvent): number => {
      const rect = rocker.getBoundingClientRect();
      const target = e.target as Element | null;
      if (rect.width <= 0) {
        if (target?.closest('#t-left')) return -1;
        if (target?.closest('#t-right')) return 1;
        return 0;
      }
      const raw = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
      let norm = raw;
      if (Math.abs(raw) < 0.08) {
        if (target?.closest('#t-left')) norm = -0.35;
        else if (target?.closest('#t-right')) norm = 0.35;
        else norm = 0;
      }
      if (norm === 0) return 0;
      return Math.sign(norm) * Math.min(1, Math.abs(norm) / 0.55);
    };

    const applySteerEvent = (e: PointerEvent) => {
      const steer = computeSteerFromEvent(e);
      const sign = Math.abs(steer) > 0.05 ? Math.sign(steer) : 0;
      if (prevSteerSign !== 0 && sign !== 0 && sign !== prevSteerSign) {
        triggerHaptic(10);
      }
      prevSteerSign = sign;
      setSteerVisual(steer);
      input.setTouchState({ steer });
    };

    rocker.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      if (steerPointerId !== null) return;
      steerPointerId = e.pointerId;
      try {
        rocker.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic pointer events may not have an active pointerId to capture.
      }
      applySteerEvent(e);
    });

    rocker.addEventListener('pointermove', (e: PointerEvent) => {
      if (e.pointerId !== steerPointerId) return;
      e.preventDefault();
      applySteerEvent(e);
    });

    const releaseSteer = (e: PointerEvent) => {
      if (e.pointerId !== steerPointerId) return;
      clearSteer();
    };
    rocker.addEventListener('pointerup', releaseSteer);
    rocker.addEventListener('pointercancel', releaseSteer);
    rocker.addEventListener('lostpointercapture', releaseSteer);

    const bindMultiHold = (
      btn: HTMLButtonElement,
      activeSet: Set<number>,
      onSync: (held: boolean) => void,
    ) => {
      const sync = () => {
        const held = activeSet.size > 0;
        btn.classList.toggle('pressed', held);
        onSync(held);
        syncDash();
      };
      btn.addEventListener('pointerdown', (e: PointerEvent) => {
        e.preventDefault();
        activeSet.add(e.pointerId);
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore capture errors for synthetic events.
        }
        if (activeSet.size === 1) triggerHaptic(12);
        sync();
      });
      const release = (e: PointerEvent) => {
        if (!activeSet.has(e.pointerId)) return;
        activeSet.delete(e.pointerId);
        sync();
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
    };

    bindMultiHold(revBtn, revPointers, (held) => {
      input.setTouchState({ throttle: held ? -1 : 0 });
    });

    bindMultiHold(driftBtn, driftPointers, (held) => {
      input.setTouchState({ drift: held });
    });

    honkBtn.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      honkBtn.classList.add('pressed');
      this.pulseButton(honkBtn, 'honk');
      triggerHaptic(22);
      input.queueHorn();
    });
    honkBtn.addEventListener('pointerup', () => honkBtn.classList.remove('pressed'));
    honkBtn.addEventListener('pointercancel', () => honkBtn.classList.remove('pressed'));
    honkBtn.addEventListener('pointerleave', () => honkBtn.classList.remove('pressed'));

    sorryBtn.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      sorryBtn.classList.add('pressed');
      this.pulseButton(sorryBtn, 'sorry');
      triggerHaptic(32);
      input.queueApologize();
    });
    sorryBtn.addEventListener('pointerup', () => sorryBtn.classList.remove('pressed'));
    sorryBtn.addEventListener('pointercancel', () => sorryBtn.classList.remove('pressed'));
    sorryBtn.addEventListener('pointerleave', () => sorryBtn.classList.remove('pressed'));

    this.resetControlsFn = () => {
      clearSteer();
      revPointers.clear();
      driftPointers.clear();
      revBtn.classList.remove('pressed');
      driftBtn.classList.remove('pressed');
      honkBtn.classList.remove('pressed');
      sorryBtn.classList.remove('pressed');
      input.setTouchState({ throttle: 0, steer: 0, drift: false });
      this.updateDashMode('auto');
    };
  }

  dispose(): void {
    window.removeEventListener('blur', this.handleWindowReset);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    if (this.honkPulseTimer !== null) window.clearTimeout(this.honkPulseTimer);
    if (this.sorryPulseTimer !== null) window.clearTimeout(this.sorryPulseTimer);
  }
}
