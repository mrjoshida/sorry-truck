import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InputManager } from '../src/input/InputManager';

type Listener = (ev: Record<string, unknown>) => void;

function makeEmitter() {
  const map = new Map<string, Set<Listener>>();
  return {
    addEventListener(type: string, fn: Listener) {
      let set = map.get(type);
      if (!set) {
        set = new Set();
        map.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: Listener) {
      map.get(type)?.delete(fn);
    },
    dispatch(type: string, ev: Record<string, unknown> = {}) {
      for (const fn of map.get(type) ?? []) fn(ev);
    },
  };
}

function keyEvent(overrides: Partial<KeyboardEvent> & { preventDefault?: () => void } = {}) {
  return {
    code: '',
    key: '',
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    location: 0,
    preventDefault: vi.fn(),
    ...overrides,
  };
}

describe('InputManager Shift / Drift handling', () => {
  let win: ReturnType<typeof makeEmitter>;
  let doc: ReturnType<typeof makeEmitter> & { activeElement: unknown; hidden: boolean };
  let mgr: InputManager;

  beforeEach(() => {
    win = makeEmitter();
    doc = Object.assign(makeEmitter(), { activeElement: null, hidden: false });
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);
    vi.stubGlobal('navigator', { getGamepads: () => [] });
    mgr = new InputManager();
  });

  afterEach(() => {
    mgr.dispose();
    vi.unstubAllGlobals();
  });

  it('activates drift with ShiftLeft and clears on release', () => {
    const down = keyEvent({ code: 'ShiftLeft', key: 'Shift', shiftKey: true, location: 1 });
    win.dispatch('keydown', down);
    expect(down.preventDefault).toHaveBeenCalledTimes(1);
    expect(mgr.sampleDrive().drift).toBe(true);

    win.dispatch('keyup', keyEvent({ code: 'ShiftLeft', key: 'Shift', shiftKey: false, location: 1 }));
    expect(mgr.sampleDrive().drift).toBe(false);
  });

  it('activates drift with ShiftRight and clears on release', () => {
    win.dispatch('keydown', keyEvent({ code: 'ShiftRight', key: 'Shift', shiftKey: true, location: 2 }));
    expect(mgr.sampleDrive().drift).toBe(true);

    win.dispatch('keyup', keyEvent({ code: 'ShiftRight', key: 'Shift', shiftKey: false, location: 2 }));
    expect(mgr.sampleDrive().drift).toBe(false);
  });

  it('activates drift from key="Shift" and modifier-only e.shiftKey when e.code is empty or non-shift', () => {
    // Blank code with key === 'Shift'
    win.dispatch('keydown', keyEvent({ code: '', key: 'Shift', shiftKey: true }));
    expect(mgr.sampleDrive().drift).toBe(true);

    win.dispatch('keyup', keyEvent({ code: '', key: 'Shift', shiftKey: false }));
    expect(mgr.sampleDrive().drift).toBe(false);

    // Modifier-only e.shiftKey carried on KeyW while holding Left Shift
    win.dispatch('keydown', keyEvent({ code: 'KeyW', key: 'W', shiftKey: true }));
    expect(mgr.sampleDrive().throttle).toBe(1);
    expect(mgr.sampleDrive().drift).toBe(true);

    // Releasing Shift clears drift while keeping throttle
    win.dispatch('keyup', keyEvent({ code: 'ShiftLeft', key: 'Shift', shiftKey: false }));
    expect(mgr.sampleDrive().throttle).toBe(1);
    expect(mgr.sampleDrive().drift).toBe(false);
  });

  it('keeps drift active if one Shift is released while the other Shift stays held', () => {
    win.dispatch('keydown', keyEvent({ code: 'ShiftLeft', key: 'Shift', shiftKey: true, location: 1 }));
    win.dispatch('keydown', keyEvent({ code: 'ShiftRight', key: 'Shift', shiftKey: true, location: 2 }));
    win.dispatch('keyup', keyEvent({ code: 'ShiftLeft', key: 'Shift', shiftKey: true, location: 1 }));
    expect(mgr.sampleDrive().drift).toBe(true);

    win.dispatch('keyup', keyEvent({ code: 'ShiftRight', key: 'Shift', shiftKey: false, location: 2 }));
    expect(mgr.sampleDrive().drift).toBe(false);
  });

  it('clears stuck shift drift on window blur and document visibilitychange', () => {
    win.dispatch('keydown', keyEvent({ code: 'ShiftLeft', key: 'Shift', shiftKey: true, location: 1 }));
    expect(mgr.sampleDrive().drift).toBe(true);
    win.dispatch('blur');
    expect(mgr.sampleDrive().drift).toBe(false);

    win.dispatch('keydown', keyEvent({ code: 'ShiftRight', key: 'Shift', shiftKey: true, location: 2 }));
    expect(mgr.sampleDrive().drift).toBe(true);
    doc.hidden = true;
    doc.dispatch('visibilitychange');
    expect(mgr.sampleDrive().drift).toBe(false);
  });

  it('does not preventDefault on browser chords involving meta/ctrl/alt + Shift', () => {
    const chord = keyEvent({ code: 'ShiftLeft', key: 'Shift', shiftKey: true, metaKey: true });
    win.dispatch('keydown', chord);
    expect(chord.preventDefault).not.toHaveBeenCalled();
  });

  it('queues air horn once per KeyH press, ignores key repeat, and supports queueHorn()', () => {
    expect(mgr.consumeHorn()).toBe(false);

    win.dispatch('keydown', keyEvent({ code: 'KeyH', key: 'h' }));
    win.dispatch('keydown', keyEvent({ code: 'KeyH', key: 'h' }));
    expect(mgr.consumeHorn()).toBe(true);
    expect(mgr.consumeHorn()).toBe(false);

    win.dispatch('keyup', keyEvent({ code: 'KeyH', key: 'h' }));
    win.dispatch('keydown', keyEvent({ code: 'KeyH', key: 'h' }));
    expect(mgr.consumeHorn()).toBe(true);

    mgr.queueHorn();
    expect(mgr.consumeHorn()).toBe(true);
    expect(mgr.consumeHorn()).toBe(false);
  });
});

