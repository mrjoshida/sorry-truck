import { describe, expect, it } from 'vitest';
import { HARBOR_LAT, HARBOR_LON } from '../src/world/PlanetBuilder';
import { surfacePoint } from '../src/world/PlanetMath';
import {
  WEATHER_HARBOR_LAT,
  WEATHER_HARBOR_LON,
  WeatherDirector,
  isValidWeatherZone,
  latLonFromUnitPos,
  resolveWeatherZone,
} from '../src/core/WeatherDirector';
import { ColorGradePass } from '@sorry-truck/shared/render/ColorGradePass';

describe('WeatherDirector biome & heat resolution', () => {
  it('stays in sync with PlanetBuilder harbor coordinates', () => {
    expect(WEATHER_HARBOR_LAT).toBeCloseTo(HARBOR_LAT, 6);
    expect(WEATHER_HARBOR_LON).toBeCloseTo(HARBOR_LON, 6);
  });

  it('round-trips spherical lat/lon matching PlanetMath surfacePoint', () => {
    const samples = [
      [0, 0],
      [0, 2.1],
      [HARBOR_LAT, HARBOR_LON],
      [0.45, -2.5],
      [-0.78, 1.25],
    ] as const;
    for (const [lat, lon] of samples) {
      const pt = surfacePoint(lat, lon, 0);
      const res = latLonFromUnitPos(pt.x, pt.y, pt.z);
      expect(res.lat).toBeCloseTo(lat, 5);
      expect(res.lon).toBeCloseTo(lon, 5);
    }
    expect(latLonFromUnitPos(Number.NaN, 0, 0)).toEqual({ lat: 0, lon: 0 });
    expect(latLonFromUnitPos(0, 0, 0)).toEqual({ lat: 0, lon: 0 });
  });

  it('resolves spawn to dusk, harbor to harbor_fog, downtown high heat to neon_nightfall, and storm outside', () => {
    expect(resolveWeatherZone(0, 0, 0)).toBe('dusk');
    expect(resolveWeatherZone(HARBOR_LAT, HARBOR_LON, 0)).toBe('harbor_fog');
    expect(resolveWeatherZone(0, 2.1, 2)).toBe('dusk');
    expect(resolveWeatherZone(0, 2.1, 3)).toBe('neon_nightfall');
    expect(resolveWeatherZone(0, 2.1, 5)).toBe('neon_nightfall');
    expect(resolveWeatherZone(-0.5, 0.5, 0)).toBe('coastal_storm');
    expect(resolveWeatherZone(0.1, 0.0, 4)).toBe('coastal_storm');
  });

  it('transitions smoothly, handles overrides, guards NaN dt, and resets cleanly to dusk baseline', () => {
    const wd = new WeatherDirector();
    expect(wd.getSnapshot()).toMatchObject({
      zone: 'dusk',
      label: '',
      rain01: 0,
      fog01: 0,
      night01: 0,
      fogDensityScale: 1,
      sunIntensityScale: 1,
      overrideActive: false,
    });

    const harborPt = surfacePoint(HARBOR_LAT, HARBOR_LON, 0);
    // Immediate atmosphere blending starts right away while label waits for dwell hysteresis
    const first = wd.update(0.1, harborPt.x, harborPt.y, harborPt.z, 0);
    expect(first.zone).toBe('dusk');
    expect(first.fog01).toBeGreaterThan(0);
    expect(first.fog01).toBeLessThan(1);

    // Guard NaN and negative dt without poisoning state
    const nanStep = wd.update(Number.NaN, harborPt.x, harborPt.y, harborPt.z, 0);
    expect(Number.isFinite(nanStep.fog01)).toBe(true);
    expect(Number.isFinite(nanStep.fogDensityScale)).toBe(true);
    const negStep = wd.update(-0.5, harborPt.x, harborPt.y, harborPt.z, 0);
    expect(negStep.fog01).toBeCloseTo(nanStep.fog01, 6);

    // Dwell hysteresis flips zone & label cleanly after sustained entry
    for (let i = 0; i < 4; i++) {
      wd.update(0.15, harborPt.x, harborPt.y, harborPt.z, 0);
    }
    expect(wd.getSnapshot().zone).toBe('harbor_fog');
    expect(wd.getSnapshot().label).toBe('HARBOR FOG');

    // Converge toward harbor fog (and verify dt > 0.25 clamps cleanly)
    for (let i = 0; i < 40; i++) {
      wd.update(0.8, harborPt.x, harborPt.y, harborPt.z, 0);
    }
    expect(wd.getSnapshot().fog01).toBeGreaterThan(0.98);
    expect(wd.getSnapshot().fogDensityScale).toBeGreaterThan(1.8);

    // Non-instant override updates zone/label immediately while blending smoothly
    const softOverride = wd.setOverride('coastal_storm', false);
    expect(softOverride.zone).toBe('coastal_storm');
    expect(softOverride.label).toBe('COASTAL STORM');
    expect(softOverride.overrideActive).toBe(true);
    expect(softOverride.rain01).toBeLessThan(1);

    // Invalid override clears override safely
    expect(wd.setOverride('blizzard' as never, false).overrideActive).toBe(false);

    // Override with instant snap
    const forced = wd.setOverride('neon_nightfall', true);
    expect(forced.zone).toBe('neon_nightfall');
    expect(forced.overrideActive).toBe(true);
    expect(forced.night01).toBe(1);

    // Override persists over location resolution until cleared
    const spawnPt = surfacePoint(0, 0, 0);
    const held = wd.update(0.1, spawnPt.x, spawnPt.y, spawnPt.z, 0);
    expect(held.zone).toBe('neon_nightfall');

    // Reset returns immediately to clean dusk baseline
    wd.reset();
    expect(wd.getSnapshot()).toMatchObject({
      zone: 'dusk',
      label: '',
      rain01: 0,
      fog01: 0,
      night01: 0,
      fogDensityScale: 1,
      sunIntensityScale: 1,
      overrideActive: false,
    });

    // Zero-alloc peekState reflects active state directly
    expect(wd.peekState().zone).toBe('dusk');
    expect(wd.peekState()).toBe(wd.peekState());
  });

  it('validates zones, wraps longitudes past +/-PI, and clamps ColorGradePass weather uniforms', () => {
    expect(isValidWeatherZone('dusk')).toBe(true);
    expect(isValidWeatherZone('harbor_fog')).toBe(true);
    expect(isValidWeatherZone('coastal_storm')).toBe(true);
    expect(isValidWeatherZone('neon_nightfall')).toBe(true);
    expect(isValidWeatherZone('blizzard')).toBe(false);
    expect(isValidWeatherZone(null)).toBe(false);

    // lon = Math.PI * 3 wraps to Math.PI (outside Downtown [1.3, 2.72]), lon = 2.1 + 2*PI wraps inside Downtown
    expect(resolveWeatherZone(0, Math.PI * 3, 3)).toBe('dusk');
    expect(resolveWeatherZone(0, 2.1 + Math.PI * 2, 3)).toBe('neon_nightfall');
    // Extreme longitude finishes in O(1) without hanging
    expect(typeof resolveWeatherZone(0, 1e18, 0)).toBe('string');
    // Harbor takes precedence over coastal_storm even though HARBOR_LAT < -0.28
    expect(resolveWeatherZone(HARBOR_LAT, HARBOR_LON, 5)).toBe('harbor_fog');

    const pass = new ColorGradePass();
    pass.setWeather(Number.NaN, -1, 5);
    expect(pass.uniforms.uRain.value).toBe(0);
    expect(pass.uniforms.uFog.value).toBe(0);
    expect(pass.uniforms.uNight.value).toBe(1);
  });
});
