import * as THREE from 'three';
import { parallelTransportForward } from '../world/PlanetMath';

export type CameraMode = 'chase' | 'bumper' | 'chopper';

export class ChaseCamera {
  mode: CameraMode = 'chase';
  private currentPos = new THREE.Vector3();
  private currentLook = new THREE.Vector3();
  private currentUp = new THREE.Vector3(0, 1, 0);
  private initialized = false;
  private shakeIntensity = 0;
  private bustedElapsed = 0;
  private currentRollRad = 0;

  cycleMode(): CameraMode {
    this.mode = this.mode === 'chase' ? 'bumper' : this.mode === 'bumper' ? 'chopper' : 'chase';
    return this.mode;
  }

  addShake(amount: number): void {
    this.shakeIntensity = Math.min(1.5, Math.max(this.shakeIntensity, amount));
  }

  snapNextFrame(): void {
    this.initialized = false;
  }

  resetBusted(): void {
    this.bustedElapsed = 0;
  }

  update(
    camera: THREE.PerspectiveCamera,
    dt: number,
    truckPos: THREE.Vector3,
    truckForward: THREE.Vector3,
    speed: number,
    phase: 'title' | 'playing' | 'busted',
    truckAlt = 0,
    driftRollInput = 0,
    turboBoost = false,
  ): void {
    const up = truckPos.clone().normalize();
    const fwd = parallelTransportForward(truckForward, up);
    const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
    const isBusted = phase === 'busted';
    const air01 =
      phase === 'playing' && truckAlt > 0.5
        ? THREE.MathUtils.clamp((truckAlt - 0.5) / 6.0, 0, 1)
        : 0;

    let desiredPos: THREE.Vector3;
    let desiredLook: THREE.Vector3;
    let desiredFov = 62;

    if (phase === 'title') {
      if (camera.aspect >= 1.0) {
        // Asymmetric desktop cinema frame: blue skull truck & chasing sheriff SUVs sit right-center,
        // leaving open winter sky on the left for the floating I'm Sorrry! sticker.
        desiredPos = truckPos
          .clone()
          .addScaledVector(fwd, 10.2)
          .addScaledVector(right, 4.9)
          .addScaledVector(up, 3.15);
        desiredLook = truckPos
          .clone()
          .addScaledVector(fwd, 0.2)
          .addScaledVector(right, 2.3)
          .addScaledVector(up, 1.3);
        desiredFov = 50;
      } else {
        // Portrait mobile: pull back so the full truck, glasses, and flashing police sit comfortably inside 390px width.
        desiredPos = truckPos
          .clone()
          .addScaledVector(fwd, 14.2)
          .addScaledVector(right, 4.5)
          .addScaledVector(up, 3.4);
        desiredLook = truckPos
          .clone()
          .addScaledVector(fwd, 0.5)
          .addScaledVector(up, 1.3);
        desiredFov = 58;
      }
    } else if (isBusted) {
      // Iconic slow handheld zoom-in from across the median onto the crooked steaming skull cab!
      this.bustedElapsed += dt;
      const zoomT = THREE.MathUtils.clamp(this.bustedElapsed / 4.2, 0, 1);
      const dist = THREE.MathUtils.lerp(24.0, 9.5, zoomT);
      const side = THREE.MathUtils.lerp(13.0, 5.2, zoomT);
      const height = THREE.MathUtils.lerp(5.8, 3.0, zoomT);
      const leftBias = camera.aspect >= 1.0 ? -2.6 : 0;
      desiredPos = truckPos
        .clone()
        .addScaledVector(fwd, dist * 0.72)
        .addScaledVector(right, side)
        .addScaledVector(up, height);
      desiredLook = truckPos
        .clone()
        .addScaledVector(right, leftBias)
        .addScaledVector(up, 2.1);
      desiredFov = THREE.MathUtils.lerp(50, 38, zoomT);
    } else if (this.mode === 'bumper') {
      // Iconic Clip 5 "Pickup Rear-Window" front-3/4 angle looking straight at the screaming skull face & chasing cops!
      desiredPos = truckPos
        .clone()
        .addScaledVector(fwd, 11.2 + air01 * 1.1)
        .addScaledVector(up, 3.4 + air01 * 0.9)
        .addScaledVector(right, 4.4);
      desiredLook = truckPos.clone().addScaledVector(fwd, -2.5).addScaledVector(up, 2.0 + air01 * 0.5);
      desiredFov = 54 + Math.min(10, speed * 0.25) + air01 * 5.0;
    } else if (this.mode === 'chopper') {
      // High orbital News Chopper view showing the curved Small Earth horizon + 20-cop convoy!
      desiredPos = truckPos
        .clone()
        .addScaledVector(fwd, -26.0)
        .addScaledVector(up, 26.0 + air01 * 2.5)
        .addScaledVector(right, 9.0);
      desiredLook = truckPos.clone().addScaledVector(fwd, 5.0).addScaledVector(up, 1.0 + air01 * 0.8);
      desiredFov = 58 + air01 * 4.5;
    } else {
      // Hero GTA / Burnout third-person chase cam (pulls back cleanly on portrait mobile screens!)
      const portraitScale = camera.aspect < 1.0 ? 1.48 : 1.0;
      const swoopArc = Math.sin(air01 * Math.PI * 0.5);
      desiredPos = truckPos
        .clone()
        .addScaledVector(fwd, (-15.5 - swoopArc * 2.4) * portraitScale)
        .addScaledVector(up, (7.6 + swoopArc * 2.6) * (camera.aspect < 1.0 ? 1.25 : 1.0));
      desiredLook = truckPos.clone().addScaledVector(fwd, 8.5).addScaledVector(up, 2.3 + swoopArc * 1.3);
      desiredFov = Math.min(
        camera.aspect < 1.0 ? 84 : 80,
        (camera.aspect < 1.0 ? 68 : 62) +
          Math.min(12, speed * 0.36) +
          swoopArc * 7.5 +
          (turboBoost ? 6.5 : 0) +
          Math.max(0, (speed - 24) * 0.2),
      );
    }

    if (!this.initialized) {
      this.currentPos.copy(desiredPos);
      this.currentLook.copy(desiredLook);
      this.currentUp.copy(up);
      this.initialized = true;
    } else {
      const followRate = isBusted ? 2.6 : 7.5;
      const alpha = 1 - Math.exp(-followRate * dt);
      this.currentPos.lerp(desiredPos, alpha);
      this.currentLook.lerp(desiredLook, alpha);
      this.currentUp.lerp(up, 1 - Math.exp(-9.0 * dt)).normalize();
    }

    // Impact camera shake
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.8);
    const finalPos = this.currentPos.clone();
    if (this.shakeIntensity > 0.01 && !isBusted) {
      const s = this.shakeIntensity * 0.55;
      finalPos
        .addScaledVector(right, (Math.random() - 0.5) * s)
        .addScaledVector(this.currentUp, (Math.random() - 0.5) * s);
    }

    const targetRollRad =
      phase === 'playing' && this.mode === 'chase'
        ? THREE.MathUtils.clamp(driftRollInput, -1, 1) * 0.085
        : 0;
    this.currentRollRad = THREE.MathUtils.lerp(
      this.currentRollRad,
      targetRollRad,
      1 - Math.exp(-8.0 * dt),
    );
    const rolledUp =
      Math.abs(this.currentRollRad) > 0.0005
        ? this.currentUp.clone().addScaledVector(right, Math.sin(this.currentRollRad)).normalize()
        : this.currentUp;

    camera.position.copy(finalPos);
    camera.up.copy(rolledUp);
    camera.lookAt(this.currentLook);

    if (Math.abs(camera.fov - desiredFov) > 0.05) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, desiredFov, 1 - Math.exp(-6 * dt));
      camera.updateProjectionMatrix();
    }
  }
}
