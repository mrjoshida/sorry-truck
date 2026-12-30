export interface PlannedBike {
  readonly id: string;
  readonly name: string;
  readonly style: string;
  readonly accent: string;
  readonly note: string;
}

export interface PlannedWeapon {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}

export const HOG_RASH_BIKES: readonly PlannedBike[] = [
  {
    id: 'the-pack',
    name: 'THE PACK',
    style: 'Flame Chopper',
    accent: '#ff5a00',
    note: 'Long-fork skeleton chopper built for heavy hits and wide swings.',
  },
  {
    id: 'pit-viper',
    name: 'PIT VIPER',
    style: 'Neon Sportbike',
    accent: '#ff2bd6',
    note: 'Low-slung neon fairing built for top speed and tight lane splits.',
  },
  {
    id: 'sorrry-hog',
    name: 'SORRRY HOG',
    style: 'Skull Cruiser',
    accent: '#39ff14',
    note: 'Weathered blue bruiser with neon-green shades and a grudge.',
  },
];

export const HOG_RASH_WEAPONS: readonly PlannedWeapon[] = [
  { id: 'chain', name: 'Heavy Chain', role: 'Long reach, pulls riders off balance' },
  { id: 'bat', name: 'Aluminum Bat', role: 'Fast swing, big knockback' },
  { id: 'crowbar', name: 'Steel Crowbar', role: 'Breaks through armored escorts' },
  { id: 'wrench', name: 'Pipe Wrench', role: 'Heavy stun' },
  { id: 'rebar', name: 'Rebar Pipe', role: 'Balanced mid-range hits' },
  { id: 'cone', name: 'Traffic Cone', role: 'Roadside bonk' },
];
