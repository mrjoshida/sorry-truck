export type WeatherZoneId = 'dusk' | 'harbor_fog' | 'coastal_storm' | 'neon_nightfall';

export interface WeatherSnapshot {
  zone: WeatherZoneId;
  label: string;
  rain01: number;
  fog01: number;
  night01: number;
  fogDensityScale: number;
  sunIntensityScale: number;
  rimIntensityScale: number;
  hemiIntensityScale: number;
  overrideActive: boolean;
}

interface WeatherTarget {
  label: string;
  rain01: number;
  fog01: number;
  night01: number;
  fogDensityScale: number;
  sunIntensityScale: number;
  rimIntensityScale: number;
  hemiIntensityScale: number;
}

// Keep in sync with HARBOR_LAT / HARBOR_LON in src/world/PlanetBuilder.ts
export const WEATHER_HARBOR_LAT = -0.62;
export const WEATHER_HARBOR_LON = -1.04;
export const WEATHER_HARBOR_RADIUS_RAD = 0.42;

const HARBOR_COS_THRESHOLD = Math.cos(WEATHER_HARBOR_RADIUS_RAD);
const HARBOR_UX = Math.cos(WEATHER_HARBOR_LAT) * Math.cos(WEATHER_HARBOR_LON);
const HARBOR_UY = Math.sin(WEATHER_HARBOR_LAT);
const HARBOR_UZ = Math.cos(WEATHER_HARBOR_LAT) * Math.sin(WEATHER_HARBOR_LON);

const WEATHER_TARGETS: Readonly<Record<WeatherZoneId, WeatherTarget>> = {
  dusk: {
    label: '',
    rain01: 0,
    fog01: 0,
    night01: 0,
    fogDensityScale: 1,
    sunIntensityScale: 1,
    rimIntensityScale: 1,
    hemiIntensityScale: 1,
  },
  harbor_fog: {
    label: 'HARBOR FOG',
    rain01: 0.14,
    fog01: 1,
    night01: 0.12,
    fogDensityScale: 1.85,
    sunIntensityScale: 0.82,
    rimIntensityScale: 0.92,
    hemiIntensityScale: 1.08,
  },
  coastal_storm: {
    label: 'COASTAL STORM',
    rain01: 1,
    fog01: 0.42,
    night01: 0.34,
    fogDensityScale: 1.48,
    sunIntensityScale: 0.68,
    rimIntensityScale: 1.24,
    hemiIntensityScale: 0.88,
  },
  neon_nightfall: {
    label: 'NEON NIGHTFALL',
    rain01: 0.28,
    fog01: 0.16,
    night01: 1,
    fogDensityScale: 1.18,
    sunIntensityScale: 0.56,
    rimIntensityScale: 1.56,
    hemiIntensityScale: 0.82,
  },
};

export function isValidWeatherZone(value: unknown): value is WeatherZoneId {
  return value === 'dusk' || value === 'harbor_fog' || value === 'coastal_storm' || value === 'neon_nightfall';
}

const ZONE_DWELL_SEC = 0.45;

