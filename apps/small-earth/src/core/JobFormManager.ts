import type { JobFormId } from '@sorry-truck/shared/types/sharedTypes';

export type { JobFormId };
export type JobFormTier = 1 | 2;

export interface JobFormDef {
  id: JobFormId;
  name: string;
  shortBadge: string;
  perkSummary: string;
  banner: string;
  color: string;
  unlockHint: string;
}

export interface JobFormUnlockInput {
  treesFelled: number;
  buildingsSmashed: number;
  canopyCollapsed: boolean;
  canopiesCollapsed?: number;
  gasPumpsExploded?: number;
  chopperDazzled: boolean;
  chopperSwatted?: boolean;
  wantedStars: number;
  copsWrecked: number;
}

export interface JobFormUnlockEvent {
  form: JobFormId;
  tier: JobFormTier;
  isTier2Upgrade: boolean;
  isTrailerRehitch?: boolean;
  autoEquipped: boolean;
  def: JobFormDef;
}

export interface JobFormStateSnapshot {
  activeForm: JobFormId;
  activeTier: JobFormTier;
  def: JobFormDef;
  unlockedForms: JobFormId[];
  tier2Forms: JobFormId[];
  progressHint: string;
}

export const JOB_FORM_ORDER: readonly JobFormId[] = [
  'stock',
  'logging',
  'dozer',
  'tanker',
  'broadcast',
] as const;

export const JOB_FORM_DEFS: Record<JobFormId, JobFormDef> = {
  stock: {
    id: 'stock',
    name: 'STOCK RIG',
    shortBadge: 'STOCK',
    perkSummary: 'STANDARD HAUL',
    banner: 'STOCK RIG',
    color: '#cbd5e1',
    unlockHint: 'DEFAULT',
  },
  logging: {
    id: 'logging',
    name: 'TIMBER HAULER',
    shortBadge: 'TIMBER',
    perkSummary: 'DRIFT DROPS LOGS',
    banner: 'TIMBER HAULER! DRIFT TO DROP LOGS!',
    color: '#4ade80',
    unlockHint: 'FELL 3 TREES',
  },
  dozer: {
    id: 'dozer',
    name: 'ROAD RAGER',
    shortBadge: 'DOZER',
    perkSummary: 'PLOW SMASH + ARMOR',
    banner: 'ROAD RAGER PLOW! SMASH STRAIGHT THROUGH!',
    color: '#facc15',
    unlockHint: 'SMASH 2 BUILDINGS',
  },
  tanker: {
    id: 'tanker',
    name: 'FUEL RUNNER',
    shortBadge: 'TANKER',
    perkSummary: 'MEGA BLAST + FLAMES',
    banner: 'FUEL RUNNER! OVERSIZED APOLOGY BLASTS!',
    color: '#fb923c',
    unlockHint: 'LEVEL GAS CANOPY',
  },
  broadcast: {
    id: 'broadcast',
    name: 'CH.04 PIRATE',
    shortBadge: 'CH.04 RIG',
    perkSummary: '+25% COMBO BOOST',
    banner: 'CH.04 PIRATE RIG! +25% LIVE RATINGS!',
    color: '#38bdf8',
    unlockHint: 'DAZZLE CHOPPER OR 4★ + 3 WRECKS',
  },
};

export const JOB_FORM_TIER2_DEFS: Record<Exclude<JobFormId, 'stock'>, JobFormDef> = {
  logging: {
    id: 'logging',
    name: 'TIMBER BOSS',
    shortBadge: 'TIMBER BOSS',
    perkSummary: 'TRAILER WHIP + LOGS',
    banner: 'TIMBER BOSS! FLANNEL RIG + LOGGING TRAILER!',
    color: '#ef4444',
    unlockHint: 'FELL 20 TREES',
  },
  dozer: {
    id: 'dozer',
    name: 'MEGA RAGER',
    shortBadge: 'MEGA DOZER',
    perkSummary: 'TWIN PLOW + HEAVY ARMOR',
    banner: 'MEGA RAGER! TWIN-BLADE PLOW + ROLL CAGE!',
    color: '#fde047',
    unlockHint: 'SMASH 6 BUILDINGS',
  },
  tanker: {
    id: 'tanker',
    name: 'AFTERBURNER',
    shortBadge: 'NITRO TANK',
    perkSummary: 'BLUE PLUMES + MEGA BLAST',
    banner: 'AFTERBURNER RIG! DUAL TANKS + BLUE FLAMES!',
    color: '#38bdf8',
    unlockHint: '2 CANOPIES OR 10 PUMPS',
  },
  broadcast: {
    id: 'broadcast',
    name: 'CH.04 BOSS',
    shortBadge: 'CH.04 BOSS',
    perkSummary: '+50% RATINGS + LONG COMBO',
    banner: 'CH.04 BOSS! DUAL DISH ARRAY + 1.5X RATINGS!',
    color: '#60a5fa',
    unlockHint: 'SWAT CHOPPER OR 5★ + 8 WRECKS',
  },
};

