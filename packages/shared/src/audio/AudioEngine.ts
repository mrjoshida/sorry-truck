import type { VocalTier } from '../types/sharedTypes';
import type { PlayableRigId } from '../flavor/VariantFlavor';
import { versionedAssetUrl } from '../assets/BuildVersion';
import { VoiceArcPlayer, type AudioManifest, type VoiceStingerId } from './VoiceArcPlayer';
import { SfxEngine } from './SfxEngine';
import { MusicReactor, type MusicCollisionKind, type MusicStateInput } from './MusicReactor';

export type { MusicCollisionKind, MusicStateInput };

export interface AudioMusicTelemetry {
  muted: boolean;
  bpm: number;
  filterCutoffHz: number;
  pitchCents: number;
  chaosDrive01: number;
  airborneShimmer01: number;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private voice: VoiceArcPlayer | null = null;
  private sfx: SfxEngine | null = null;
  private readonly musicReactor = new MusicReactor();
  private muted = false;
  private initialized = false;
  private bustedTimeout: number | null = null;
  private currentRig: PlayableRigId = 'skull';
  private engineProfile: 'diesel' | 'vtwin' = 'diesel';
  private chopperJawTimer = 0;
  private readonly telemetrySnapshot: AudioMusicTelemetry = {
    muted: false,
    bpm: 142,
    filterCutoffHz: 18000,
    pitchCents: 0,
    chaosDrive01: 0,
    airborneShimmer01: 0,
  };

  constructor() {
    try {
      this.muted = localStorage.getItem('sorry_truck_muted') === '1';
    } catch {
      this.muted = false;
    }
  }

  async unlock(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -6;
      limiter.knee.value = 12;
      limiter.ratio.value = 8;
      limiter.attack.value = 0.004;
      limiter.release.value = 0.14;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.9;
      this.masterGain.connect(limiter);
      limiter.connect(this.ctx.destination);

      this.voice = new VoiceArcPlayer(this.ctx, this.masterGain);
      this.voice.setRigVariant(this.currentRig);
      this.sfx = new SfxEngine(this.ctx, this.masterGain, this.musicReactor);
      this.sfx.setMuted(this.muted);
      this.sfx.setEngineProfile(this.engineProfile);
    }

    if (!this.muted && this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }

    if (!this.initialized) {
      this.initialized = true;
      try {
        const resp = await fetch(versionedAssetUrl('/assets/audio/manifest.json'));
        if (resp.ok) {
          const manifest = (await resp.json()) as AudioManifest;
          await Promise.all([
            this.voice!.loadManifest(manifest, versionedAssetUrl),
            this.sfx!.loadManifest(manifest),
          ]);
        }
      } catch {
        // Resilient: game continues even without decoded MP3s
      }
      this.sfx?.startContinuousLoops();
    }
  }

  startRunAudio(): void {
    this.clearBustedTimeout();
    this.voice?.stop();
    this.sfx?.stopChopperRev();
    this.chopperJawTimer = 0;
    if (this.sfx) {
      this.sfx.setMuted(this.muted);
      this.sfx.startChaseGroove();
    } else {
      this.musicReactor.reset();
    }
  }

  setRigVariant(rig: PlayableRigId): void {
    this.currentRig = rig;
    this.voice?.setRigVariant(rig);
  }

  setEngineProfile(profile: 'diesel' | 'vtwin'): void {
    this.engineProfile = profile;
    this.sfx?.setEngineProfile(profile);
  }

  playApology(tier: VocalTier, interrupt = true): void {
    if (this.muted) return;
    this.voice?.playTier(tier, interrupt);
  }

  playVoiceStinger(stinger: VoiceStingerId): void {
    if (this.muted) return;
    this.voice?.playStinger(stinger);
  }

  playSmashSfx(kind: string): void {
    if (this.muted || !this.sfx) return;
    if (kind === 'gaspump') {
      this.sfx.playOneShot('flame_roar', 0.95, 0.9 + Math.random() * 0.18);
      this.sfx.playOneShot('window_rattle', 0.72, 1.0);
    } else if (kind === 'tree') {
      // Heavy woody crack + tumbling timber whoosh + splinter crunch
      this.sfx.playOneShot('window_rattle', 0.65, 0.72 + Math.random() * 0.14);
      this.sfx.playOneShot('whoosh_r2l', 0.52, 0.78 + Math.random() * 0.12);
      this.sfx.playOneShot('sparks_grind', 0.25, 0.62 + Math.random() * 0.14);
    } else if (kind === 'building_smash') {
      // Shattering storefront glass + masonry crunch + falling awning debris
      this.sfx.playOneShot('window_rattle', 0.88, 0.92 + Math.random() * 0.18);
      this.sfx.playOneShot('sparks_grind', 0.62, 0.82 + Math.random() * 0.18);
      this.sfx.playOneShot('whoosh_r2l', 0.45, 0.85 + Math.random() * 0.1);
    } else if (kind === 'cruiser' || kind === 'traffic') {
      this.sfx.playOneShot('whoosh_r2l', 0.78, 0.95 + Math.random() * 0.15);
      this.sfx.playOneShot('sparks_grind', 0.45, 1.05);
    } else {
      this.sfx.playOneShot('sparks_grind', 0.28, 1.1 + Math.random() * 0.25);
    }
  }

  playShockwaveSfx(): void {
    if (this.muted) return;
    this.sfx?.playOneShot('whoosh_l2r', 0.62, 1.15);
  }

  playRepairChime(): void {
    if (this.muted) return;
    this.sfx?.playRepairChime();
  }

  playPowerupPickup(type: string): void {
    if (this.muted) return;
    this.sfx?.playPowerupPickup(type);
  }

  playNearMissWhoosh(): void {
    if (this.muted) return;
    this.sfx?.playNearMissWhoosh();
  }

  playAirHorn(): void {
    if (this.muted) return;
    this.sfx?.playAirHorn();
  }

  playChopperRevHowl(): void {
    if (this.muted) return;
    this.chopperJawTimer = 0.95;
    this.sfx?.playChopperRevHowl();
  }

  playTireBlowout(): void {
    if (this.muted) return;
    this.sfx?.playTireBlowout();
  }

  playRadioSquelch(): void {
    if (this.muted) return;
    this.sfx?.playRadioSquelch();
  }

  playBuildingCollapse(): void {
    if (this.muted) return;
    this.sfx?.playBuildingCollapse();
  }

  playGuardrailSplinter(): void {
    if (this.muted) return;
    this.sfx?.playGuardrailSplinter();
  }

  playMissionComplete(): void {
    if (this.muted) return;
    this.sfx?.playMissionComplete();
  }

  playSpinMilestone(tier: number): void {
    if (this.muted) return;
    this.sfx?.playSpinMilestone(tier);
  }

  playSpinLanding(tier: number): void {
    if (this.muted) return;
    this.sfx?.playSpinLanding(tier);
  }

  playCameraShutter(): void {
    if (this.muted) return;
    this.sfx?.playCameraShutter();
  }

  playPitStopWrench(): void {
    if (this.muted) return;
    this.sfx?.playPitStopWrench();
  }

  playModShopTransform(): void {
    if (this.muted) return;
    this.sfx?.playModShopTransform();
  }

  playLogDrop(): void {
    if (this.muted) return;
    this.sfx?.playLogDrop();
  }

  notifyMusicCollision(kind: MusicCollisionKind, combo = 1): void {
    if (this.sfx) {
      this.sfx.notifyMusicCollision(kind, combo);
    } else {
      this.musicReactor.onCollision(kind, combo);
    }
  }

  notifyComboMilestone(combo: number): void {
    if (this.sfx) {
      this.sfx.notifyComboMilestone(combo);
    } else {
      this.musicReactor.onComboMilestone(combo);
    }
  }

  notifyChopperSwat(): void {
    if (this.sfx) {
      this.sfx.notifyChopperSwat();
    } else {
      this.musicReactor.onChopperSwat();
    }
  }

  updateMusicState(dt: number, state: MusicStateInput): void {
    if (this.sfx) {
      this.sfx.updateMusicState(dt, state);
    } else {
      this.musicReactor.update(dt, state);
    }
  }

  getMusicTelemetry(): AudioMusicTelemetry {
    const f = this.musicReactor.getTelemetry();
    this.telemetrySnapshot.muted = this.muted;
    this.telemetrySnapshot.bpm = f.bpm;
    this.telemetrySnapshot.filterCutoffHz = f.filterCutoffHz;
    this.telemetrySnapshot.pitchCents = f.pitchCents;
    this.telemetrySnapshot.chaosDrive01 = f.chaosDrive01;
    this.telemetrySnapshot.airborneShimmer01 = f.airborneShimmer01;
    return this.telemetrySnapshot;
  }

  updateChopperAudio(active: boolean, distMeters: number): void {
    this.sfx?.updateChopperAudio(active && !this.muted, distMeters);
  }

  /** Iconic BUSTED comedic sequence: hard mute chase -> exposed turntable scratch -> 0.58s bleak cooling engine silence -> quiet defeated muttering loop! */
  triggerBustedSequence(): void {
    this.clearBustedTimeout();
    this.voice?.stop();
    this.sfx?.stopChopperRev();
    this.chopperJawTimer = 0;
    this.sfx?.stopChaseGroove();
    if (this.muted) return;
    this.sfx?.playOneShot('record_scratch', 1.05, 1.0);

    this.bustedTimeout = window.setTimeout(() => {
      if (this.muted) return;
      this.sfx?.startAftermathBed();
      this.bustedTimeout = window.setTimeout(() => {
        if (this.muted) return;
        this.voice?.playTier('busted', true);
      }, 580);
    }, 290);
  }

  updateDriving(speedRatio: number, driftOrBare: boolean, wantedStars: number, isBusted: boolean): void {
    this.sfx?.updateDriving(speedRatio, driftOrBare, wantedStars, isBusted || this.muted);
  }

  getJawOpen01(dt: number, isBusted: boolean): number {
    if (this.muted) return 0;
    if (this.chopperJawTimer > 0) {
      this.chopperJawTimer = Math.max(0, this.chopperJawTimer - Math.max(0, dt));
      if (!isBusted) {
        const env = Math.min(1, this.chopperJawTimer / 0.95);
        return Math.max(
          this.voice ? this.voice.sampleJawOpen01(dt, isBusted) : 0,
          0.35 + 0.65 * env * Math.abs(Math.sin(this.chopperJawTimer * 18)),
        );
      }
    }
    return this.voice ? this.voice.sampleJawOpen01(dt, isBusted) : 0;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      localStorage.setItem('sorry_truck_muted', muted ? '1' : '0');
    } catch {
      // ignore storage errors
    }
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.9, now, 0.012);
    }
    this.sfx?.setMuted(muted);
    if (muted) {
      this.clearBustedTimeout();
      this.voice?.stop();
    } else if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  private clearBustedTimeout(): void {
    if (this.bustedTimeout !== null) {
      window.clearTimeout(this.bustedTimeout);
      this.bustedTimeout = null;
    }
  }
}
