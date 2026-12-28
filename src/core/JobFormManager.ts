export type JobFormId = 'stock' | 'logging' | 'dozer' | 'tanker' | 'broadcast';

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
  gasPumpsExploded?: number;
  chopperDazzled: boolean;
  wantedStars: number;
  copsWrecked: number;
}

export interface JobFormUnlockEvent {
  form: JobFormId;
  def: JobFormDef;
}

export interface JobFormStateSnapshot {
  activeForm: JobFormId;
  def: JobFormDef;
  unlockedForms: JobFormId[];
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

export const LOGGING_UNLOCK_TREES = 3;
export const DOZER_UNLOCK_BUILDINGS = 2;
export const TANKER_UNLOCK_PUMPS = 4;
export const BROADCAST_UNLOCK_STARS = 4;
export const BROADCAST_UNLOCK_WRECKS = 3;

/**
 * Pure headless-safe progression manager for mid-run modular truck Job Forms.
 * Unlocks kits from signature gameplay chaos and exposes compact gameplay perks.
 */
export class JobFormManager {
  private activeForm: JobFormId = 'stock';
  private unlocked = new Set<JobFormId>(['stock']);

  reset(): void {
    this.activeForm = 'stock';
    this.unlocked = new Set<JobFormId>(['stock']);
  }

  evaluateUnlocks(input: JobFormUnlockInput): JobFormUnlockEvent | null {
    const candidates: Array<{ id: JobFormId; met: boolean }> = [
      { id: 'logging', met: input.treesFelled >= LOGGING_UNLOCK_TREES },
      { id: 'dozer', met: input.buildingsSmashed >= DOZER_UNLOCK_BUILDINGS },
      {
        id: 'tanker',
        met: input.canopyCollapsed || (input.gasPumpsExploded ?? 0) >= TANKER_UNLOCK_PUMPS,
      },
      {
        id: 'broadcast',
        met:
          input.chopperDazzled ||
          (input.wantedStars >= BROADCAST_UNLOCK_STARS &&
            input.copsWrecked >= BROADCAST_UNLOCK_WRECKS),
      },
    ];

    let newest: JobFormId | null = null;
    for (const c of candidates) {
      if (c.met && !this.unlocked.has(c.id)) {
        this.unlocked.add(c.id);
        newest = c.id;
      }
    }

    if (newest !== null) {
      this.activeForm = newest;
      return { form: newest, def: JOB_FORM_DEFS[newest] };
    }
    return null;
  }

  setActiveForm(id: JobFormId, forceUnlock = false): boolean {
    if (!JOB_FORM_ORDER.includes(id)) return false;
    if (forceUnlock) {
      this.unlocked.add(id);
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

  getScoreMultiplier(): number {
    return this.activeForm === 'broadcast' ? 1.25 : 1.0;
  }

  getBuildingImpactBoost(): number {
    return this.activeForm === 'dozer' ? 1.6 : 1.0;
  }

  getBuildingDamageTakenScale(): number {
    return this.activeForm === 'dozer' ? 0.5 : 1.0;
  }

  getBuildingRecoilScale(): number {
    return this.activeForm === 'dozer' ? 0.45 : 1.0;
  }

  getApologyRadiusMultiplier(): number {
    return this.activeForm === 'tanker' ? 1.35 : 1.0;
  }

  hasLogDropPerk(): boolean {
    return this.activeForm === 'logging';
  }

  hasFuelFlameBoost(): boolean {
    return this.activeForm === 'tanker';
  }

  getState(): JobFormStateSnapshot {
    return {
      activeForm: this.activeForm,
      def: JOB_FORM_DEFS[this.activeForm],
      unlockedForms: JOB_FORM_ORDER.filter((id) => this.unlocked.has(id)),
    };
  }
}