export const LOGGING_UNLOCK_TREES = 3;
export const LOGGING_REHITCH_TREES = 10;
export const LOGGING_TIER2_TREES = 20;
export const JOB_FORM_REHITCH_BANNER = 'TRAILER RE-HITCHED! BACK IN TIMBER BUSINESS!';
export const DOZER_UNLOCK_BUILDINGS = 2;
export const DOZER_TIER2_BUILDINGS = 6;
export const TANKER_UNLOCK_PUMPS = 4;
export const TANKER_TIER2_CANOPIES = 2;
export const TANKER_TIER2_PUMPS = 10;
export const BROADCAST_UNLOCK_STARS = 4;
export const BROADCAST_UNLOCK_WRECKS = 3;
export const BROADCAST_TIER2_STARS = 5;
export const BROADCAST_TIER2_WRECKS = 8;

const EMPTY_STATS: JobFormUnlockInput = {
  treesFelled: 0,
  buildingsSmashed: 0,
  canopyCollapsed: false,
  canopiesCollapsed: 0,
  gasPumpsExploded: 0,
  chopperDazzled: false,
  chopperSwatted: false,
  wantedStars: 0,
  copsWrecked: 0,
};

/**
 * Pure headless-safe progression manager for mid-run modular truck Job Forms
 * and Tier-2 evolutions (including 20-tree Timber Boss flannel rig + logging trailer).
 */
export class JobFormManager {
  private activeForm: JobFormId = 'stock';
  private unlocked = new Set<JobFormId>(['stock']);
  private tier2Unlocked = new Set<JobFormId>();
  private timberBossConverted = false;
  private trailerLost = false;
  private trailerRecoveryBaseline = 0;
  private lastStats: JobFormUnlockInput = { ...EMPTY_STATS };

  reset(): void {
    this.activeForm = 'stock';
    this.unlocked = new Set<JobFormId>(['stock']);
    this.tier2Unlocked = new Set<JobFormId>();
    this.timberBossConverted = false;
    this.trailerLost = false;
    this.trailerRecoveryBaseline = 0;
    this.lastStats = { ...EMPTY_STATS };
  }

  /**
   * Mark the articulated Timber Boss trailer destroyed while keeping the converted
   * flannel cab (`logging` Tier 2) intact. Only LOGGING_REHITCH_TREES (10) fresh trees
   * are required to re-hitch a fresh 100%-HP trailer.
   */
  onTrailerDestroyed(currentTreesFelled: number): JobFormStateSnapshot {
    const safeTrees = Number.isFinite(currentTreesFelled)
      ? Math.max(0, Math.floor(currentTreesFelled))
      : 0;
    this.timberBossConverted = true;
    this.trailerLost = true;
    this.trailerRecoveryBaseline = safeTrees;
    this.unlocked.add('logging');
    this.tier2Unlocked.add('logging');
    this.lastStats = {
      ...this.lastStats,
      treesFelled: Math.max(this.lastStats.treesFelled, this.trailerRecoveryBaseline),
    };
    return this.getState();
  }

  private getDef(id: JobFormId, tier: JobFormTier): JobFormDef {
    if (id !== 'stock' && tier === 2) {
      return JOB_FORM_TIER2_DEFS[id];
    }
    return JOB_FORM_DEFS[id];
  }

