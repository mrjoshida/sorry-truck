import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  PLANET_RADIUS,
  greatCircleDistance,
  localRadarCoords,
  parallelTransportForward,
  parallelTransportForwardInto,
  surfaceBasis,
  surfacePoint,
  surfaceTransformMatrix,
  tangentSteer,
  writeSurfacePoint,
  writeSurfaceQuaternion,
  writeSurfaceTransform,
} from '../src/world/PlanetMath';

describe('PlanetMath (Small Earth R=110m)', () => {
  it('places lat/lon points accurately on the 110m sphere surface', () => {
    const eq = surfacePoint(0, 0);
    expect(eq.length()).toBeCloseTo(PLANET_RADIUS, 4);
    expect(eq.y).toBeCloseTo(0, 4);

    const northPole = surfacePoint(Math.PI / 2, 0, 2.5);
    expect(northPole.length()).toBeCloseTo(PLANET_RADIUS + 2.5, 4);
    expect(northPole.y).toBeCloseTo(PLANET_RADIUS + 2.5, 4);
  });

  it('produces an orthonormal surface basis even at exact north and south poles (zero NaN)', () => {
    for (const pole of [
      new THREE.Vector3(0, PLANET_RADIUS, 0),
      new THREE.Vector3(0, -PLANET_RADIUS, 0),
    ]) {
      const basis = surfaceBasis(pole, new THREE.Vector3(0, 1, 0));
      expect(Number.isFinite(basis.forward.x)).toBe(true);
      expect(Number.isFinite(basis.right.x)).toBe(true);
      expect(basis.up.length()).toBeCloseTo(1, 5);
      expect(basis.forward.length()).toBeCloseTo(1, 5);
      expect(basis.right.length()).toBeCloseTo(1, 5);
      expect(Math.abs(basis.up.dot(basis.forward))).toBeLessThan(1e-5);
      expect(Math.abs(basis.right.dot(basis.forward))).toBeLessThan(1e-5);
    }
  });

  it('parallel-transports forward vector smoothly over the north pole without flipping or NaN', () => {
    let pos = surfacePoint(Math.PI / 2 - 0.15, 0);
    let fwd = new THREE.Vector3(0, 1, 0);
    fwd = parallelTransportForward(fwd, pos.clone().normalize());

    // Step straight across the north pole in 20 increments
    for (let i = 0; i < 20; i++) {
      pos.addScaledVector(fwd, 2.5).normalize().multiplyScalar(PLANET_RADIUS);
      const up = pos.clone().normalize();
      const nextFwd = parallelTransportForward(fwd, up);
      expect(nextFwd.length()).toBeCloseTo(1, 5);
      expect(Math.abs(nextFwd.dot(up))).toBeLessThan(1e-5);
      // Forward must never suddenly reverse direction across a pole
      expect(nextFwd.dot(fwd)).toBeGreaterThan(0.95);
      fwd = nextFwd;
    }
  });

  it('computes accurate great-circle distance and signed tangent steering', () => {
    const a = surfacePoint(0, 0);
    const b = surfacePoint(0, Math.PI / 2);
    expect(greatCircleDistance(a, b)).toBeCloseTo((Math.PI / 2) * PLANET_RADIUS, 2);

    const basis = surfaceBasis(a, new THREE.Vector3(0, 0, -1));
    const targetRight = a.clone().addScaledVector(basis.right, 20).normalize().multiplyScalar(PLANET_RADIUS);
    const targetLeft = a.clone().addScaledVector(basis.right, -20).normalize().multiplyScalar(PLANET_RADIUS);

    expect(tangentSteer(a, basis.forward, targetRight)).toBeGreaterThan(0.2);
    expect(tangentSteer(a, basis.forward, targetLeft)).toBeLessThan(-0.2);
  });

  it('projects nearby targets cleanly onto normalized circular radar coordinates', () => {
    const player = surfacePoint(0, 0);
    const basis = surfaceBasis(player, new THREE.Vector3(0, 1, 0));
    const ahead = player.clone().addScaledVector(basis.forward, 30).normalize().multiplyScalar(PLANET_RADIUS);
    const pt = localRadarCoords(player, basis.forward, ahead, 60);
    expect(pt).not.toBeNull();
    expect(pt!.x).toBeCloseTo(0, 1);
    expect(pt!.y).toBeGreaterThan(0.4);
  });

  it('zero-allocation helpers match allocating PlanetMath helpers including in-place transport', () => {
    const outPos = new THREE.Vector3();
    const outQuat = new THREE.Quaternion();
    const expectedPos = surfacePoint(0.28, -1.14, 1.5);
    writeSurfacePoint(0.28, -1.14, 1.5, outPos);
    expect(outPos.distanceTo(expectedPos)).toBeLessThan(1e-6);

    const up = outPos.clone().normalize();
    const fwdInPlace = new THREE.Vector3(0.4, 0.9, -0.2);
    const expectedFwd = parallelTransportForward(fwdInPlace, up);
    parallelTransportForwardInto(fwdInPlace, up, fwdInPlace);
    expect(fwdInPlace.distanceTo(expectedFwd)).toBeLessThan(1e-6);

    const basis = surfaceBasis(outPos, fwdInPlace);
    writeSurfaceQuaternion(outPos, fwdInPlace, outQuat);
    expect(Math.abs(outQuat.dot(basis.quaternion))).toBeCloseTo(1, 5);

    const m = surfaceTransformMatrix(0.18, 0.72, 0.65, 0.4);
    const mPos = new THREE.Vector3().setFromMatrixPosition(m);
    const mQuat = new THREE.Quaternion().setFromRotationMatrix(m);
    writeSurfaceTransform(0.18, 0.72, 0.65, 0.4, outPos, outQuat);
    expect(outPos.distanceTo(mPos)).toBeLessThan(1e-5);
    expect(Math.abs(outQuat.dot(mQuat))).toBeCloseTo(1, 5);
  });
});
