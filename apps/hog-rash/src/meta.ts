import type { PlayableRigId } from '@sorry-truck/shared/flavor/VariantFlavor';

export type BikeId = 'the-pack' | 'pit-viper' | 'sorrry-hog';
export type WeaponId = 'chain' | 'bat' | 'crowbar' | 'wrench' | 'rebar' | 'cone';

export interface PlannedBike {
  readonly id: BikeId;
  readonly name: string;
  readonly style: string;
  readonly accent: string;
  readonly note: string;
  readonly glbPath: string;
  readonly audioRig: PlayableRigId;
  readonly hasBuiltInRider: boolean;
  readonly topSpeedMps: number;
  readonly accelMps2: number;
  readonly handling: number;
  readonly meleePower: number;
  readonly maxHp: number;
  readonly starterWeapon: WeaponId;
}

export interface PlannedWeapon {
  readonly id: WeaponId;
  readonly name: string;
  readonly role: string;
  readonly nodeName: string;
  readonly damage: number;
  readonly heavyMultiplier: number;
  readonly reachM: number;
  readonly knockback: number;
  readonly windupSec: number;
  readonly activeSec: number;
  readonly recoverySec: number;
  readonly maxDurability: number;
  readonly armorBreak: boolean;
  readonly accent: string;
}

export const HOG_RASH_BIKES: readonly PlannedBike[] = [
  {
    id: 'the-pack',
    name: 'THE PACK',
    style: 'Flame Chopper',
    accent: '#ff5a00',
    note: 'Long-fork skeleton chopper built for heavy hits and wide swings.',
    glbPath: '/assets/models/the_pack_chopper.glb',
    audioRig: 'the-pack',
    hasBuiltInRider: true,
    topSpeedMps: 54,
    accelMps2: 24,
    handling: 0.95,
    meleePower: 1.25,
    maxHp: 450,
    starterWeapon: 'chain',
  },
  {
    id: 'pit-viper',
    name: 'PIT VIPER',
    style: 'Neon Sportbike',
    accent: '#ff2bd6',
    note: 'Low-slung neon fairing built for top speed and tight lane splits.',
    glbPath: '/assets/models/pit_viper_bike.glb',
    audioRig: 'pit-viper',
    hasBuiltInRider: false,
    topSpeedMps: 62,
    accelMps2: 30,
    handling: 1.22,
    meleePower: 0.95,
    maxHp: 320,
    starterWeapon: 'bat',
  },
  {
    id: 'sorrry-hog',
    name: 'SORRRY HOG',
    style: 'Skull Cruiser',
    accent: '#39ff14',
    note: 'Weathered blue bruiser with neon-green shades and a grudge.',
    glbPath: '/assets/models/sorrry_hog.glb',
    audioRig: 'skull',
    hasBuiltInRider: false,
    topSpeedMps: 57,
    accelMps2: 26,
    handling: 1.06,
    meleePower: 1.12,
    maxHp: 380,
    starterWeapon: 'crowbar',
  },
];

export const HOG_RASH_WEAPONS: readonly PlannedWeapon[] = [
  {
    id: 'chain',
    name: 'Heavy Chain',
    role: 'Long reach, pulls riders off balance',
    nodeName: 'Weapon_Chain',
    damage: 24,
    heavyMultiplier: 1.75,
    reachM: 2.75,
    knockback: 7.2,
    windupSec: 0.12,
    activeSec: 0.22,
    recoverySec: 0.22,
    maxDurability: 18,
    armorBreak: false,
    accent: '#94a3b8',
  },
  {
    id: 'bat',
    name: 'Aluminum Bat',
    role: 'Fast swing, big knockback',
    nodeName: 'Weapon_Bat',
    damage: 22,
    heavyMultiplier: 1.65,
    reachM: 2.35,
    knockback: 10.5,
    windupSec: 0.08,
    activeSec: 0.19,
    recoverySec: 0.18,
    maxDurability: 16,
    armorBreak: false,
    accent: '#facc15',
  },
  {
    id: 'crowbar',
    name: 'Steel Crowbar',
    role: 'Breaks through armored escorts',
    nodeName: 'Weapon_Crowbar',
    damage: 28,
    heavyMultiplier: 1.85,
    reachM: 2.25,
    knockback: 8.0,
    windupSec: 0.10,
    activeSec: 0.20,
    recoverySec: 0.20,
    maxDurability: 20,
    armorBreak: true,
    accent: '#ef4444',
  },
  {
    id: 'wrench',
    name: 'Pipe Wrench',
    role: 'Heavy stun',
    nodeName: 'Weapon_Wrench',
    damage: 32,
    heavyMultiplier: 1.9,
    reachM: 2.15,
    knockback: 9.2,
    windupSec: 0.13,
    activeSec: 0.21,
    recoverySec: 0.24,
    maxDurability: 18,
    armorBreak: true,
    accent: '#fb923c',
  },
  {
    id: 'rebar',
    name: 'Rebar Pipe',
    role: 'Balanced mid-range hits',
    nodeName: 'Weapon_Rebar',
    damage: 25,
    heavyMultiplier: 1.7,
    reachM: 2.40,
    knockback: 8.4,
    windupSec: 0.10,
    activeSec: 0.20,
    recoverySec: 0.20,
    maxDurability: 16,
    armorBreak: false,
    accent: '#a3a3a3',
  },
  {
    id: 'cone',
    name: 'Traffic Cone',
    role: 'Roadside bonk',
    nodeName: 'Weapon_Cone',
    damage: 14,
    heavyMultiplier: 1.45,
    reachM: 2.05,
    knockback: 5.5,
    windupSec: 0.07,
    activeSec: 0.18,
    recoverySec: 0.16,
    maxDurability: 12,
    armorBreak: false,
    accent: '#ff6b1a',
  },
];

export const BIKE_IDS: readonly BikeId[] = HOG_RASH_BIKES.map((b) => b.id);
export const WEAPON_IDS: readonly WeaponId[] = HOG_RASH_WEAPONS.map((w) => w.id);

export function getBikeDef(id: BikeId): PlannedBike {
  return HOG_RASH_BIKES.find((b) => b.id === id) ?? HOG_RASH_BIKES[0];
}

export function getWeaponDef(id: WeaponId): PlannedWeapon {
  return HOG_RASH_WEAPONS.find((w) => w.id === id) ?? HOG_RASH_WEAPONS[0];
}
