import { describe, expect, it, vi, afterEach } from 'vitest';
import * as THREE from 'three';
import {
  REPLAY_GIF_HEIGHT,
  REPLAY_GIF_WIDTH,
  disposeHighlightGifResources,
  exportHighlightGifAsync,
  shareOrSaveHighlightGif,
} from '../src/render/HighlightGifExporter';
import type { HighlightClip, HighlightKeyframe } from '../src/core/HighlightRecorder';
import type { SorryTruck } from '../src/entities/SorryTruck';
import type { PoliceDirector } from '../src/entities/PoliceDirector';
import type { NewsChopper } from '../src/entities/NewsChopper';

function makeKeyframe(i: number, flash = 0): HighlightKeyframe {
  return {
    timeSec: i * 0.083,
    eventScore: i === 2 ? 120 : 10,
    eventLabel: i === 2 ? 'CHOPPER SWAT!!' : null,
    combo: 3,
    dollarsOwed: 50000 + i * 2500,
    impactFlash: flash,
    truck: {
      pos: [0, 110, 0],
      forward: [0, 0, -1],
      altitude: 0,
      altVel: 0,
      bodyRoll: 0,
      extraSpinYawRad: 0,
      wheelSpin: i * 0.5,
      steerVisualAngle: 0,
      jawOpen: 0.4,
      wince01: 0,
      health01: 1,
      jobForm: 'stock',
      blownWheelMask: 0,
      rightLensMissing: false,
      bumperCrooked01: 0,
      stackRightBent01: 0,
    },
    police: [],
    chopper: { active: false, pos: [0, 120, 0], quat: [0, 0, 0, 1], swatted: false },
  };
}

function makeFakeCanvasContext(): CanvasRenderingContext2D {
  return {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 7 })),
    getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
      width: w,
      height: h,
      colorSpace: 'srgb',
    })),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'middle',
  } as unknown as CanvasRenderingContext2D;
}

function makeFakeDom() {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevNav = globalThis.navigator;
  const prevUrl = globalThis.URL;

  const createdLinks: Array<{ click: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn>; download: string; href: string }> = [];
  const doc = {
    createElement: vi.fn((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => makeFakeCanvasContext(),
        };
      }
      const link = {
        href: '',
        download: '',
        rel: '',
        style: { display: '' },
        click: vi.fn(),
        remove: vi.fn(),
      };
      createdLinks.push(link);
      return link;
    }),
    body: {
      appendChild: vi.fn(),
    },
  };

  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
  return {
    createdLinks,
    restore: () => {
      Object.defineProperty(globalThis, 'document', { value: prevDoc, configurable: true });
      Object.defineProperty(globalThis, 'window', { value: prevWin, configurable: true });
      Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true });
      Object.defineProperty(globalThis, 'URL', { value: prevUrl, configurable: true });
    },
  };
}