describe('InputManager KeyM mute hotkey handling', () => {
  let win: ReturnType<typeof makeEmitter>;
  let doc: ReturnType<typeof makeEmitter> & { activeElement: unknown; hidden: boolean };

  class MockInputElement {
    tagName = 'INPUT';
  }
  class MockTextAreaElement {
    tagName = 'TEXTAREA';
  }

  beforeEach(() => {
    win = makeEmitter();
    doc = Object.assign(makeEmitter(), { activeElement: null, hidden: false });
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);
    vi.stubGlobal('navigator', { getGamepads: () => [] });
    vi.stubGlobal('HTMLInputElement', MockInputElement);
    vi.stubGlobal('HTMLTextAreaElement', MockTextAreaElement);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('invokes onToggleMute once per KeyM press without double-queuing consumeMute()', () => {
    const onToggleMute = vi.fn();
    const mgr = new InputManager({ onToggleMute });

    win.dispatch('keydown', keyEvent({ code: 'KeyM', key: 'm' }));
    win.dispatch('keydown', keyEvent({ code: 'KeyM', key: 'm', repeat: true }));
    expect(onToggleMute).toHaveBeenCalledTimes(1);
    expect(mgr.consumeMute()).toBe(false);

    win.dispatch('keyup', keyEvent({ code: 'KeyM', key: 'm' }));
    win.dispatch('keydown', keyEvent({ code: 'KeyM', key: 'm' }));
    expect(onToggleMute).toHaveBeenCalledTimes(2);
    expect(mgr.consumeMute()).toBe(false);

    mgr.dispose();
  });

  it('falls back to consumeMute() when no onToggleMute callback is provided', () => {
    const mgr = new InputManager();

    win.dispatch('keydown', keyEvent({ code: 'KeyM', key: 'm' }));
    win.dispatch('keydown', keyEvent({ code: 'KeyM', key: 'm' }));
    expect(mgr.consumeMute()).toBe(true);
    expect(mgr.consumeMute()).toBe(false);

    mgr.dispose();
  });

  it('ignores KeyM with browser modifier chords (meta/ctrl/alt)', () => {
    const onToggleMute = vi.fn();
    const mgr = new InputManager({ onToggleMute });

    win.dispatch('keydown', keyEvent({ code: 'KeyM', key: 'm', metaKey: true }));
    win.dispatch('keydown', keyEvent({ code: 'KeyM', key: 'm', ctrlKey: true }));
    win.dispatch('keydown', keyEvent({ code: 'KeyM', key: 'm', altKey: true }));
    expect(onToggleMute).not.toHaveBeenCalled();
    expect(mgr.consumeMute()).toBe(false);

    mgr.dispose();
  });

  it('ignores KeyM when activeElement or event.target is an input or textarea', () => {
    const onToggleMute = vi.fn();
    const mgr = new InputManager({ onToggleMute });

    doc.activeElement = new MockInputElement();
    win.dispatch('keydown', keyEvent({ code: 'KeyM', key: 'm' }));
    expect(onToggleMute).not.toHaveBeenCalled();

    doc.activeElement = new MockTextAreaElement();
    win.dispatch('keydown', keyEvent({ code: 'KeyM', key: 'm' }));
    expect(onToggleMute).not.toHaveBeenCalled();

    doc.activeElement = null;
    win.dispatch(
      'keydown',
      keyEvent({ code: 'KeyM', key: 'm', target: new MockInputElement() as unknown as EventTarget }),
    );
    win.dispatch(
      'keydown',
      keyEvent({ code: 'KeyM', key: 'm', target: new MockTextAreaElement() as unknown as EventTarget }),
    );
    expect(onToggleMute).not.toHaveBeenCalled();
    expect(mgr.consumeMute()).toBe(false);

    mgr.dispose();
  });
});

describe('InputManager mobile auto-throttle', () => {
  let win: ReturnType<typeof makeEmitter>;
  let doc: ReturnType<typeof makeEmitter> & { activeElement: unknown; hidden: boolean };
  let mgr: InputManager;

  beforeEach(() => {
    win = makeEmitter();
    doc = Object.assign(makeEmitter(), { activeElement: null, hidden: false });
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);
    vi.stubGlobal('navigator', { getGamepads: () => [] });
    mgr = new InputManager();
  });

  afterEach(() => {
    mgr.dispose();
    vi.unstubAllGlobals();
  });

  it('keeps idle throttle at 0 when autoThrottle is disabled', () => {
    mgr.setTouchState({ autoThrottle: false });
    expect(mgr.sampleDrive().throttle).toBe(0);
  });

  it('drives full bore when autoThrottle is enabled and no reverse is held', () => {
    mgr.setTouchState({ autoThrottle: true });
    expect(mgr.sampleDrive().throttle).toBe(1);
  });

  it('overrides autoThrottle while holding REV and resumes full bore on release', () => {
    mgr.setTouchState({ autoThrottle: true });
    mgr.setTouchState({ throttle: -1 });
    expect(mgr.sampleDrive().throttle).toBe(-1);

    mgr.setTouchState({ throttle: 0 });
    expect(mgr.sampleDrive().throttle).toBe(1);
  });

  it('lets keyboard KeyS override autoThrottle', () => {
    mgr.setTouchState({ autoThrottle: true });
    win.dispatch('keydown', keyEvent({ code: 'KeyS', key: 's' }));
    expect(mgr.sampleDrive().throttle).toBe(-1);

    win.dispatch('keyup', keyEvent({ code: 'KeyS', key: 's' }));
    expect(mgr.sampleDrive().throttle).toBe(1);
  });

  it('clears stuck touch holds on blur and visibilitychange without losing autoThrottle', () => {
    mgr.setTouchState({ autoThrottle: true, throttle: -1, steer: 1, drift: true });
    win.dispatch('blur');
    expect(mgr.sampleDrive()).toEqual({ throttle: 1, steer: 0, drift: false });

    mgr.setTouchState({ throttle: -1, steer: -1, drift: true });
    doc.hidden = true;
    doc.dispatch('visibilitychange');
    expect(mgr.sampleDrive()).toEqual({ throttle: 1, steer: 0, drift: false });
  });

  it('queues info modal toggle on KeyI and ?, prevents default on ?, and ignores repeats/modifiers/inputs', () => {
    const qMark = keyEvent({ code: 'Slash', key: '?', shiftKey: true });
    win.dispatch('keydown', qMark);
    expect(qMark.preventDefault).toHaveBeenCalledTimes(1);
    expect(mgr.consumeInfoToggle()).toBe(true);
    expect(mgr.consumeInfoToggle()).toBe(false);

    win.dispatch('keyup', keyEvent({ code: 'Slash', key: '?', shiftKey: true }));
    win.dispatch('keydown', keyEvent({ code: 'KeyI', key: 'i' }));
    expect(mgr.consumeInfoToggle()).toBe(true);

    // Repeat or modified shortcuts are ignored
    win.dispatch('keyup', keyEvent({ code: 'KeyI', key: 'i' }));
    win.dispatch('keydown', keyEvent({ code: 'KeyI', key: 'i', repeat: true }));
    win.dispatch('keydown', keyEvent({ code: 'KeyI', key: 'i', metaKey: true }));
    expect(mgr.consumeInfoToggle()).toBe(false);

    // Typing inside an input element does not toggle the manual
    doc.activeElement = { tagName: 'INPUT' };
    win.dispatch('keydown', keyEvent({ code: 'Slash', key: '?', shiftKey: true }));
    expect(mgr.consumeInfoToggle()).toBe(false);
    doc.activeElement = null;
  });
});