  evaluateUnlocks(input: JobFormUnlockInput): JobFormUnlockEvent | null {
    this.lastStats = { ...input };
    const canopies = input.canopiesCollapsed ?? (input.canopyCollapsed ? 1 : 0);
    const pumps = input.gasPumpsExploded ?? 0;

    const candidates: Array<{ id: Exclude<JobFormId, 'stock'>; t1: boolean; t2: boolean }> = [
      {
        id: 'logging',
        t1: input.treesFelled >= LOGGING_UNLOCK_TREES,
        t2: input.treesFelled >= LOGGING_TIER2_TREES,
      },
      {
        id: 'dozer',
        t1: input.buildingsSmashed >= DOZER_UNLOCK_BUILDINGS,
        t2: input.buildingsSmashed >= DOZER_TIER2_BUILDINGS,
      },
      {
        id: 'tanker',
        t1: input.canopyCollapsed || canopies >= 1 || pumps >= TANKER_UNLOCK_PUMPS,
        t2: canopies >= TANKER_TIER2_CANOPIES || pumps >= TANKER_TIER2_PUMPS,
      },
      {
        id: 'broadcast',
        t1:
          input.chopperDazzled ||
          Boolean(input.chopperSwatted) ||
          (input.wantedStars >= BROADCAST_UNLOCK_STARS &&
            input.copsWrecked >= BROADCAST_UNLOCK_WRECKS),
        t2:
          Boolean(input.chopperSwatted) ||
          (input.wantedStars >= BROADCAST_TIER2_STARS &&
            input.copsWrecked >= BROADCAST_TIER2_WRECKS),
      },
    ];

    let newest: {
      id: Exclude<JobFormId, 'stock'>;
      tier: JobFormTier;
      isTier2Upgrade: boolean;
      isTrailerRehitch?: boolean;
    } | null = null;

    for (const c of candidates) {
      if (c.t2 && !this.tier2Unlocked.has(c.id)) {
        const hadT1 = this.unlocked.has(c.id);
        this.unlocked.add(c.id);
        this.tier2Unlocked.add(c.id);
        if (c.id === 'logging') {
          this.timberBossConverted = true;
          this.trailerLost = false;
        }
        if (!newest || 2 >= newest.tier) {
          newest = { id: c.id, tier: 2, isTier2Upgrade: hadT1 };
        }
      } else if (c.t1 && !this.unlocked.has(c.id)) {
        this.unlocked.add(c.id);
        if (!newest || 1 >= newest.tier) {
          newest = { id: c.id, tier: 1, isTier2Upgrade: false };
        }
      }
    }

    if (
      this.trailerLost &&
      input.treesFelled - this.trailerRecoveryBaseline >= LOGGING_REHITCH_TREES
    ) {
      this.trailerLost = false;
      this.unlocked.add('logging');
      this.tier2Unlocked.add('logging');
      newest = {
        id: 'logging',
        tier: 2,
        isTier2Upgrade: true,
        isTrailerRehitch: true,
      };
    }

    if (newest !== null) {
      const keepCurrentTier2 =
        !newest.isTrailerRehitch &&
        this.getActiveTier() === 2 &&
        newest.tier === 1 &&
        newest.id !== this.activeForm;
      const autoEquipped = !keepCurrentTier2;
      if (autoEquipped) {
        this.activeForm = newest.id;
      }
      const baseDef = this.getDef(newest.id, newest.tier);
      return {
        form: newest.id,
        tier: newest.tier,
        isTier2Upgrade: newest.isTier2Upgrade,
        isTrailerRehitch: newest.isTrailerRehitch,
        autoEquipped,
        def: newest.isTrailerRehitch
          ? { ...baseDef, banner: JOB_FORM_REHITCH_BANNER }
          : baseDef,
      };
    }
    return null;
  }

  setActiveForm(id: JobFormId, forceUnlock = false, forceTier2 = false): boolean {
    if (!JOB_FORM_ORDER.includes(id)) return false;
    if (forceUnlock) {
      this.unlocked.add(id);
      if (forceTier2 && id !== 'stock') {
        this.tier2Unlocked.add(id);
        if (id === 'logging') {
          this.timberBossConverted = true;
          this.trailerLost = false;
        }
      }
    } else if (!this.unlocked.has(id)) {
      return false;
    }
    this.activeForm = id;
    return true;
  }

  cycleUnlockedForm(): JobFormStateSnapshot {
    const list = JOB_FORM_ORDER.filter((id) => this.unlocked.has(id));
    if (list.length <= 1) {
      return this.getState();
    }
    const curIdx = list.indexOf(this.activeForm);
    const nextId = list[(curIdx + 1) % list.length];
    this.activeForm = nextId;
    return this.getState();
  }

  getActiveForm(): JobFormId {
    return this.activeForm;
  }

