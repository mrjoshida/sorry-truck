import { describe, expect, it } from 'vitest';
import {
  ROAD_EQUATORIAL_HALF_WIDTH,
  ROAD_ID_COASTAL,
  ROAD_ID_EQUATORIAL,
  ROAD_ID_NONE,
  ROAD_ID_RIDGEWAY,
  ROAD_ID_ROUNDABOUT,
  ROAD_SCENIC_HALF_WIDTH,
  ROUNDABOUT_INNER_RADIUS,
  ROUNDABOUT_OUTER_RADIUS,
  getRoundaboutCenters,
  getScenicBeltwayNormals,
  getScenicBeltwayPoint,
  isInsideRoundaboutIsland,
  isNearRoad,
  sampleRoadAtUnit,
} from '../src/world/RoadNetwork';
import { PLANET_RADIUS, surfacePoint } from '../src/world/PlanetMath';
import { generatePlanetTexturePixels } from '../src/world/PlanetBuilder';

function toUnitLatLon(lat: number, lon: number): [number, number, number] {
  const c = Math.cos(lat);
  return [c * Math.cos(lon), Math.sin(lat), c * Math.sin(lon)];
}

describe('RoadNetwork true 3D spherical geometry', () => {
  it('exposes 4 unique unit-sphere roundabouts and 2 tilted scenic beltway normals', () => {
    const centers = getRoundaboutCenters();
    const normals = getScenicBeltwayNormals();

    expect(centers.length).toBe(4);
    expect(normals.length).toBe(2);

    for (const c of centers) {
      expect(c.length()).toBeCloseTo(1, 5);
      // Every roundabout sits on the equator at a great-circle intersection
      expect(Math.abs(c.y)).toBeLessThan(1e-5);
      const sCenter = sampleRoadAtUnit(c.x, c.y, c.z);
      expect(sCenter.isRoundabout).toBe(true);
      expect(sCenter.onRoad).toBe(false);
      expect(sCenter.roadId).toBe(ROAD_ID_ROUNDABOUT);
      expect(isInsideRoundaboutIsland(c.x, c.y, c.z)).toBe(true);
    }

    // Mutating returned vectors must not corrupt internal definitions
    centers[0].set(0, 1, 0);
    expect(Math.abs(getRoundaboutCenters()[0].y)).toBeLessThan(1e-5);

    // Confirm distinct roundabouts separated by substantial arc length
    for (let i = 0; i < centers.length; i++) {
      for (let j = i + 1; j < centers.length; j++) {
        expect(centers[i].distanceTo(centers[j])).toBeGreaterThan(0.5);
      }
    }

    for (const n of normals) {
      expect(n.length()).toBeCloseTo(1, 5);
    }
  });

  it('keeps both scenic meandering beltways well away from the UV poles (zero pole pinching)', () => {
    const maxLatDegByRoad = [62, 60];
    for (let b = 0; b < 2; b++) {
      let maxAbsLatDeg = 0;
      for (let i = 0; i < 360; i++) {
        const angle = (i / 360) * Math.PI * 2;
        const p = getScenicBeltwayPoint(b, angle);
        expect(p.length()).toBeCloseTo(1, 5);
        const latDeg = Math.abs((Math.asin(p.y) * 180) / Math.PI);
        if (latDeg > maxAbsLatDeg) maxAbsLatDeg = latDeg;
      }
      expect(maxAbsLatDeg).toBeLessThanOrEqual(maxLatDegByRoad[b]);
    }

    // Verify polar caps remain completely road-free (zero bowtie pinch at north/south poles!)
    for (const py of [1, -1]) {
      for (const delta of [0, 0.04, 0.08, 0.14]) {
        const x = Math.sin(delta);
        const y = py * Math.cos(delta);
        const s = sampleRoadAtUnit(x, y, 0);
        expect(s.onRoad).toBe(false);
        expect(s.isShoulder).toBe(false);
        expect(s.roadId).toBe(ROAD_ID_NONE);
      }
    }
  });

  it('maintains uniform road width around the Equatorial Highway and both meandering beltways', () => {
    // Equatorial highway width away from roundabouts
    const eqWidths: number[] = [];
    for (let i = 0; i < 72; i++) {
      const lon = (i / 72) * Math.PI * 2 - Math.PI;
      const p0 = surfacePoint(0, lon, 0).normalize();
      if (sampleRoadAtUnit(p0.x, p0.y, p0.z).isRoundabout) continue;
      // Binary-step outward in latitude until onRoad flips false
      let lat = 0;
      while (lat < 0.15) {
        const u = toUnitLatLon(lat, lon);
        if (!sampleRoadAtUnit(u[0], u[1], u[2]).onRoad) break;
        lat += 0.0005;
      }
      eqWidths.push(lat * PLANET_RADIUS);
    }
    expect(eqWidths.length).toBeGreaterThan(30);
    for (const hw of eqWidths) {
      expect(hw).toBeGreaterThan(ROAD_EQUATORIAL_HALF_WIDTH - 0.15);
      expect(hw).toBeLessThan(ROAD_EQUATORIAL_HALF_WIDTH + 0.15);
    }

    // Scenic meandering loops maintain uniform perpendicular half-width (~5.8m)
    for (let b = 0; b < 2; b++) {
      const expectedId = b === 0 ? ROAD_ID_RIDGEWAY : ROAD_ID_COASTAL;
      const halfWidths: number[] = [];
      for (let i = 0; i < 90; i++) {
        const angle = (i / 90) * Math.PI * 2;
        const p = getScenicBeltwayPoint(b, angle);
        const s0 = sampleRoadAtUnit(p.x, p.y, p.z);
        if (s0.isRoundabout) continue;
        // Skip near the opposing beltway crossing where two roads overlap
        const pNext = getScenicBeltwayPoint(b, angle + 0.01);
        const tangent = pNext.clone().sub(p).normalize();
        const perp = p.clone().cross(tangent).normalize();

        let dMeters = 0;
        let clean = true;
        while (dMeters < 10) {
          const t = dMeters / PLANET_RADIUS;
          const q = p.clone().multiplyScalar(Math.cos(t)).addScaledVector(perp, Math.sin(t)).normalize();
          const s = sampleRoadAtUnit(q.x, q.y, q.z);
          if (s.isRoundabout || (s.onRoad && s.roadId !== expectedId)) {
            clean = false;
            break;
          }
          if (!s.onRoad) break;
          dMeters += 0.08;
        }
        if (clean) halfWidths.push(dMeters);
      }

      expect(halfWidths.length).toBeGreaterThan(45);
      for (const hw of halfWidths) {
        expect(hw).toBeGreaterThan(ROAD_SCENIC_HALF_WIDTH - 0.25);
        expect(hw).toBeLessThan(ROAD_SCENIC_HALF_WIDTH + 0.25);
      }
    }
  });

  it('draws smooth paved roundabout rings from 4.2m island curb to 13.5m outer apron', () => {
    const centers = getRoundaboutCenters();
    for (const c of centers) {
      // Sample around 8 radial bearings away from the road entry axes
      for (let k = 0; k < 8; k++) {
        const az = (k / 8) * Math.PI * 2 + 0.31;
        const t1 = { x: -c.z, y: 0, z: c.x };
        const dir = {
          x: t1.x * Math.cos(az),
          y: Math.sin(az),
          z: t1.z * Math.cos(az),
        };
        const sampleAtDist = (distM: number) => {
          const a = distM / PLANET_RADIUS;
          const x = c.x * Math.cos(a) + dir.x * Math.sin(a);
          const y = c.y * Math.cos(a) + dir.y * Math.sin(a);
          const z = c.z * Math.cos(a) + dir.z * Math.sin(a);
          return sampleRoadAtUnit(x, y, z);
        };

        expect(sampleAtDist(2.0).onRoad).toBe(false);
        expect(sampleAtDist(ROUNDABOUT_INNER_RADIUS - 0.2).isShoulder).toBe(true);
        expect(sampleAtDist(ROUNDABOUT_INNER_RADIUS + 0.8).onRoad).toBe(true);
        expect(sampleAtDist(8.85).isRoundabout).toBe(true);
        expect(sampleAtDist(ROUNDABOUT_OUTER_RADIUS - 0.5).onRoad).toBe(true);
      }
    }
  });

  it('handles double-yellow median on Equatorial Highway and dashed centerline on scenic loops', () => {
    // Equatorial midpoint far from roundabouts (lon = 1.0 rad)
    const eqPos = toUnitLatLon(0, 1.0);
    expect(sampleRoadAtUnit(eqPos[0], eqPos[1], eqPos[2]).roadId).toBe(ROAD_ID_EQUATORIAL);
    const eqCenterGap = toUnitLatLon(0, 1.0);
    expect(sampleRoadAtUnit(eqCenterGap[0], eqCenterGap[1], eqCenterGap[2]).isCenterline).toBe(false);
    const eqMedian = toUnitLatLon(0.55 / PLANET_RADIUS, 1.0);
    expect(sampleRoadAtUnit(eqMedian[0], eqMedian[1], eqMedian[2]).isCenterline).toBe(true);

    // Scenic Ridgeway centerline produces both dash-on and dash-off samples
    let dashOn = 0;
    let dashOff = 0;
    for (let i = 0; i < 60; i++) {
      const p = getScenicBeltwayPoint(0, 0.4 + i * 0.015);
      const s = sampleRoadAtUnit(p.x, p.y, p.z);
      if (s.isRoundabout) continue;
      if (s.isCenterline && s.isDash) dashOn++;
      else if (s.onRoad && !s.isCenterline) dashOff++;
    }
    expect(dashOn).toBeGreaterThan(5);
    expect(dashOff).toBeGreaterThan(5);
  });

  it('agrees between isNearRoad and sampleRoadAtUnit and handles optional zero-alloc output', () => {
    expect(isNearRoad(0, 1.0, 0)).toBe(true);
    expect(isNearRoad(0.08, 1.0, 0)).toBe(false);
    expect(isNearRoad(0.08, 1.0, 2.0)).toBe(true);

    // Both scenic beltways report nearRoad = true at every sample point
    for (let b = 0; b < 2; b++) {
      const p = getScenicBeltwayPoint(b, 1.15);
      const lat = Math.asin(p.y);
      const lon = Math.atan2(p.z, p.x);
      expect(isNearRoad(lat, lon, 0)).toBe(true);
    }

    // Reused out object avoids allocation while separate calls without out do not alias
    const a = sampleRoadAtUnit(1, 0, 0);
    const b = sampleRoadAtUnit(0, 1, 0);
    expect(a.onRoad).toBe(true);
    expect(b.onRoad).toBe(false);

    const buf = { ...b };
    const ret = sampleRoadAtUnit(1, 0, 0, buf);
    expect(ret).toBe(buf);
    expect(buf.onRoad).toBe(true);
  });

  it('generates clean equirectangular pixels matching Three.js SphereGeometry UV mapping', () => {
    const px = generatePlanetTexturePixels(512, 256);
    expect(px.color.length).toBe(512 * 256 * 4);
    expect(px.rough.length).toBe(512 * 256 * 4);
    expect(px.bump.length).toBe(512 * 256 * 4);

    // Poles (y = 0, y = 255) must not contain dark asphalt road pixels (no polar road pinch!)
    let poleRoadPixels = 0;
    for (const py of [0, 1, 254, 255]) {
      for (let x = 0; x < 512; x++) {
        const idx = (py * 512 + x) * 4;
        if (px.color[idx] < 45 && px.color[idx + 1] < 50 && px.color[idx + 2] < 55) {
          poleRoadPixels++;
        }
      }
    }
    expect(poleRoadPixels).toBe(0);

    // Equator center (x = 256, y = 128) must be asphalt or yellow median (not meadow green)
    const eqIdx = (128 * 512 + 256) * 4;
    expect(px.rough[eqIdx]).toBeLessThan(160);
  });
});