function makeMockExportDeps(frames: HighlightKeyframe[]) {
  const savedRT = new THREE.WebGLRenderTarget(16, 16);
  let curRT: THREE.WebGLRenderTarget | null = savedRT;
  let curScissor = true;
  let curClearAlpha = 0.25;
  const curViewport = new THREE.Vector4(1, 2, 3, 4);
  const restoredStates: string[] = [];

  const renderer = {
    getRenderTarget: vi.fn(() => curRT),
    setRenderTarget: vi.fn((rt: THREE.WebGLRenderTarget | null) => { curRT = rt; }),
    getScissorTest: vi.fn(() => curScissor),
    setScissorTest: vi.fn((v: boolean) => { curScissor = v; }),
    getViewport: vi.fn((out: THREE.Vector4) => out.copy(curViewport)),
    setViewport: vi.fn((x: number | THREE.Vector4, y?: number, w?: number, h?: number) => {
      if (x instanceof THREE.Vector4) curViewport.copy(x);
      else curViewport.set(x, y ?? 0, w ?? 0, h ?? 0);
    }),
    getClearAlpha: vi.fn(() => curClearAlpha),
    setClearAlpha: vi.fn((a: number) => { curClearAlpha = a; }),
    clear: vi.fn(),
    render: vi.fn(),
    readRenderTargetPixels: vi.fn((_rt, _x, _y, w: number, h: number, buf: Uint8Array) => {
      for (let i = 0; i < w * h; i++) {
        buf[i * 4] = 200;
        buf[i * 4 + 1] = 120;
        buf[i * 4 + 2] = 70;
        buf[i * 4 + 3] = 255;
      }
    }),
  } as unknown as THREE.WebGLRenderer;

  const savedTruck = { pos: new THREE.Vector3(0, 110, 0) };
  const truck = {
    saveReplayState: vi.fn(() => savedTruck),
    applyReplayPose: vi.fn(),
    restoreReplayState: vi.fn(() => { restoredStates.push('truck'); }),
  } as unknown as SorryTruck;
  const police = {
    saveVisualPoses: vi.fn(() => []),
    applyReplayPoses: vi.fn(),
    restoreVisualPoses: vi.fn(() => { restoredStates.push('police'); }),
  } as unknown as PoliceDirector;
  const chopper = {
    saveVisualPose: vi.fn(() => ({})),
    applyReplayPose: vi.fn(),
    restoreVisualPose: vi.fn(() => { restoredStates.push('chopper'); }),
  } as unknown as NewsChopper;

  let reflectorVis = true;
  const clip: HighlightClip = { frames, score: 250, label: 'CHOPPER SWAT!!', peakIdx: 2 };

  return {
    clip,
    renderer,
    scene: new THREE.Scene(),
    truck,
    police,
    chopper,
    updateVisibility: vi.fn(),
    focusShadowsOn: vi.fn(),
    setReflectorVisible: vi.fn((v: boolean) => { reflectorVis = v; }),
    getLiveReflectorVisible: vi.fn(() => reflectorVis),
    getState: () => ({
      savedTruckPos: savedTruck.pos,
      curRT,
      savedRT,
      curScissor,
      curClearAlpha,
      curViewport: curViewport.toArray(),
      reflectorVis,
      restoredStates,
    }),
  };
}

