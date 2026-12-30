import type { VocalTier } from '../types/sharedTypes';
import type { PlayableRigId } from '../flavor/VariantFlavor';

export type VoiceStingerId = 'bigair_skull' | 'bigair_pack' | 'barerims' | 'tier2';

export interface VoiceSpriteCue {
  id: string;
  offset: number;
  duration: number;
}

export interface VoiceAtlasManifest {
  url: string;
  rigs: Partial<Record<PlayableRigId, Partial<Record<VocalTier, VoiceSpriteCue[]>>>>;
  stingers?: Partial<Record<VoiceStingerId, VoiceSpriteCue>>;
}

export interface AudioManifest {
  tiers: Record<VocalTier, string[]>;
  sfx: Record<string, string>;
  voiceAtlas?: VoiceAtlasManifest;
}

export interface RigVoiceDspPreset {
  readonly basePlaybackRate: number;
  readonly bustedPlaybackRate: number;
  readonly jitterRange: number;
  readonly hpHz: number;
  readonly lpHz: number;
  readonly eqType: BiquadFilterType;
  readonly eqHz: number;
  readonly eqQ: number;
  readonly eqGainDb: number;
  readonly drive: number;
  readonly delaySec: number;
  readonly wetMix: number;
  readonly outputGain: number;
}

/**
 * Per-rig Web Audio DSP presets placed strictly upstream of the AnalyserNode
 * so 3D JawPivot lip-sync tracks the exact audible vocal envelope.
 */
export const RIG_VOICE_DSP_PRESETS: Record<PlayableRigId, RigVoiceDspPreset> = {
  skull: {
    // Blown CB / Roof PA megaphone
    basePlaybackRate: 1.0,
    bustedPlaybackRate: 0.95,
    jitterRange: 0.06,
    hpHz: 290,
    lpHz: 3600,
    eqType: 'peaking',
    eqHz: 1400,
    eqQ: 1.4,
    eqGainDb: 5.0,
    drive: 0.28,
    delaySec: 0.018,
    wetMix: 0.22,
    outputGain: 1.18,
  },
  'pit-viper': {
    // 80s synth-aero cockpit intercom
    basePlaybackRate: 1.07,
    bustedPlaybackRate: 1.02,
    jitterRange: 0.04,
    hpHz: 240,
    lpHz: 7500,
    eqType: 'highshelf',
    eqHz: 3600,
    eqQ: 0.7,
    eqGainDb: 4.5,
    drive: 0.14,
    delaySec: 0.014,
    wetMix: 0.26,
    outputGain: 1.12,
  },
  'the-pack': {
    // Raspy hog-cranker tailpipe PA
    basePlaybackRate: 0.96,
    bustedPlaybackRate: 0.94,
    jitterRange: 0.05,
    hpHz: 110,
    lpHz: 5200,
    eqType: 'peaking',
    eqHz: 195,
    eqQ: 1.1,
    eqGainDb: 5.5,
    drive: 0.34,
    delaySec: 0.028,
    wetMix: 0.24,
    outputGain: 1.24,
  },
};

export function makeSoftClipCurve(drive: number, samples = 256): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const k = Math.max(0.01, drive) * 18;
  const norm = Math.tanh(k) || 1;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * k) / norm;
  }
  return curve;
}

interface PlayableTake {
  buffer: AudioBuffer;
  offset?: number;
  duration?: number;
}

/**
 * Plays both OG sliced vocal clips and the single-file cloned Voice Atlas sprite
 * through a lightweight per-rig Web Audio DSP chain upstream of AnalyserNode so
 * SorryTruck's 3D JawPivot stays locked in real-time lip-sync on every rig.
 */
export class VoiceArcPlayer {
  private readonly ctx: AudioContext;
  private readonly analyser: AnalyserNode;
  private readonly inputNode: GainNode;
  private readonly hpFilter: BiquadFilterNode;
  private readonly lpFilter: BiquadFilterNode;
  private readonly eqFilter: BiquadFilterNode;
  private readonly shaper: WaveShaperNode;
  private readonly dryGain: GainNode;
  private readonly delayNode: DelayNode;
  private readonly wetGain: GainNode;
  private readonly voiceGain: GainNode;
  private readonly freqData: Uint8Array<ArrayBuffer>;
  private readonly shaperCurves = new Map<PlayableRigId, Float32Array<ArrayBuffer>>();

  private buffers = new Map<VocalTier, AudioBuffer[]>();
  private atlasBuffer: AudioBuffer | null = null;
  private atlasManifest: VoiceAtlasManifest | null = null;
  private rigVariant: PlayableRigId = 'skull';
  private tierCursor = new Map<string, number>();
  private currentSource: AudioBufferSourceNode | null = null;
  private isPlaying = false;
  private syntheticJawTimer = 0;
  private smoothedAmp = 0;
  private lastStingerAtMs = -99999;