  getActiveTier(): JobFormTier {
    if (this.activeForm === 'stock') return 1;
    return this.tier2Unlocked.has(this.activeForm) ? 2 : 1;
  }

  isTimberBossActive(): boolean {
    return this.activeForm === 'logging' && this.tier2Unlocked.has('logging');
  }

  hasFlannelWrap(): boolean {
    return this.isTimberBossActive();
  }

  hasLoggingTrailer(): boolean {
    return this.isTimberBossActive() && !this.trailerLost;
  }

  isTrailerLost(): boolean {
    return this.timberBossConverted && this.trailerLost;
  }

  hasBlueAfterburner(): boolean {
    return this.activeForm === 'tanker' && this.tier2Unlocked.has('tanker');
  }

  getComboWindowMultiplier(): number {
    if (this.activeForm === 'broadcast' && this.tier2Unlocked.has('broadcast')) {
      return 1.55;
    }
    return 1.0;
  }

  getScoreMultiplier(): number {
    if (this.activeForm !== 'broadcast') return 1.0;
    return this.tier2Unlocked.has('broadcast') ? 1.5 : 1.25;
  }

  getBuildingImpactBoost(): number {
    if (this.activeForm !== 'dozer') return 1.0;
    return this.tier2Unlocked.has('dozer') ? 2.25 : 1.6;
  }

  getBuildingDamageTakenScale(): number {
    if (this.activeForm !== 'dozer') return 1.0;
    return this.tier2Unlocked.has('dozer') ? 0.25 : 0.5;
  }

  getBuildingRecoilScale(): number {
    if (this.activeForm !== 'dozer') return 1.0;
    return this.tier2Unlocked.has('dozer') ? 0.22 : 0.45;
  }

  getApologyRadiusMultiplier(): number {
    if (this.activeForm !== 'tanker') return 1.0;
    return this.tier2Unlocked.has('tanker') ? 1.75 : 1.35;
  }

  hasLogDropPerk(): boolean {
    return this.activeForm === 'logging' && (!this.timberBossConverted || !this.trailerLost);
  }

  hasFuelFlameBoost(): boolean {
    return this.activeForm === 'tanker';
  }

  getProgressHint(stats?: JobFormUnlockInput): string {
    const s = stats ?? this.lastStats;
    const tier = this.getActiveTier();
    if (this.activeForm === 'stock') {
      if (s.treesFelled > 0) {
        return `TIMBER ${Math.min(s.treesFelled, LOGGING_UNLOCK_TREES)}/${LOGGING_UNLOCK_TREES}`;
      }
      return '3 TREES: TIMBER';
    }
    if (this.activeForm === 'logging' && this.trailerLost) {
      const delta = Math.max(0, s.treesFelled - this.trailerRecoveryBaseline);
      return `TRAILER ${Math.min(delta, LOGGING_REHITCH_TREES)}/${LOGGING_REHITCH_TREES} TREES`;
    }
    if (tier === 2) {
      return this.getDef(this.activeForm, 2).perkSummary;
    }
    switch (this.activeForm) {
      case 'logging':
        return `TIMBER ${Math.min(s.treesFelled, LOGGING_TIER2_TREES)}/${LOGGING_TIER2_TREES}: FLANNEL RIG`;
      case 'dozer':
        return `DOZER ${Math.min(s.buildingsSmashed, DOZER_TIER2_BUILDINGS)}/${DOZER_TIER2_BUILDINGS}: MEGA PLOW`;
      case 'tanker': {
        const pumps = s.gasPumpsExploded ?? 0;
        return `TANKER ${Math.min(pumps, TANKER_TIER2_PUMPS)}/${TANKER_TIER2_PUMPS}: BLUE FLAMES`;
      }
      case 'broadcast':
        return `CH.04 ${Math.min(s.copsWrecked, BROADCAST_TIER2_WRECKS)}/${BROADCAST_TIER2_WRECKS}: DUAL DISH`;
    }
  }

  getState(): JobFormStateSnapshot {
    const activeTier = this.getActiveTier();
    return {
      activeForm: this.activeForm,
      activeTier,
      def: this.getDef(this.activeForm, activeTier),
      unlockedForms: JOB_FORM_ORDER.filter((id) => this.unlocked.has(id)),
      tier2Forms: JOB_FORM_ORDER.filter((id) => this.tier2Unlocked.has(id)),
      progressHint: this.getProgressHint(),
    };
  }
}