function normalizeLon(lon: number): number {
  const twoPi = Math.PI * 2;
  return ((((lon + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
}

/**
 * Converts a 3D world position on Small Earth into spherical (lat, lon) radians
 * matching `writeSurfacePoint` in `src/world/PlanetMath.ts`.
 */
export function latLonFromUnitPos(x: number, y: number, z: number): { lat: number; lon: number } {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    return { lat: 0, lon: 0 };
  }
  const len = Math.hypot(x, y, z);
  if (len < 1e-6) return { lat: 0, lon: 0 };
  const uy = Math.max(-1, Math.min(1, y / len));
  return {
    lat: Math.asin(uy),
    lon: Math.atan2(z / len, x / len),
  };
}

/** Resolves the target weather zone from Small Earth coordinates and wanted stars. */
export function resolveWeatherZone(lat: number, lon: number, wantedStars: number): WeatherZoneId {
  const safeLat = Number.isFinite(lat) ? Math.max(-Math.PI * 0.5, Math.min(Math.PI * 0.5, lat)) : 0;
  const safeLon = Number.isFinite(lon) ? normalizeLon(lon) : 0;
  const safeStars = Number.isFinite(wantedStars) ? wantedStars : 0;

  const cosLat = Math.cos(safeLat);
  const ux = cosLat * Math.cos(safeLon);
  const uy = Math.sin(safeLat);
  const uz = cosLat * Math.sin(safeLon);

  if (ux * HARBOR_UX + uy * HARBOR_UY + uz * HARBOR_UZ > HARBOR_COS_THRESHOLD) {
    return 'harbor_fog';
  }
  if (Math.abs(safeLat) < 0.34 && safeLon >= 1.3 && safeLon <= 2.72 && safeStars >= 3) {
    return 'neon_nightfall';
  }
  if (safeLat < -0.28 || safeStars >= 4) {
    return 'coastal_storm';
  }
  return 'dusk';
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class WeatherDirector {
  private overrideZone: WeatherZoneId | null = null;
  private pendingZone: WeatherZoneId = 'dusk';
  private zoneDwellTimer = 0;
  private state: WeatherSnapshot;

  constructor() {
    this.state = this.makeSnapshot('dusk', false);
  }

  private makeSnapshot(zone: WeatherZoneId, overrideActive: boolean): WeatherSnapshot {
    const t = WEATHER_TARGETS[zone];
    return {
      zone,
      label: t.label,
      rain01: t.rain01,
      fog01: t.fog01,
      night01: t.night01,
      fogDensityScale: t.fogDensityScale,
      sunIntensityScale: t.sunIntensityScale,
      rimIntensityScale: t.rimIntensityScale,
      hemiIntensityScale: t.hemiIntensityScale,
      overrideActive,
    };
  }

  reset(): void {
    this.overrideZone = null;
    this.pendingZone = 'dusk';
    this.zoneDwellTimer = 0;
    this.state = this.makeSnapshot('dusk', false);
  }

  setOverride(zone: WeatherZoneId | null, instant = false): WeatherSnapshot {
    this.overrideZone = zone && isValidWeatherZone(zone) ? zone : null;
    this.zoneDwellTimer = 0;
    if (this.overrideZone) {
      this.pendingZone = this.overrideZone;
      if (instant) {
        this.state = this.makeSnapshot(this.overrideZone, true);
      } else {
        this.state.zone = this.overrideZone;
        this.state.label = WEATHER_TARGETS[this.overrideZone].label;
        this.state.overrideActive = true;
      }
    } else if (instant) {
      this.pendingZone = 'dusk';
      this.state = this.makeSnapshot('dusk', false);
    } else {
      this.state.overrideActive = false;
    }
    return this.getSnapshot();
  }

  update(
    dt: number,
    posX: number,
    posY: number,
    posZ: number,
    wantedStars: number,
  ): WeatherSnapshot {
    const { lat, lon } = latLonFromUnitPos(posX, posY, posZ);
    const targetZone = this.overrideZone ?? resolveWeatherZone(lat, lon, wantedStars);
    const target = WEATHER_TARGETS[targetZone];
    const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(0.25, dt)) : 0;
    const alpha = safeDt > 0 ? 1 - Math.exp(-safeDt * 1.15) : 0;

    if (this.overrideZone !== null) {
      this.pendingZone = targetZone;
      this.zoneDwellTimer = 0;
      this.state.zone = targetZone;
      this.state.label = target.label;
      this.state.overrideActive = true;
    } else {
      this.state.overrideActive = false;
      if (targetZone === this.state.zone) {
        this.pendingZone = targetZone;
        this.zoneDwellTimer = 0;
      } else {
        if (targetZone !== this.pendingZone) {
          this.pendingZone = targetZone;
          this.zoneDwellTimer = 0;
        }
        this.zoneDwellTimer += safeDt;
        if (this.zoneDwellTimer >= ZONE_DWELL_SEC) {
          this.state.zone = targetZone;
          this.state.label = target.label;
          this.zoneDwellTimer = 0;
        }
      }
    }

    if (alpha > 0) {
      this.state.rain01 = lerp(this.state.rain01, target.rain01, alpha);
      this.state.fog01 = lerp(this.state.fog01, target.fog01, alpha);
      this.state.night01 = lerp(this.state.night01, target.night01, alpha);
      this.state.fogDensityScale = lerp(this.state.fogDensityScale, target.fogDensityScale, alpha);
      this.state.sunIntensityScale = lerp(this.state.sunIntensityScale, target.sunIntensityScale, alpha);
      this.state.rimIntensityScale = lerp(this.state.rimIntensityScale, target.rimIntensityScale, alpha);
      this.state.hemiIntensityScale = lerp(this.state.hemiIntensityScale, target.hemiIntensityScale, alpha);
    }

    return this.state;
  }

  peekState(): Readonly<WeatherSnapshot> {
    return this.state;
  }

  getSnapshot(): WeatherSnapshot {
    return { ...this.state };
  }
}
