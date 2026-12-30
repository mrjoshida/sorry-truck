import type { WeaponId } from '../meta';
import { WEAPON_IDS } from '../meta';

export const ROAD_HALF_WIDTH = 5.6;
export const SHOULDER_WIDTH = 1.0;
export const GUARDRAIL_OFFSET_X = ROAD_HALF_WIDTH + 1.05; // 6.65m
export const LANE_CENTERS: readonly number[] = [-4.0, -1.4, 1.4, 4.0];
export const CHUNK_LENGTH = 80;
export const BIOME_LENGTH = 1200;
export const BIOME_TRANSITION_M = 140;

export type BiomeId = 'gorge' | 'desert' | 'coast';

export interface BiomePalette {
  readonly id: BiomeId;
  readonly label: string;
  readonly skyTop: string;
  readonly skyHorizon: string;
  readonly sunColor: string;
  readonly sunElev: number;
  readonly fogColor: string;
  readonly fogDensity: number;
  readonly groundNear: string;
  readonly groundFar: string;
  readonly roadTint: string;
  readonly hemiSky: string;
  readonly hemiGround: string;
  readonly keyColor: string;
  readonly keyIntensity: number;
  readonly nightFactor: number;
  readonly fogFactor: number;
  readonly bossName: string;
}

export const BIOME_ORDER: readonly BiomeId[] = ['gorge', 'desert', 'coast'];

export const BIOME_PALETTES: Record<BiomeId, BiomePalette> = {
  gorge: {
    id: 'gorge',
    label: 'COLUMBIA GORGE',
    skyTop: '#101830',
    skyHorizon: '#e07a3d',
    sunColor: '#ffbe6b',
    sunElev: 0.16,
    fogColor: '#1d2740',
    fogDensity: 0.0046,
    groundNear: '#273827',
    groundFar: '#16231d',
    roadTint: '#252932',
    hemiSky: '#7ea2dc',
    hemiGround: '#2f2922',
    keyColor: '#ffbe7a',
    keyIntensity: 2.35,
    nightFactor: 0.15,
    fogFactor: 0.18,
    bossName: 'IRON JAW',
  },
  desert: {
    id: 'desert',
    label: 'HIGH DESERT',
    skyTop: '#241432',
    skyHorizon: '#f2784b',
    sunColor: '#ffd485',
    sunElev: 0.22,
    fogColor: '#38232d',
    fogDensity: 0.0038,
    groundNear: '#7a442d',
    groundFar: '#4c2b22',
    roadTint: '#2d282c',
    hemiSky: '#f4a27b',
    hemiGround: '#4a2b1c',
    keyColor: '#ffd399',
    keyIntensity: 2.65,
    nightFactor: 0.0,
    fogFactor: 0.08,
    bossName: 'VIPER CAPTAIN',
  },
  coast: {
    id: 'coast',
    label: 'COASTAL TWILIGHT',
    skyTop: '#0b1426',
    skyHorizon: '#3c6e8c',
    sunColor: '#98d8f0',
    sunElev: 0.09,
    fogColor: '#142334',
    fogDensity: 0.0054,
    groundNear: '#1e2c2e',
    groundFar: '#111b22',
    roadTint: '#202630',
    hemiSky: '#6997c4',
    hemiGround: '#1a232b',
    keyColor: '#a8cfff',
    keyIntensity: 1.85,
    nightFactor: 0.52,
    fogFactor: 0.45,
    bossName: 'HIGHWAY WARDEN',
  },
};

export interface RoadSample {
  s: number;
  centerX: number;
  elevationY: number;
  bankRad: number;
  slopeRad: number;
  headingRad: number;
  curvature: number;
  verticalCurvature: number;
  biomeIndex: number;
  biome: BiomeId;
  nextBiome: BiomeId;
  biomeBlend: number;
}

export interface WorldPose {
  x: number;
  y: number;
  z: number;
  bankRad: number;
  slopeRad: number;
  headingRad: number;
}

export type ChunkHazardKind = 'ramp' | 'boost_arch' | 'barrier' | 'oil_slick';

export interface ChunkHazard {
  id: string;
  kind: ChunkHazardKind;
  s: number;
  lateralX: number;
  halfWidth: number;
  halfLength: number;
}

export interface ChunkPickup {
  id: string;
  s: number;
  lateralX: number;
  weaponId: WeaponId;
}