describe('HighlightGifExporter async chunking & share hardening', () => {
  afterEach(() => {
    disposeHighlightGifResources();
  });

  it('encodes valid GIF89a bytes asynchronously in chunks with progress and full state restore', async () => {
    const dom = makeFakeDom();
    try {
      const deps = makeMockExportDeps([
        makeKeyframe(0, 0),
        makeKeyframe(1, 0.2),
        makeKeyframe(2, 0.9),
        makeKeyframe(3, 0.3),
        makeKeyframe(4, 0),
      ]);
      const progress: Array<[number, number]> = [];

      const res = await exportHighlightGifAsync({
        ...deps,
        chunkSize: 2,
        onProgress: (done, total) => progress.push([done, total]),
      });

      expect(res).not.toBeNull();
      expect(res!.frameCount).toBe(5);
      expect(String.fromCharCode(...res!.bytes.subarray(0, 6))).toBe('GIF89a');
      expect(progress).toEqual([[2, 5], [4, 5], [5, 5]]);
      expect(REPLAY_GIF_WIDTH).toBe(384);
      expect(REPLAY_GIF_HEIGHT).toBe(216);

      // Every async chunk's first frame (i=0, 2, 4) must pass refresh=true to avoid stale restored shadows
      const shadowCalls = (deps.focusShadowsOn as ReturnType<typeof vi.fn>).mock.calls;
      const savedTruckPos = deps.getState().savedTruckPos;
      const replayRefreshes = shadowCalls
        .filter((call) => call[0] !== savedTruckPos)
        .map((call) => Boolean(call[1]));
      expect(replayRefreshes).toEqual([true, false, true, false, true]);

      const st = deps.getState();
      expect(st.curRT).toBe(st.savedRT);
      expect(st.curScissor).toBe(true);
      expect(st.curClearAlpha).toBeCloseTo(0.25, 4);
      expect(st.curViewport).toEqual([1, 2, 3, 4]);
      expect(st.reflectorVis).toBe(true);
      expect(st.restoredStates.length).toBeGreaterThanOrEqual(9);
    } finally {
      dom.restore();
    }
  });

  it('cancels cleanly between async chunks and restores live renderer state', async () => {
    const dom = makeFakeDom();
    try {
      const deps = makeMockExportDeps([
        makeKeyframe(0),
        makeKeyframe(1),
        makeKeyframe(2),
        makeKeyframe(3),
        makeKeyframe(4),
      ]);
      let cancelNow = false;
      const progress: Array<[number, number]> = [];

      const res = await exportHighlightGifAsync({
        ...deps,
        chunkSize: 2,
        shouldCancel: () => cancelNow,
        onProgress: (done, total) => {
          progress.push([done, total]);
          cancelNow = true;
        },
      });

      expect(res).toBeNull();
      expect(progress).toEqual([[2, 5]]);
      const st = deps.getState();
      expect(st.curRT).toBe(st.savedRT);
      expect(st.curScissor).toBe(true);
      expect(st.curClearAlpha).toBeCloseTo(0.25, 4);
      expect(st.curViewport).toEqual([1, 2, 3, 4]);
      expect(st.reflectorVis).toBe(true);
    } finally {
      dom.restore();
    }
  });

  it('hardens shareOrSaveHighlightGif for empty blobs, native share, abort, fallback, and desktop save', async () => {
    const dom = makeFakeDom();
    const revokeSpy = vi.fn();
    Object.defineProperty(globalThis, 'URL', {
      value: { createObjectURL: vi.fn(() => 'blob:mock'), revokeObjectURL: revokeSpy },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: {
        matchMedia: vi.fn(() => ({ matches: false })),
        setTimeout: vi.fn(() => 1),
      },
      configurable: true,
    });

    try {
      // 1. Empty blob -> failed
      expect(await shareOrSaveHighlightGif(new Blob([]), 'TEST')).toBe('failed');

      // 2. Desktop download -> saved
      const goodBlob = new Blob([new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])], { type: 'image/gif' });
      expect(await shareOrSaveHighlightGif(goodBlob, 'CHOPPER SWAT!!')).toBe('saved');
      expect(dom.createdLinks.length).toBe(1);
      expect(dom.createdLinks[0].download).toContain('im-sorry-chopper-swat-');
      expect(dom.createdLinks[0].click).toHaveBeenCalledTimes(1);

      // 3. Touch + native share success -> shared
      Object.defineProperty(globalThis, 'window', {
        value: {
          matchMedia: vi.fn(() => ({ matches: true })),
          setTimeout: vi.fn(() => 1),
        },
        configurable: true,
      });
      const shareMock = vi.fn(async () => undefined);
      Object.defineProperty(globalThis, 'navigator', {
        value: { canShare: vi.fn(() => true), share: shareMock },
        configurable: true,
      });
      expect(await shareOrSaveHighlightGif(goodBlob, 'SWAT')).toBe('shared');
      expect(shareMock).toHaveBeenCalledTimes(1);

      // 4. Touch + AbortError -> cancelled
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          canShare: vi.fn(() => true),
          share: vi.fn(async () => {
            const err = new Error('cancelled');
            err.name = 'AbortError';
            throw err;
          }),
        },
        configurable: true,
      });
      expect(await shareOrSaveHighlightGif(goodBlob, 'SWAT')).toBe('cancelled');

      // 5. Touch + non-abort share error -> falls back to download (saved)
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          canShare: vi.fn(() => true),
          share: vi.fn(async () => {
            throw new Error('share sheet unavailable');
          }),
        },
        configurable: true,
      });
      expect(await shareOrSaveHighlightGif(goodBlob, 'SWAT')).toBe('saved');
      expect(dom.createdLinks.length).toBe(2);
    } finally {
      dom.restore();
    }
  });
});