  constructor(ctx: AudioContext, destination: AudioNode) {
    this.ctx = ctx;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.55;
    this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

    this.inputNode = ctx.createGain();
    this.inputNode.gain.value = 1.0;

    this.hpFilter = ctx.createBiquadFilter();
    this.hpFilter.type = 'highpass';

    this.lpFilter = ctx.createBiquadFilter();
    this.lpFilter.type = 'lowpass';

    this.eqFilter = ctx.createBiquadFilter();

    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = '2x';
    for (const rig of ['skull', 'pit-viper', 'the-pack'] as const) {
      this.shaperCurves.set(rig, makeSoftClipCurve(RIG_VOICE_DSP_PRESETS[rig].drive));
    }

    this.dryGain = ctx.createGain();
    this.delayNode = ctx.createDelay(0.12);
    this.wetGain = ctx.createGain();

    this.voiceGain = ctx.createGain();
    this.voiceGain.gain.value = RIG_VOICE_DSP_PRESETS.skull.outputGain;

    // Chain: input -> hp -> lp -> eq -> shaper -> (dry + slapback delay) -> voiceGain -> analyser -> destination
    this.inputNode.connect(this.hpFilter);
    this.hpFilter.connect(this.lpFilter);
    this.lpFilter.connect(this.eqFilter);
    this.eqFilter.connect(this.shaper);
    this.shaper.connect(this.dryGain);
    this.shaper.connect(this.delayNode);
    this.delayNode.connect(this.wetGain);
    this.dryGain.connect(this.voiceGain);
    this.wetGain.connect(this.voiceGain);
    this.voiceGain.connect(this.analyser);
    this.analyser.connect(destination);

    this.applyRigDsp('skull');
  }

  setRigVariant(rig: PlayableRigId): void {
    const resolved: PlayableRigId = rig in RIG_VOICE_DSP_PRESETS ? rig : 'skull';
    if (resolved === this.rigVariant) return;
    this.rigVariant = resolved;
    this.applyRigDsp(resolved);
  }

  getRigVariant(): PlayableRigId {
    return this.rigVariant;
  }

  private applyRigDsp(rig: PlayableRigId): void {
    const preset = RIG_VOICE_DSP_PRESETS[rig];
    const now = this.ctx.currentTime;
    this.hpFilter.frequency.setTargetAtTime(preset.hpHz, now, 0.015);
    this.lpFilter.frequency.setTargetAtTime(preset.lpHz, now, 0.015);
    this.eqFilter.type = preset.eqType;
    this.eqFilter.frequency.setTargetAtTime(preset.eqHz, now, 0.015);
    this.eqFilter.Q.setTargetAtTime(preset.eqQ, now, 0.015);
    this.eqFilter.gain.setTargetAtTime(preset.eqGainDb, now, 0.015);
    this.shaper.curve = this.shaperCurves.get(rig) ?? null;
    this.delayNode.delayTime.setTargetAtTime(preset.delaySec, now, 0.015);
    this.dryGain.gain.setTargetAtTime(1.0, now, 0.015);
    this.wetGain.gain.setTargetAtTime(preset.wetMix, now, 0.015);
  }

  async loadManifest(manifest: AudioManifest, urlResolver?: (url: string) => string): Promise<void> {
    const resolveUrl = urlResolver ?? ((u: string) => u);
    const tiers = Object.entries(manifest.tiers) as Array<[VocalTier, string[]]>;
    const tasks: Array<Promise<void>> = tiers.map(async ([tier, urls]) => {
      const decoded: AudioBuffer[] = [];
      for (const url of urls) {
        try {
          const resp = await fetch(resolveUrl(url));
          if (!resp.ok) continue;
          const arr = await resp.arrayBuffer();
          const buf = await this.ctx.decodeAudioData(arr);
          decoded.push(buf);
        } catch {
          // Resilient fallback: gameplay & synthetic jaw still run cleanly if audio decode fails
        }
      }
      this.buffers.set(tier, decoded);
    });

    if (manifest.voiceAtlas?.url) {
      this.atlasManifest = manifest.voiceAtlas;
      tasks.push(
        (async () => {
          try {
            const resp = await fetch(resolveUrl(manifest.voiceAtlas!.url));
            if (!resp.ok) return;
            const arr = await resp.arrayBuffer();
            this.atlasBuffer = await this.ctx.decodeAudioData(arr);
          } catch {
            this.atlasBuffer = null;
          }
        })(),
      );
    }

    await Promise.all(tasks);
  }

