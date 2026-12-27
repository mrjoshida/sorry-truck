import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ChaseCamera } from '../src/render/ChaseCamera';

function makeCamera(aspect = 16 / 9): THREE.PerspectiveCamera {
  return new THREE.PerspectiveCamera(62, aspect, 0.1, 1000);
}

describe('ChaseCamera speed FOV kick and drift roll', () => {
  const truckPos = new THREE.Vector3(0, 110, 0);
  const truckFwd = new THREE.Vector3(0, 0, -1);

  it('widens chase FOV during turbo boost and clamps total FOV at <= 90', () => {
    const cruiseCam = makeCamera();
    const cruiseRig = new ChaseCamera();
    for (let i = 0; i < 60; i++) {
      cruiseRig.update(cruiseCam, 1 / 60, truckPos, truckFwd, 26, 'playing', 0, 0, false);
    }

    const turboCam = makeCamera();
    const turboRig = new ChaseCamera();
    for (let i = 0; i < 60; i++) {
      turboRig.update(turboCam, 1 / 60, truckPos, truckFwd, 26, 'playing', 0, 0, true);
    }

    expect(turboCam.fov).toBeGreaterThan(cruiseCam.fov + 5);
    expect(turboCam.fov).toBeLessThanOrEqual(90);

    // Extreme speed + portrait aspect + turbo still clamps cleanly at 90
    const extremeCam = makeCamera(0.45);
    const extremeRig = new ChaseCamera();
    for (let i = 0; i < 90; i++) {
      extremeRig.update(extremeCam, 1 / 60, truckPos, truckFwd, 65, 'playing', 8, 0, true);
    }
    expect(extremeCam.fov).toBeLessThanOrEqual(90);
  });

  it('banks camera.up laterally while drifting in chase mode and decays back when released or non-playing', () => {
    const cam = makeCamera();
    const rig = new ChaseCamera();
    const right = new THREE.Vector3().crossVectors(truckFwd, truckPos.clone().normalize()).normalize();

    for (let i = 0; i < 30; i++) {
      rig.update(cam, 1 / 60, truckPos, truckFwd, 28, 'playing', 0, 1, false);
    }
    const bankedDot = cam.up.dot(right);
    expect(bankedDot).toBeGreaterThan(0.05);

    // Releasing drift decays camera roll back toward zero
    for (let i = 0; i < 90; i++) {
      rig.update(cam, 1 / 60, truckPos, truckFwd, 28, 'playing', 0, 0, false);
    }
    expect(Math.abs(cam.up.dot(right))).toBeLessThan(0.005);

    // Title and busted phases flatten drift roll
    for (let i = 0; i < 30; i++) {
      rig.update(cam, 1 / 60, truckPos, truckFwd, 28, 'playing', 0, -1, false);
    }
    expect(cam.up.dot(right)).toBeLessThan(-0.05);

    for (let i = 0; i < 90; i++) {
      rig.update(cam, 1 / 60, truckPos, truckFwd, 28, 'busted', 0, -1, false);
    }
    expect(Math.abs(cam.up.dot(right))).toBeLessThan(0.005);

    for (let i = 0; i < 30; i++) {
      rig.update(cam, 1 / 60, truckPos, truckFwd, 28, 'playing', 0, 1, false);
    }
    for (let i = 0; i < 90; i++) {
      rig.update(cam, 1 / 60, truckPos, truckFwd, 28, 'title', 0, 1, false);
    }
    expect(Math.abs(cam.up.dot(right))).toBeLessThan(0.005);
  });
});