export type PropRootName =
  | 'Prop_GuardrailPost'
  | 'Prop_HighwaySignGantry'
  | 'Prop_MileMarker'
  | 'Prop_StuntRamp'
  | 'Prop_RoadBarrier'
  | 'Prop_DouglasFir'
  | 'Prop_RedRockMesa'
  | 'Prop_HighwayLamp'
  | 'Prop_OilSlickBarrel'
  | 'Prop_SpeedBoostArch';

export interface ChunkPropPlacement {
  root: PropRootName;
  s: number;
  lateralX: number;
  yOffset: number;
  yawOffset: number;
  scale: number;
  followBank: boolean;
}

export interface ChunkFeatureSet {
  chunkIndex: number;
  startS: number;
  biome: BiomeId;
  hazards: ChunkHazard[];
  pickups: ChunkPickup[];
  props: ChunkPropPlacement[];
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function roadCenterX(s: number): number {
  const safeS = Number.isFinite(s) ? Math.max(0, s) : 0;
  // Ramp smoothly out of straightaway for clean title showcase & launch
  const introRamp = clamp((safeS - 45) / 110, 0, 1);
  const env = introRamp * introRamp * (3 - 2 * introRamp);
  return env * (
    Math.sin(safeS * 0.0048) * 16.5 +
    Math.sin(safeS * 0.0112 + 1.1) * 7.5 +
    Math.sin(safeS * 0.0021 + 0.4) * 12.0
  );
}

function roadElevationY(s: number): number {
  const safeS = Number.isFinite(s) ? Math.max(0, s) : 0;
  const introRamp = clamp((safeS - 35) / 90, 0, 1);
  const env = introRamp * introRamp * (3 - 2 * introRamp);
  return env * (
    Math.sin(safeS * 0.0076) * 4.8 +
    Math.sin(safeS * 0.0165 + 0.7) * 2.1 +
    Math.sin(safeS * 0.0031) * 3.4
  );
}

export function getBiomeForIndex(biomeIndex: number): BiomeId {
  const safeIdx = Number.isFinite(biomeIndex) ? Math.floor(biomeIndex) : 0;
  const wrapped = ((safeIdx % BIOME_ORDER.length) + BIOME_ORDER.length) % BIOME_ORDER.length;
  return BIOME_ORDER[wrapped];
}

export function sampleRoad(s: number): RoadSample {
  const safeS = Number.isFinite(s) ? Math.max(0, s) : 0;
  const ds = 1.0;
  const x0 = roadCenterX(Math.max(0, safeS - ds));
  const x1 = roadCenterX(safeS);
  const x2 = roadCenterX(safeS + ds);

  const y0 = roadElevationY(Math.max(0, safeS - ds));
  const y1 = roadElevationY(safeS);
  const y2 = roadElevationY(safeS + ds);

  const dxdS = (x2 - x0) / (safeS >= ds ? 2 * ds : ds);
  const dydS = (y2 - y0) / (safeS >= ds ? 2 * ds : ds);
  const d2xdS2 = safeS >= ds ? (x2 - 2 * x1 + x0) / (ds * ds) : 0;
  const d2ydS2 = safeS >= ds ? (y2 - 2 * y1 + y0) / (ds * ds) : 0;

  // Negative sign because forward travel is along -Z; turning right (+X) tilts yaw clockwise
  const headingRad = -Math.atan(dxdS);
  const slopeRad = Math.atan(dydS);
  const bankRad = clamp(-d2xdS2 * 38.0, -0.14, 0.14);

  const biomeIndex = Math.floor(safeS / BIOME_LENGTH);
  const localS = safeS - biomeIndex * BIOME_LENGTH;
  const blendStart = BIOME_LENGTH - BIOME_TRANSITION_M;
  const biomeBlend = localS > blendStart ? clamp((localS - blendStart) / BIOME_TRANSITION_M, 0, 1) : 0;

  return {
    s: safeS,
    centerX: x1,
    elevationY: y1,
    bankRad,
    slopeRad,
    headingRad,
    curvature: d2xdS2,
    verticalCurvature: d2ydS2,
    biomeIndex,
    biome: getBiomeForIndex(biomeIndex),
    nextBiome: getBiomeForIndex(biomeIndex + 1),
    biomeBlend,
  };
}

export function roadToWorld(s: number, lateralX: number, heightOffset = 0): WorldPose {
  const r = sampleRoad(s);
  const cosB = Math.cos(r.bankRad);
  const sinB = Math.sin(r.bankRad);
  return {
    x: r.centerX + lateralX * cosB,
    y: r.elevationY + lateralX * sinB + heightOffset,
    z: -r.s,
    bankRad: r.bankRad,
    slopeRad: r.slopeRad,
    headingRad: r.headingRad,
  };
}

/** Deterministic PRNG (Mulberry32) so chunk layouts are repeatable across tests and sessions. */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateChunkFeatures(chunkIndex: number): ChunkFeatureSet {
  const safeIdx = Math.max(0, Math.floor(chunkIndex));
  const startS = safeIdx * CHUNK_LENGTH;
  const midSample = sampleRoad(startS + CHUNK_LENGTH * 0.5);
  const biome = midSample.biome;
  const rng = makeRng(0x517cc1b7 ^ Math.imul(safeIdx + 1, 0x27d4eb2d));

  const hazards: ChunkHazard[] = [];
  const pickups: ChunkPickup[] = [];
  const props: ChunkPropPlacement[] = [];

  // Discrete guardrail posts every 4m (continuous W-beam rails are extruded directly along the spline in HighwayWorldView)
  for (let localS = 2; localS < CHUNK_LENGTH; localS += 4.0) {
    const s = startS + localS;
    props.push({
      root: 'Prop_GuardrailPost',
      s,
      lateralX: -GUARDRAIL_OFFSET_X,
      yOffset: -0.05,
      yawOffset: Math.PI / 2,
      scale: 1.0,
      followBank: true,
    });
    props.push({
      root: 'Prop_GuardrailPost',
      s,
      lateralX: GUARDRAIL_OFFSET_X,
      yOffset: -0.05,
      yawOffset: -Math.PI / 2,
      scale: 1.0,
      followBank: true,
    });
  }

  // Highway lamps: dense in Coastal Twilight, periodic in Gorge, sparse in High Desert
  const lampStep = biome === 'coast' ? 20 : biome === 'gorge' ? 40 : 80;
  for (let localS = 10; localS < CHUNK_LENGTH; localS += lampStep) {
    const s = startS + localS;
    const side = Math.floor((safeIdx * 4 + localS) / lampStep) % 2 === 0 ? -1 : 1;
    props.push({
      root: 'Prop_HighwayLamp',
      s,
      lateralX: side * (GUARDRAIL_OFFSET_X + 0.9),
      yOffset: 0,
      // Left side (-X) rotates -PI/2 so cobra arm reaches +X over the road; right side rotates +PI/2
      yawOffset: side < 0 ? -Math.PI / 2 : Math.PI / 2,
      scale: 1.05,
      followBank: false,
    });
  }

  // Mile markers on right shoulder facing oncoming player (+Z)
  if (safeIdx % 2 === 1) {
    props.push({
      root: 'Prop_MileMarker',
      s: startS + 14,
      lateralX: GUARDRAIL_OFFSET_X + 0.9,
      yOffset: 0,
      yawOffset: Math.PI,
      scale: 1.15,
      followBank: false,
    });
  }

  // Overhead highway sign gantries wide enough to sit cleanly outside both guardrails
  if (safeIdx === 1 || (safeIdx > 1 && safeIdx % 5 === 0)) {
    props.push({
      root: 'Prop_HighwaySignGantry',
      s: startS + 32,
      lateralX: 0,
      yOffset: -0.15,
      yawOffset: 0,
      scale: 1.52,
      followBank: false,
    });
  }

  // Biome-pure flanking scenery: Fir trees ONLY in gorge/coast, RedRockMesa ONLY in desert
  // Sunk deep into terrain slopes so bases never appear flat-cut or floating
  if (biome === 'desert') {
    const mesaCount = 4;
    for (let i = 0; i < mesaCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const lat = side * (17 + rng() * 20);
      const s = startS + 8 + i * (CHUNK_LENGTH / mesaCount) + rng() * 8;
      props.push({
        root: 'Prop_RedRockMesa',
        s,
        lateralX: lat,
        yOffset: -2.4,
        yawOffset: rng() * Math.PI * 2,
        scale: 1.25 + rng() * 1.45,
        followBank: false,
      });
    }
  } else {
    const firCount = biome === 'gorge' ? 12 : 9;
    for (let i = 0; i < firCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const lat = side * (11.5 + rng() * 19);
      const s = startS + (i + rng()) * (CHUNK_LENGTH / firCount);
      props.push({
        root: 'Prop_DouglasFir',
        s,
        lateralX: lat,
        yOffset: -1.4,
        yawOffset: rng() * Math.PI * 2,
        scale: 0.95 + rng() * 1.25,
        followBank: false,
      });
    }
  }

  // Keep chunks 0 and 1 clean of road-blocking hazards for launch & title showcase
  if (safeIdx <= 1) {
    return { chunkIndex: safeIdx, startS, biome, hazards, pickups, props };
  }

  // Stunt ramp (rotated PI around Y so entry slope faces +Z toward rider moving -Z!)
  const pattern = safeIdx % 4;
  if (pattern === 0 || (pattern === 2 && rng() > 0.35)) {
    const laneIdx = Math.floor(rng() * 4);
    const rampLat = LANE_CENTERS[laneIdx] * 0.85;
    const rampS = startS + 26 + rng() * 18;
    hazards.push({
      id: `ramp-${safeIdx}`,
      kind: 'ramp',
      s: rampS,
      lateralX: rampLat,
      halfWidth: 1.85,
      halfLength: 2.9,
    });
    props.push({
      root: 'Prop_StuntRamp',
      s: rampS,
      lateralX: rampLat,
      yOffset: 0,
      yawOffset: Math.PI,
      scale: 1.0,
      followBank: true,
    });
  }

  // Speed boost arch
  if (pattern === 1 || safeIdx % 6 === 3) {
    const archS = startS + 52;
    hazards.push({
      id: `arch-${safeIdx}`,
      kind: 'boost_arch',
      s: archS,
      lateralX: 0,
      halfWidth: ROAD_HALF_WIDTH,
      halfLength: 1.6,
    });
    props.push({
      root: 'Prop_SpeedBoostArch',
      s: archS,
      lateralX: 0,
      yOffset: 0,
      yawOffset: 0,
      scale: 1.38,
      followBank: false,
    });
  }

  // Jersey concrete road barrier (never blocks all lanes)
  if (pattern === 2 || (pattern === 3 && rng() > 0.4)) {
    const laneIdx = Math.floor(rng() * 4);
    const barLat = LANE_CENTERS[laneIdx];
    const barS = startS + 44 + rng() * 18;
    hazards.push({
      id: `barrier-${safeIdx}`,
      kind: 'barrier',
      s: barS,
      lateralX: barLat,
      halfWidth: 1.55,
      halfLength: 0.75,
    });
    props.push({
      root: 'Prop_RoadBarrier',
      s: barS,
      lateralX: barLat,
      yOffset: 0,
      yawOffset: 0,
      scale: 0.96,
      followBank: true,
    });
  }

  // Oil slick + roadside barrel marker
  if (pattern === 3 || (pattern === 1 && rng() > 0.45)) {
    const side = rng() > 0.5 ? 1 : -1;
    const slickLat = side * (1.2 + rng() * 2.4);
    const slickS = startS + 18 + rng() * 22;
    hazards.push({
      id: `oil-${safeIdx}`,
      kind: 'oil_slick',
      s: slickS,
      lateralX: slickLat,
      halfWidth: 1.45,
      halfLength: 3.1,
    });
    props.push({
      root: 'Prop_OilSlickBarrel',
      s: slickS + 0.8,
      lateralX: side * (ROAD_HALF_WIDTH - 0.15),
      yOffset: 0,
      yawOffset: rng() * Math.PI * 2,
      scale: 1.0,
      followBank: true,
    });
  }

  // Roadside weapon pickup cycling through all 6 weapons
  if (safeIdx % 2 === 0 || rng() > 0.6) {
    const weaponId = WEAPON_IDS[(safeIdx + Math.floor(rng() * WEAPON_IDS.length)) % WEAPON_IDS.length];
    const laneIdx = Math.floor(rng() * 4);
    pickups.push({
      id: `wpn-${safeIdx}`,
      s: startS + 62 + rng() * 10,
      lateralX: LANE_CENTERS[laneIdx],
      weaponId,
    });
  }

  return { chunkIndex: safeIdx, startS, biome, hazards, pickups, props };
}
