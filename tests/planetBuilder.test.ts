import { describe, expect, it } from 'vitest';
import { generatePlanetTexturePixels } from '../src/world/PlanetBuilder';
import { PLANET_RADIUS } from '../src/world/PlanetMath';
import { getScenicBeltwayNormals, getScenicBeltwayPoint } from '../src/world/RoadNetwork';

function sampleUnitPixel(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  ux: number,
  uy: number,
  uz: number,
): [number, number, number] {
  // Inverse of Three.js SphereGeometry: x = -cos(phi)*sin(theta), y = cos(theta), z = sin(phi)*sin(theta)
  const theta = Math.acos(Math.max(-1, Math.min(1, uy)));
  let phi = Math.atan2(uz, -ux);
  if (phi < 0) phi += Math.PI * 2;
  const x = Math.min(width - 1, Math.max(0, Math.floor((phi / (Math.PI * 2)) * width)));
  const y = Math.min(height - 1, Math.max(0, Math.floor((theta / Math.PI) * height)));
  const idx = (y * width + x) * 4;
  return [data[idx], data[idx + 1], data[idx + 2]];
}

describe('PlanetBuilder PNW golden-dusk biomes', () => {
  it('paints deep emerald forest, mist-teal harbor water with foam/sand, farmland, charcoal road, and alpine ridgeway', () => {
    const px = generatePlanetTexturePixels(512, 256);

    // Open PNW forest floor (northern mid-latitude away from roads and urban aprons)
    const fLat = 0.55;
    const fLon = -2.1;
    const fRgb = sampleUnitPixel(
      px.color,
      512,
      256,
      Math.cos(fLat) * Math.cos(fLon),
      Math.sin(fLat),
      Math.cos(fLat) * Math.sin(fLon),
    );
    expect(fRgb[1]).toBeGreaterThan(fRgb[0]); // greener than red (not muddy beige!)
    expect(fRgb[1]).toBeGreaterThan(fRgb[2]); // greener than blue

    // Harbor Bay deep mist-teal water (#123147) and glossy roughness
    const hLat = -0.62;
    const hLon = -1.04;
    const hx = Math.cos(hLat) * Math.cos(hLon);
    const hy = Math.sin(hLat);
    const hz = Math.cos(hLat) * Math.sin(hLon);
    const wRgb = sampleUnitPixel(px.color, 512, 256, hx, hy, hz);
    const wRough = sampleUnitPixel(px.rough, 512, 256, hx, hy, hz)[0];
    expect(wRgb[2]).toBeGreaterThan(wRgb[1]); // blue > green
    expect(wRgb[1]).toBeGreaterThan(wRgb[0]); // green > red
    expect(wRough).toBeLessThan(60);

    // Scan Harbor Bay rim along latitude for shoreline foam and warm-sand cove beach
    let foundFoam = false;
    let foundSand = false;
    for (let step = 0; step < 30; step++) {
      const lat = -0.62 + step * 0.0085;
      const rgb = sampleUnitPixel(
        px.color,
        512,
        256,
        Math.cos(lat) * Math.cos(hLon),
        Math.sin(lat),
        Math.cos(lat) * Math.sin(hLon),
      );
      if (rgb[1] > 100 && rgb[2] > 120 && rgb[2] >= rgb[1]) foundFoam = true;
      if (rgb[0] > rgb[1] && rgb[1] > rgb[2] && rgb[0] > 90) foundSand = true;
    }
    expect(foundFoam).toBe(true);
    expect(foundSand).toBe(true);

    // Rural barn cluster farmland (Beltway 0, angle 1.18, +19.5m) shows warm golden-ochre tilled earth
    const p = getScenicBeltwayPoint(0, 1.18);
    const pNext = getScenicBeltwayPoint(0, 1.205);
    const fwd = pNext.clone().sub(p);
    fwd.addScaledVector(p, -fwd.dot(p)).normalize();
    const right = fwd.clone().cross(p).normalize();
    const farmPt = p.clone().multiplyScalar(PLANET_RADIUS).addScaledVector(right, 19.5).normalize();
    const farmRgb = sampleUnitPixel(px.color, 512, 256, farmPt.x, farmPt.y, farmPt.z);
    expect(farmRgb[0]).toBeGreaterThan(farmRgb[1]);
    expect(farmRgb[1]).toBeGreaterThan(farmRgb[2]);

    // Equatorial charcoal-basalt highway + warm ochre centerline stripe
    const eqLat = 0.55 / PLANET_RADIUS;
    const eqLineRgb = sampleUnitPixel(
      px.color,
      512,
      256,
      Math.cos(eqLat) * Math.cos(1.0),
      Math.sin(eqLat),
      Math.cos(eqLat) * Math.sin(1.0),
    );
    expect(eqLineRgb[0]).toBeGreaterThan(180);
    expect(eqLineRgb[1]).toBeGreaterThan(120);
    expect(eqLineRgb[2]).toBeLessThan(90);

    // Frosted alpine granite verge beside Scenic Ridgeway (Beltway 0, angle 2.9, +9.5m off centerline)
    const rp = getScenicBeltwayPoint(0, 2.9);
    const rpNext = getScenicBeltwayPoint(0, 2.925);
    const rn = getScenicBeltwayNormals()[0];
    const rFwd = rpNext.clone().sub(rp);
    rFwd.addScaledVector(rp, -rFwd.dot(rp));
    if (rFwd.lengthSq() < 1e-8) rFwd.crossVectors(rn, rp);
    rFwd.normalize();
    const rRight = rFwd.clone().cross(rp).normalize();
    const granitePt = rp.clone().multiplyScalar(PLANET_RADIUS).addScaledVector(rRight, 9.5).normalize();
    const gRgb = sampleUnitPixel(px.color, 512, 256, granitePt.x, granitePt.y, granitePt.z);
    expect(gRgb[2]).toBeGreaterThanOrEqual(gRgb[1]);
    expect(gRgb[1]).toBeGreaterThanOrEqual(gRgb[0]);
    expect(gRgb[2]).toBeGreaterThan(85);
  });

  it('builds a full 2048x1024 surface texture map quickly (parallel-safe) with zero polar road pinch', () => {
    const px = generatePlanetTexturePixels(2048, 1024);
    expect(px.width).toBe(2048);
    expect(px.height).toBe(1024);
    expect(px.color.length).toBe(2048 * 1024 * 4);
    expect(px.rough.length).toBe(2048 * 1024 * 4);
    expect(px.bump.length).toBe(2048 * 1024 * 4);
    const maxMs = process.env.CI ? 1500 : 600;
    expect(px.elapsedMs).toBeLessThan(maxMs);

    // No dark road asphalt pixels at polar rows (matching roadNetwork.test.ts polar guard)
    let poleRoadPixels = 0;
    for (const py of [0, 1, 1022, 1023]) {
      for (let x = 0; x < 2048; x++) {
        const idx = (py * 2048 + x) * 4;
        if (px.color[idx] < 45 && px.color[idx + 1] < 50 && px.color[idx + 2] < 55) {
          poleRoadPixels++;
        }
      }
    }
    expect(poleRoadPixels).toBe(0);
  });
});
