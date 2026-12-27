export type PowerupType =
  | 'mega_apology'
  | 'turbo_espresso'
  | 'chrome_bumper'
  | 'cash_magnet'
  | 'instant_repair';

export interface PowerupDef {
  type: PowerupType;
  label: string;
  shortLabel: string;
  popupText: string;
  headline: string;
  color: string;
  durationSec: number;
  icon: 'megaphone' | 'espresso' | 'shield' | 'magnet' | 'wrench';
  glyph: string;
  speedMultiplier: number;
  scoreMultiplier: number;
  pickupRadiusMultiplier: number;
  apologyCooldownScale: number;
  apologyRadiusScale: number;
  invincible: boolean;
  instantHealPct: number;
}

export interface ActivePowerupEntry {
  type: PowerupType;
  label: string;
  shortLabel: string;
  color: string;
  icon: PowerupDef['icon'];
  glyph: string;
  remainingSec: number;
  durationSec: number;
  progress: number;
}

export const POWERUP_ORDER: readonly PowerupType[] = [
  'mega_apology',
  'turbo_espresso',
  'chrome_bumper',
  'cash_magnet',
  'instant_repair',
] as const;

export const MAX_SCORE_MULTIPLIER = 3.0;
export const MEGA_APOLOGY_AUTO_PULSE_INTERVAL_SEC = 2.5;

export const POWERUP_DEFS: Record<PowerupType, PowerupDef> = {
  mega_apology: {
    type: 'mega_apology',
    label: 'MEGA APOLOGY!!',
    shortLabel: 'MEGA SORRY',
    popupText: 'MEGA APOLOGY!!',
    headline: 'MEGAPHONE FOUND! APOLOGY RADIUS ILLEGAL!',
    color: '#39ff14',
    durationSec: 10,
    icon: 'megaphone',
    glyph: '📢',
    speedMultiplier: 1.0,
    scoreMultiplier: 1.5,
    pickupRadiusMultiplier: 1.0,
    apologyCooldownScale: 0.5,
    apologyRadiusScale: 1.9,
    invincible: false,
    instantHealPct: 0,
  },
  turbo_espresso: {
    type: 'turbo_espresso',
    label: 'TURBO ESPRESSO!!',
    shortLabel: 'TURBO',
    popupText: 'TURBO ESPRESSO!!',
    headline: 'SIX ESPRESSOS IN! TRAFFIC ADVISED TO FLEE!',
    color: '#38bdf8',
    durationSec: 8,
    icon: 'espresso',
    glyph: '☕',
    speedMultiplier: 1.35,
    scoreMultiplier: 1.0,
    pickupRadiusMultiplier: 1.0,
    apologyCooldownScale: 1.0,
    apologyRadiusScale: 1.0,
    invincible: false,
    instantHealPct: 0,
  },
  chrome_bumper: {
    type: 'chrome_bumper',
    label: 'CHROME INVINCIBLE!',
    shortLabel: 'CHROME',
    popupText: 'CHROME INVINCIBLE!',
    headline: 'CHROME BUMPER ON! SPIKES NOW OPTIONAL!',
    color: '#facc15',
    durationSec: 6,
    icon: 'shield',
    glyph: '🛡',
    speedMultiplier: 1.0,
    scoreMultiplier: 1.0,
    pickupRadiusMultiplier: 1.0,
    apologyCooldownScale: 1.0,
    apologyRadiusScale: 1.0,
    invincible: true,
    instantHealPct: 0,
  },
  cash_magnet: {
    type: 'cash_magnet',
    label: '2X CHAOS JACKPOT!',
    shortLabel: '2X JACKPOT',
    popupText: '2X CHAOS JACKPOT!',
    headline: '2X PAYOUTS LIVE! INSURERS IN PANIC!',
    color: '#f43f5e',
    durationSec: 12,
    icon: 'magnet',
    glyph: '🧲',
    speedMultiplier: 1.0,
    scoreMultiplier: 2.0,
    pickupRadiusMultiplier: 1.35,
    apologyCooldownScale: 1.0,
    apologyRadiusScale: 1.0,
    invincible: false,
    instantHealPct: 0,
  },
  instant_repair: {
    type: 'instant_repair',
    label: 'TIRES & RIG PATCHED!',
    shortLabel: 'REPAIRED',
    popupText: 'QUICK PATCH! +15%',
    headline: 'DUCT TAPE CREW PATCHED ALL TIRES!',
    color: '#10b981',
    durationSec: 0,
    icon: 'wrench',
    glyph: '🔧',
    speedMultiplier: 1.0,
    scoreMultiplier: 1.0,
    pickupRadiusMultiplier: 1.0,
    apologyCooldownScale: 1.0,
    apologyRadiusScale: 1.0,
    invincible: false,
    instantHealPct: 15,
  },
};

