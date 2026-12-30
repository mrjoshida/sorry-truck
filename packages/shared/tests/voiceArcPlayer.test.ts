import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  makeSoftClipCurve,
  RIG_VOICE_DSP_PRESETS,
  VoiceArcPlayer,
  type AudioManifest,
} from '../src/audio/VoiceArcPlayer';

const ASSETS_AUDIO_DIR = fileURLToPath(
  new URL('../../assets/public/assets/audio', import.meta.url),
);

function createMockAudioContext() {
  const createdSources: Array<{
    buffer: unknown;
    playbackRate: { value: number };
    loop: boolean;
    loopStart: number;
    loopEnd: number;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    onended: (() => void) | null;
  }> = [];

  const makeParam = (initial = 0) => ({
    value: initial,
    setTargetAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
  });
  const param = { value: 0 };

  const makeNode = (extra: Record<string, unknown> = {}) => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
    ...extra,
  });

  const ctx = {
    currentTime: 0,
    createAnalyser: vi.fn(() =>
      makeNode({
        fftSize: 256,
        smoothingTimeConstant: 0.55,
        frequencyBinCount: 128,
        getByteTimeDomainData: vi.fn((arr: Uint8Array) => {
          arr.fill(160);
        }),
      }),
    ),
    createGain: vi.fn(() => makeNode({ gain: makeParam(1) })),
    createBiquadFilter: vi.fn(() =>
      makeNode({
        type: 'peaking',
        frequency: makeParam(1000),
        Q: makeParam(1),
        gain: makeParam(0),
      }),
    ),
    createWaveShaper: vi.fn(() => makeNode({ curve: null, oversample: '2x' })),
    createDelay: vi.fn(() => makeNode({ delayTime: makeParam(0.02) })),
    createBufferSource: vi.fn(() => {
      const src = {
        buffer: null as unknown,
        playbackRate: { value: 1 },
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        start: vi.fn(),
        stop: vi.fn(),
        connect: vi.fn(),
        disconnect: vi.fn(),
        onended: null as (() => void) | null,
      };
      createdSources.push(src);
      return src;
    }),
    decodeAudioData: vi.fn(async () => ({ duration: 90.0 }) as unknown as AudioBuffer),
  };

  const destination = makeNode();
  return { ctx: ctx as unknown as AudioContext, destination: destination as unknown as AudioNode, createdSources };
}

describe('VoiceArcPlayer per-rig DSP and Voice Atlas sprite playback', () => {
  it('defines distinct DSP presets and bounded soft-clip curves for all 3 rigs', () => {
    for (const rig of ['skull', 'pit-viper', 'the-pack'] as const) {
      const p = RIG_VOICE_DSP_PRESETS[rig];
      expect(p.hpHz).toBeGreaterThan(50);
      expect(p.lpHz).toBeGreaterThan(p.hpHz);
      expect(p.outputGain).toBeGreaterThan(0.5);
      const curve = makeSoftClipCurve(p.drive);
      expect(curve.length).toBe(256);
      expect(Math.max(...curve)).toBeLessThanOrEqual(1.0001);
      expect(Math.min(...curve)).toBeGreaterThanOrEqual(-1.0001);
    }
    expect(RIG_VOICE_DSP_PRESETS['pit-viper'].basePlaybackRate).toBeGreaterThan(
      RIG_VOICE_DSP_PRESETS.skull.basePlaybackRate,
    );
    expect(RIG_VOICE_DSP_PRESETS['the-pack'].basePlaybackRate).toBeLessThan(
      RIG_VOICE_DSP_PRESETS.skull.basePlaybackRate,
    );
  });

  it('plays sprite cues per rig, loops busted cues within cue bounds, and fires stingers with cooldown', async () => {
    const { ctx, destination, createdSources } = createMockAudioContext();
    const player = new VoiceArcPlayer(ctx, destination);

    const mockFetch = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(16),
    }));
    vi.stubGlobal('fetch', mockFetch);

    const manifest: AudioManifest = {
      tiers: {
        t1: ['/assets/audio/v_t1_og.mp3'],
        t2: [],
        t3: [],
        t4: [],
        busted: ['/assets/audio/v_busted_mutter.mp3'],
      },
      sfx: {},
      voiceAtlas: {
        url: '/assets/audio/voice_atlas.mp3',
        rigs: {
          'the-pack': {
            t1: [{ id: 'pack_t1_1', offset: 12.5, duration: 2.1 }],
            busted: [{ id: 'pack_busted_1', offset: 25.0, duration: 3.2 }],
          },
          'pit-viper': {
            t1: [{ id: 'viper_t1_1', offset: 40.0, duration: 1.9 }],
          },
        },
        stingers: {
          bigair_pack: { id: 'stinger_bigair_pack', offset: 60.0, duration: 1.4 },
        },
      },
    };

    try {
      await player.loadManifest(manifest);

      player.setRigVariant('the-pack');
      player.playTier('t1', true);
      expect(createdSources.length).toBe(1);
      expect(createdSources[0].loop).toBe(false);
      expect(createdSources[0].start).toHaveBeenCalledWith(0, 12.5, 2.1);

      // Jaw lip-sync tracks live RMS while playing
      expect(player.sampleJawOpen01(0.05, false)).toBeGreaterThan(0.1);

      // Busted sprite cue loops strictly inside [offset, offset + duration]
      player.playTier('busted', true);
      expect(createdSources.length).toBe(2);
      expect(createdSources[1].loop).toBe(true);
      expect(createdSources[1].loopStart).toBe(25.0);
      expect(createdSources[1].loopEnd).toBeCloseTo(28.2, 4);
      expect(createdSources[1].start).toHaveBeenCalledWith(0, 25.0);

      // Stinger plays once then respects cooldown
      expect(player.playStinger('bigair_pack', 5000)).toBe(true);
      expect(createdSources[2].start).toHaveBeenCalledWith(0, 60.0, 1.4);
      expect(player.playStinger('bigair_pack', 5000)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('ships a valid voiceAtlas manifest covering all 3 rigs and reactive stingers', () => {
    const manifestPath = resolve(ASSETS_AUDIO_DIR, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as AudioManifest;
    expect(manifest.voiceAtlas).toBeDefined();
    expect(manifest.voiceAtlas?.url).toBe('/assets/audio/voice_atlas.mp3');
    for (const rig of ['skull', 'pit-viper', 'the-pack'] as const) {
      for (const tier of ['t1', 't2', 't3', 't4', 'busted'] as const) {
        const cues = manifest.voiceAtlas?.rigs?.[rig]?.[tier] ?? [];
        expect(cues.length, `${rig}:${tier}`).toBeGreaterThanOrEqual(1);
        for (const c of cues) {
          expect(c.offset).toBeGreaterThanOrEqual(0);
          expect(c.duration).toBeGreaterThan(0.3);
        }
      }
    }
    for (const stinger of ['bigair_skull', 'bigair_pack', 'barerims', 'tier2'] as const) {
      const cue = manifest.voiceAtlas?.stingers?.[stinger];
      expect(cue, stinger).toBeDefined();
      expect(cue!.duration).toBeGreaterThan(0.3);
    }
  });
});