  private getTakesFor(rig: PlayableRigId, tier: VocalTier): PlayableTake[] {
    const takes: PlayableTake[] = [];
    const atlasCues = this.atlasManifest?.rigs?.[rig]?.[tier] ?? [];
    if (this.atlasBuffer && atlasCues.length > 0) {
      for (const cue of atlasCues) {
        if (cue.duration > 0.05) {
          takes.push({
            buffer: this.atlasBuffer,
            offset: Math.max(0, cue.offset),
            duration: cue.duration,
          });
        }
      }
    }

    const ogList = this.buffers.get(tier) ?? [];
    if (rig === 'skull') {
      // Interleave OG iconic "I'm sorrry!" clips alongside the new cloned takes
      for (const buf of ogList) {
        takes.push({ buffer: buf });
      }
    } else if (takes.length === 0) {
      // Fallback to OG clips if atlas failed to decode
      for (const buf of ogList) {
        takes.push({ buffer: buf });
      }
    }
    return takes;
  }

  private startTake(take: PlayableTake, isBusted: boolean): void {
    const preset = RIG_VOICE_DSP_PRESETS[this.rigVariant];
    const src = this.ctx.createBufferSource();
    src.buffer = take.buffer;

    const jitter = (Math.random() - 0.5) * preset.jitterRange;
    src.playbackRate.value = isBusted ? preset.bustedPlaybackRate : preset.basePlaybackRate + jitter;

    const targetGain = isBusted ? preset.outputGain * 0.58 : preset.outputGain;
    this.voiceGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.04);
    src.connect(this.inputNode);
    src.onended = () => {
      if (this.currentSource === src) {
        this.currentSource = null;
        this.isPlaying = false;
      }
    };

    if (take.offset !== undefined && take.duration !== undefined) {
      if (isBusted) {
        src.loop = true;
        src.loopStart = take.offset;
        src.loopEnd = Math.min(take.buffer.duration, take.offset + take.duration);
        src.start(0, take.offset);
      } else {
        src.loop = false;
        src.start(0, take.offset, take.duration);
      }
    } else {
      src.loop = isBusted;
      src.start();
    }

    this.currentSource = src;
    this.isPlaying = true;
  }

  playTier(tier: VocalTier, interrupt = true): void {
    if (this.isPlaying && !interrupt) return;
    this.stop();

    const takes = this.getTakesFor(this.rigVariant, tier);
    if (takes.length === 0) {
      // Synthetic fallback jaw animation pulse when running muted or offline
      this.syntheticJawTimer = 0.9;
      return;
    }

    const cursorKey = `${this.rigVariant}:${tier}`;
    const idx = this.tierCursor.get(cursorKey) ?? 0;
    const take = takes[idx % takes.length];
    this.tierCursor.set(cursorKey, idx + 1);

    this.startTake(take, tier === 'busted');
  }

  playStinger(stingerId: VoiceStingerId, cooldownMs = 5500): boolean {
    const nowMs = Date.now();
    if (nowMs - this.lastStingerAtMs < cooldownMs) return false;
    const cue = this.atlasManifest?.stingers?.[stingerId];
    if (!this.atlasBuffer || !cue || cue.duration <= 0.05) return false;

    this.lastStingerAtMs = nowMs;
    this.stop();
    this.startTake(
      { buffer: this.atlasBuffer, offset: Math.max(0, cue.offset), duration: cue.duration },
      false,
    );
    return true;
  }

  stop(): void {
    if (this.currentSource) {
      try {
        this.currentSource.stop();
        this.currentSource.disconnect();
      } catch {
        // already stopped
      }
      this.currentSource = null;
    }
    this.isPlaying = false;
  }

  /** Returns smoothed 0..1 jaw openness driven directly by live vocal RMS amplitude. */
  sampleJawOpen01(dt: number, isBusted: boolean): number {
    let target = 0;
    if (this.isPlaying) {
      this.analyser.getByteTimeDomainData(this.freqData);
      let sumSq = 0;
      for (let i = 0; i < this.freqData.length; i++) {
        const v = (this.freqData[i] - 128) / 128;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / this.freqData.length);
      const gainScale = isBusted ? 3.2 : 5.4;
      target = Math.min(isBusted ? 0.42 : 1.0, rms * gainScale);
    } else if (this.syntheticJawTimer > 0) {
      this.syntheticJawTimer = Math.max(0, this.syntheticJawTimer - dt);
      target = Math.abs(Math.sin(this.syntheticJawTimer * 18)) * 0.85;
    }

    const rate = target > this.smoothedAmp ? 26 : 14;
    this.smoothedAmp += (target - this.smoothedAmp) * (1 - Math.exp(-rate * dt));
    return this.smoothedAmp;
  }
}