/**
 * Pure TypeScript arcade powerup state machine (headless-safe).
 * Tracks timed buffs, refresh semantics, multiplier composition, and Mega Apology auto-pulses.
 */
export class PowerupManager {
  private readonly remaining = new Map<PowerupType, number>();
  private autoPulseElapsed = 0;
  private autoPulsePending = false;

  reset(): void {
    this.remaining.clear();
    this.autoPulseElapsed = 0;
    this.autoPulsePending = false;
  }

  activate(type: PowerupType): PowerupDef {
    const def = POWERUP_DEFS[type];
    if (def.durationSec > 0) {
      const wasActive = (this.remaining.get(type) ?? 0) > 0;
      // Refresh timer to full duration without stacking past durationSec.
      this.remaining.set(type, def.durationSec);
      if (type === 'mega_apology' && !wasActive) {
        this.autoPulseElapsed = 0;
        this.autoPulsePending = false;
      }
    }
    return def;
  }

  update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;

    for (const [type, prev] of Array.from(this.remaining.entries())) {
      const activeStep = Math.min(prev, dt);
      const next = prev - dt;

      if (type === 'mega_apology') {
        this.autoPulseElapsed += activeStep;
        if (this.autoPulseElapsed >= MEGA_APOLOGY_AUTO_PULSE_INTERVAL_SEC) {
          this.autoPulsePending = true;
          this.autoPulseElapsed %= MEGA_APOLOGY_AUTO_PULSE_INTERVAL_SEC;
        }
      }

      if (next <= 0) {
        this.remaining.delete(type);
        if (type === 'mega_apology') {
          this.autoPulseElapsed = 0;
        }
      } else {
        this.remaining.set(type, next);
      }
    }
  }

  getActivePowerups(): ActivePowerupEntry[] {
    const entries: ActivePowerupEntry[] = [];
    for (const type of POWERUP_ORDER) {
      const rem = this.remaining.get(type);
      if (rem === undefined || rem <= 0) continue;
      const def = POWERUP_DEFS[type];
      const progress = def.durationSec > 0 ? Math.max(0, Math.min(1, rem / def.durationSec)) : 0;
      entries.push({
        type,
        label: def.label,
        shortLabel: def.shortLabel,
        color: def.color,
        icon: def.icon,
        glyph: def.glyph,
        remainingSec: rem,
        durationSec: def.durationSec,
        progress,
      });
    }

    entries.sort((a, b) => {
      if (Math.abs(b.remainingSec - a.remainingSec) > 1e-6) {
        return b.remainingSec - a.remainingSec;
      }
      return POWERUP_ORDER.indexOf(a.type) - POWERUP_ORDER.indexOf(b.type);
    });
    return entries;
  }

  isActive(type: PowerupType): boolean {
    return (this.remaining.get(type) ?? 0) > 0;
  }

  getRemainingSec(type: PowerupType): number {
    return this.remaining.get(type) ?? 0;
  }

  getSpeedMultiplier(): number {
    return this.isActive('turbo_espresso') ? POWERUP_DEFS.turbo_espresso.speedMultiplier : 1.0;
  }

  getScoreMultiplier(): number {
    let mult = 1.0;
    if (this.isActive('mega_apology')) {
      mult *= POWERUP_DEFS.mega_apology.scoreMultiplier;
    }
    if (this.isActive('cash_magnet')) {
      mult *= POWERUP_DEFS.cash_magnet.scoreMultiplier;
    }
    return Math.min(MAX_SCORE_MULTIPLIER, mult);
  }

  isInvincible(): boolean {
    return this.isActive('chrome_bumper');
  }

  hasTurboEspresso(): boolean {
    return this.isActive('turbo_espresso');
  }

  getPickupRadiusMultiplier(): number {
    return this.isActive('cash_magnet') ? POWERUP_DEFS.cash_magnet.pickupRadiusMultiplier : 1.0;
  }

  getApologyCooldownScale(): number {
    return this.isActive('mega_apology') ? POWERUP_DEFS.mega_apology.apologyCooldownScale : 1.0;
  }

  getApologyRadiusScale(): number {
    return this.isActive('mega_apology') ? POWERUP_DEFS.mega_apology.apologyRadiusScale : 1.0;
  }

  consumeAutoPulse(): boolean {
    if (!this.autoPulsePending) return false;
    this.autoPulsePending = false;
    return true;
  }

  getPickupHeadline(type: PowerupType): string {
    return POWERUP_DEFS[type].headline;
  }

  getPickupPopup(type: PowerupType): string {
    return POWERUP_DEFS[type].popupText;
  }
}
