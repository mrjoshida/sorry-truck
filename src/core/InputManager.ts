import type { DriveInput } from '../entities/SorryTruck';

export interface TouchState {
  throttle: number;
  steer: number;
  drift: boolean;
  autoThrottle?: boolean;
}

export interface InputCallbacks {
  onAnyInteraction?: () => void;
  onToggleMute?: () => void;
}

export class InputManager {
  private keys = new Set<string>();
  private shiftHeld = false;
  private touchState: TouchState = { throttle: 0, steer: 0, drift: false, autoThrottle: false };
  private apologizeQueued = false;
  private startQueued = false;
  private cameraQueued = false;
  private restartQueued = false;
  private muteQueued = false;
  private hornQueued = false;
  private photoQueued = false;
  private infoQueued = false;
  private filterQueued = false;
  private jobFormQueued = false;
  private prevGamepadA = false;
  private onAnyInteraction?: () => void;
  private onToggleMute?: () => void;

  constructor(onAnyInteractionOrCallbacks?: (() => void) | InputCallbacks) {
    if (typeof onAnyInteractionOrCallbacks === 'function') {
      this.onAnyInteraction = onAnyInteractionOrCallbacks;
    } else if (onAnyInteractionOrCallbacks) {
      this.onAnyInteraction = onAnyInteractionOrCallbacks.onAnyInteraction;
      this.onToggleMute = onAnyInteractionOrCallbacks.onToggleMute;
    }
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  setOnToggleMute(handler: (() => void) | undefined): void {
    this.onToggleMute = handler;
  }

  setTouchState(partial: Partial<TouchState>): void {
    this.onAnyInteraction?.();
    Object.assign(this.touchState, partial);
  }

  queueApologize(): void {
    this.onAnyInteraction?.();
    this.apologizeQueued = true;
  }

  queueCameraCycle(): void {
    this.cameraQueued = true;
  }

  queueRestart(): void {
    this.restartQueued = true;
  }

  queueMute(): void {
    this.muteQueued = true;
  }

  queueHorn(): void {
    this.onAnyInteraction?.();
    this.hornQueued = true;
  }

  queuePhotoToggle(): void {
    this.onAnyInteraction?.();
    this.photoQueued = true;
  }

  queueInfoToggle(): void {
    this.onAnyInteraction?.();
    this.infoQueued = true;
  }

  queueFilterCycle(): void {
    this.onAnyInteraction?.();
    this.filterQueued = true;
  }

  queueJobFormCycle(): void {
    this.onAnyInteraction?.();
    this.jobFormQueued = true;
  }

  getHeldKeys(): ReadonlySet<string> {
    return this.keys;
  }

  private isEditableElement(el: unknown): boolean {
    if (!el || typeof el !== 'object') return false;
    if (typeof HTMLInputElement !== 'undefined' && el instanceof HTMLInputElement) return true;
    if (typeof HTMLTextAreaElement !== 'undefined' && el instanceof HTMLTextAreaElement) return true;
    const tag = (el as { tagName?: unknown }).tagName;
    if (typeof tag === 'string') {
      const upper = tag.toUpperCase();
      if (upper === 'INPUT' || upper === 'TEXTAREA') return true;
    }
    return Boolean((el as { isContentEditable?: unknown }).isContentEditable);
  }

  private isTypingInInput(target?: EventTarget | null): boolean {
    return this.isEditableElement(document.activeElement) || this.isEditableElement(target);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.isTypingInInput(e.target)) return;
    this.onAnyInteraction?.();
    const code = e.code;
    if (
      ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code) ||
      ((code === 'ShiftLeft' || code === 'ShiftRight' || e.key === 'Shift') &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey)
    ) {
      e.preventDefault();
    }
    if (e.shiftKey || e.key === 'Shift' || code === 'ShiftLeft' || code === 'ShiftRight') {
      this.shiftHeld = true;
    } else {
      this.shiftHeld = false;
    }
    if (!this.keys.has(code)) {
      if (code === 'Space') {
        this.apologizeQueued = true;
        this.startQueued = true;
      }
      if (code === 'Enter') this.startQueued = true;
      if (code === 'KeyC') this.cameraQueued = true;
      if (code === 'KeyR') this.restartQueued = true;
      if (code === 'KeyM' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (this.onToggleMute) {
          this.onToggleMute();
        } else {
          this.muteQueued = true;
        }
      }
      if (code === 'KeyH') this.hornQueued = true;
      if (code === 'KeyP') this.photoQueued = true;
      if (code === 'KeyV' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        this.filterQueued = true;
      }
      if (code === 'KeyJ' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        this.jobFormQueued = true;
      }
      if (
        (code === 'KeyI' || e.key === '?') &&
        !e.repeat &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        if (e.key === '?') e.preventDefault();
        this.infoQueued = true;
      }
    }
    if (code) this.keys.add(code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (e.code) this.keys.delete(e.code);
    this.shiftHeld = Boolean(e.shiftKey);
    if (!e.shiftKey && (e.key === 'Shift' || e.code === 'ShiftLeft' || e.code === 'ShiftRight')) {
      this.keys.delete('ShiftLeft');
      this.keys.delete('ShiftRight');
    }
  };

