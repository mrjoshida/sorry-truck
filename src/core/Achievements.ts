export interface RunBadgeInput {
  treesFelled: number;
  apologiesYelled: number;
  bigAirCount: number;
  buildingsSmashed: number;
  apologiesOwed: number;
  maxStars: number;
}

export interface RunBadge {
  id: string;
  label: string;
  hint: string;
  earned: boolean;
}

/**
 * Pure run-end stamp evaluator for the County Citation ticket and PNG postcard.
 */
export function evaluateRunBadges(stats: RunBadgeInput): RunBadge[] {
  return [
    {
      id: 'lumberjack',
      label: 'LUMBERJACK',
      hint: '5+ TREES FELLED',
      earned: stats.treesFelled >= 5,
    },
    {
      id: 'polite-menace',
      label: 'POLITE MENACE',
      hint: '10+ SORRYS YELLED',
      earned: stats.apologiesYelled >= 10,
    },
    {
      id: 'airborne-rig',
      label: 'AIRBORNE RIG',
      hint: 'STUNT RAMP BIG AIR',
      earned: stats.bigAirCount >= 1,
    },
    {
      id: 'window-shopper',
      label: 'WINDOW SHOPPER',
      hint: '2+ STOREFRONTS SMASHED',
      earned: stats.buildingsSmashed >= 2,
    },
  ];
}
