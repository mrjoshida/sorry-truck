export type PoliceUnitType = 'cruiser' | 'swat' | 'interceptor' | 'enforcer';
export type PoliceHeatTier = 0 | 1 | 2 | 3;

export interface PoliceHeatProfile {
  tier: PoliceHeatTier;
  heat01: number;
  tierLabel: string;
  desiredPoolSize: number;
  spikeCooldownSec: number;
  spikeCap: number;
  usePredictiveIntercept: boolean;
  stunRecoveryRate: number;
  ramDamageScale: number;
  flankWidthScale: number;
  boxedInFillRate: number;
  chopperSwoopCooldownSec: number;
  speedBonusMps: number;
}

const BASE_STAR_POOL = [0, 2, 4, 6, 8, 10] as const;

/**
 * Pure headless overdrive escalation curve past $250k (5 stars).
 * Replaces artificial passive 5-star HP bleed with escalating police composition,
 * intercept tactics, roadblocks, and capture pressure inside a fixed <= 12 unit pool.
 */
export function computePoliceHeat(apologiesOwed: number, wantedStars: number): PoliceHeatProfile {
  const stars = Math.max(0, Math.min(5, Math.floor(wantedStars)));
  const owed = Number.isFinite(apologiesOwed) ? Math.max(0, apologiesOwed) : 0;

  if (stars < 5) {
    return {
      tier: 0,
      heat01: 0,
      tierLabel: '',
      desiredPoolSize: BASE_STAR_POOL[stars],
      spikeCooldownSec: 18.0,
      spikeCap: 2,
      usePredictiveIntercept: false,
      stunRecoveryRate: 1.0,
      ramDamageScale: 1.0,
      flankWidthScale: 1.0,
      boxedInFillRate: 1.0,
      chopperSwoopCooldownSec: 18.0,
      speedBonusMps: 0,
    };
  }

  const heat01 = Math.min(1, Math.log10(Math.max(1, owed / 250_000)) / Math.log10(64));

  let tier: PoliceHeatTier = 0;
  let tierLabel = '';
  let desiredPoolSize = 10;
  let spikeCooldownSec = 18.0;
  let spikeCap = 2;
  let stunRecoveryRate = 1.0;
  let ramDamageScale = 1.0;
  let flankWidthScale = 1.0;
  let boxedInFillRate = 1.0;
  let chopperSwoopCooldownSec = 18.0;

  if (owed >= 12_000_000) {
    tier = 3;
    tierLabel = 'NATIONAL EMERGENCY!';
    desiredPoolSize = 12;
    spikeCooldownSec = 9.0;
    spikeCap = 3;
    stunRecoveryRate = 1.5;
    ramDamageScale = 1.3;
    flankWidthScale = 0.72;
    boxedInFillRate = 1.35;
    chopperSwoopCooldownSec = 7.5;
  } else if (owed >= 4_000_000) {
    tier = 2;
    tierLabel = 'HEAVY ENFORCERS EN ROUTE!';
    desiredPoolSize = 11;
    spikeCooldownSec = 10.5;
    spikeCap = 3;
    stunRecoveryRate = 1.35;
    ramDamageScale = 1.2;
    flankWidthScale = 0.82;
    boxedInFillRate = 1.15;
    chopperSwoopCooldownSec = 9.0;
  } else if (owed >= 1_000_000) {
    tier = 1;
    tierLabel = 'STATE PATROL DEPLOYED!';
    desiredPoolSize = 10;
    spikeCooldownSec = 12.0;
    spikeCap = 3;
    stunRecoveryRate = 1.12;
    ramDamageScale = 1.1;
    flankWidthScale = 0.9;
    boxedInFillRate = 1.0;
    chopperSwoopCooldownSec = 18.0;
  }

  return {
    tier,
    heat01,
    tierLabel,
    desiredPoolSize,
    spikeCooldownSec,
    spikeCap,
    usePredictiveIntercept: tier >= 1,
    stunRecoveryRate,
    ramDamageScale,
    flankWidthScale,
    boxedInFillRate,
    chopperSwoopCooldownSec,
    speedBonusMps: heat01 * 3.5,
  };
}

/** Deterministic unit archetype assignment per pool slot to upgrade composition without pool bloat. */
export function pickPoliceUnitType(
  slotIndex: number,
  wantedStars: number,
  tier: PoliceHeatTier,
): PoliceUnitType {
  if (wantedStars < 4) return 'cruiser';
  if (wantedStars === 4) return slotIndex % 4 === 3 ? 'swat' : 'cruiser';

  if (tier === 0) {
    return slotIndex % 4 === 3 ? 'swat' : 'cruiser';
  }
  if (tier === 1) {
    if (slotIndex === 2 || slotIndex === 4 || slotIndex === 7) return 'interceptor';
    if (slotIndex === 3 || slotIndex === 9) return 'swat';
    return 'cruiser';
  }
  if (tier === 2) {
    if (slotIndex === 2 || slotIndex === 6) return 'enforcer';
    if (slotIndex === 0 || slotIndex === 1 || slotIndex === 4 || slotIndex === 7 || slotIndex === 10) {
      return 'interceptor';
    }
    if (slotIndex === 3 || slotIndex === 8) return 'swat';
    return 'cruiser';
  }
  // Tier 3: National Emergency phases out basic Sheriff SUVs completely.
  if (slotIndex === 2 || slotIndex === 6 || slotIndex === 10) return 'enforcer';
  if (slotIndex === 3 || slotIndex === 7 || slotIndex === 11) return 'swat';
  return 'interceptor';
}