  private onBlur = (): void => {
    this.keys.clear();
    this.shiftHeld = false;
    this.touchState.throttle = 0;
    this.touchState.steer = 0;
    this.touchState.drift = false;
  };

  private onVisibilityChange = (): void => {
    if (document.hidden) {
      this.keys.clear();
      this.shiftHeld = false;
      this.touchState.throttle = 0;
      this.touchState.steer = 0;
      this.touchState.drift = false;
    }
  };

  sampleDrive(): DriveInput {
    let keyThrottle = 0;
    let steer = 0;
    let drift = false;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) keyThrottle += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) keyThrottle -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer -= 1;
    if (this.shiftHeld || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) drift = true;

    // Throttle precedence: explicit touch pedal (e.g. REV), keyboard, touch auto-throttle.
    let throttle = 0;
    if (Math.abs(this.touchState.throttle) > 0.05) {
      throttle = this.touchState.throttle;
    } else if (keyThrottle !== 0) {
      throttle = keyThrottle;
    } else if (this.touchState.autoThrottle) {
      throttle = 1;
    }

    // Combine touch steering and drift inputs
    if (Math.abs(this.touchState.steer) > 0.05) steer = this.touchState.steer;
    if (this.touchState.drift) drift = true;

    // Gamepad API polling
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads[0];
    if (pad) {
      const lx = pad.axes[0] ?? 0;
      if (Math.abs(lx) > 0.14) steer = lx;
      const rt = pad.buttons[7]?.value ?? 0;
      const lt = pad.buttons[6]?.value ?? 0;
      if (rt > 0.1 || lt > 0.1) throttle = rt - lt;
      if (pad.buttons[1]?.pressed || pad.buttons[2]?.pressed) drift = true;
      const aPressed = Boolean(pad.buttons[0]?.pressed);
      if (aPressed && !this.prevGamepadA) this.apologizeQueued = true;
      this.prevGamepadA = aPressed;
    }

    return { throttle, steer, drift };
  }

  consumeApologize(): boolean {
    const v = this.apologizeQueued;
    this.apologizeQueued = false;
    return v;
  }

  consumeStartKey(): boolean {
    const v = this.startQueued;
    this.startQueued = false;
    return v;
  }

  consumeCameraCycle(): boolean {
    const v = this.cameraQueued;
    this.cameraQueued = false;
    return v;
  }

  consumeRestart(): boolean {
    const v = this.restartQueued;
    this.restartQueued = false;
    return v;
  }

  consumeMute(): boolean {
    const v = this.muteQueued;
    this.muteQueued = false;
    return v;
  }

  consumeHorn(): boolean {
    const v = this.hornQueued;
    this.hornQueued = false;
    return v;
  }

  consumePhotoToggle(): boolean {
    const v = this.photoQueued;
    this.photoQueued = false;
    return v;
  }

  consumeInfoToggle(): boolean {
    const v = this.infoQueued;
    this.infoQueued = false;
    return v;
  }

  consumeFilterCycle(): boolean {
    const v = this.filterQueued;
    this.filterQueued = false;
    return v;
  }

  consumeJobFormCycle(): boolean {
    const v = this.jobFormQueued;
    this.jobFormQueued = false;
    return v;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
  }
}
