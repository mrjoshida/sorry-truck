import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { PoliceDirector } from '../src/entities/PoliceDirector';
import {
  LoggingTrailer,
  TRAILER_DETACH_DURATION_SEC,
  TRAILER_HIT_IFRAME_SEC,
} from '../src/entities/LoggingTrailer';
import type { ParticleSystem } from '@sorry-truck/shared/render/ParticleSystem';
import type { BuildingCollider } from '../src/world/BuildingArchitect';
import { PLANET_RADIUS } from '../src/world/PlanetMath';

function makeParticles(): ParticleSystem {
  return {
    emitSparks: vi.fn(),
    emitFlame: vi.fn(),
    emitExhaustSmoke: vi.fn(),
    emitExplosion: vi.fn(),
    emitWaterGeyser: vi.fn(),
    emitRepairBurst: vi.fn(),
  } as unknown as ParticleSystem;
}

function makeDirectorWithUnit(pos: THREE.Vector3, vel: THREE.Vector3, hp = 100) {
  const scene = new THREE.Scene();
  const director = new PoliceDirector(scene);
  const mesh = new THREE.Group();
  scene.add(mesh);

  // Inject template + one controlled cruiser for deterministic unit testing
  const internal = director as unknown as {
    template: THREE.Group;
    units: Array<Record<string, unknown>>;
    spikeStrips: Array<{ mesh: THREE.Group; pos: THREE.Vector3; age: number }>;
  };
  internal.template = new THREE.Group();
  internal.units.push({
    mesh,
    pos: pos.clone(),
    forward: new THREE.Vector3(0, 0, -1),
    vel: vel.clone(),
    flankSide: 0,
    stunTimer: 0,
    rubbleSlowTimer: 0,
    ramCooldown: 0,
    trailerHitCooldown: 0,
    nearMissCooldown: 10,
    isSwat: false,
    hp,
    destroyed: false,
    wreckTimer: 0,
    wreckSpinVel: 0,
    wreckRoll: 0,
    wreckPitch: 0,
    wreckSmokeTimer: 0,
    lastAttackerTimer: 3.5,
    redMat: null,
    blueMat: null,
    clonedMats: [],
    strobePhase: 0,
  });

  return { director, scene, internal };
}

describe('PoliceDirector physical collisions & destruction', () => {
  it('pushes cruisers out of building OBBs and wrecks them on high-speed wall slams, then cleans up wrecks', () => {
    const unitPos = new THREE.Vector3(0, PLANET_RADIUS, 4.9).normalize().multiplyScalar(PLANET_RADIUS);
    const { director, internal } = makeDirectorWithUnit(unitPos, new THREE.Vector3(0, 0, -45), 100);
    // Keep unit stunned so AI steering doesn't override our test slam velocity
    internal.units[0].stunTimer = 5;

    const wall: BuildingCollider = {
      pos: new THREE.Vector3(0, PLANET_RADIUS, 0),
      right: new THREE.Vector3(1, 0, 0),
      forward: new THREE.Vector3(0, 0, -1),
      hx: 4,
      hz: 4,
      radius: Math.hypot(4, 4),
      height: 12,
    };

    const particles = makeParticles();
    const truckPos = new THREE.Vector3(0, PLANET_RADIUS, 40).normalize().multiplyScalar(PLANET_RADIUS);
    const truckFwd = new THREE.Vector3(0, 0, -1);

    const res = director.update(1 / 60, truckPos, truckFwd, new THREE.Vector3(), 0, false, particles, 0, false, [wall]);
    expect(res.cruisersDestroyed.length).toBe(1);
    expect(res.cruisersDestroyed[0].cause).toBe('building');
    expect(particles.emitExplosion).toHaveBeenCalledTimes(1);
    expect(director.getActiveCount()).toBe(0);
    // Unit pushed outside the wall front face (z >= 4 + 1.75)
    expect((internal.units[0].pos as THREE.Vector3).z).toBeGreaterThanOrEqual(5.6);

    // Advance past WRECK_LIFETIME_SEC (4.2s) to ensure wrecked mesh is cleaned up
    for (let i = 0; i < 60; i++) {
      director.update(0.1, truckPos, truckFwd, new THREE.Vector3(), 0, false, particles, 0, false, [wall]);
    }
    expect(internal.units.length).toBe(0);
  });

  it('destroys cruisers that run over an armed spike strip', () => {
    const unitPos = new THREE.Vector3(0, PLANET_RADIUS, 20).normalize().multiplyScalar(PLANET_RADIUS);
    const { director, scene, internal } = makeDirectorWithUnit(unitPos, new THREE.Vector3(0, 0, -10));
    const stripMesh = new THREE.Group();
    scene.add(stripMesh);
    internal.spikeStrips.push({
      mesh: stripMesh,
      pos: unitPos.clone(),
      age: 1.0, // armed (> 0.65s)
    });

    const particles = makeParticles();
    const truckPos = new THREE.Vector3(0, PLANET_RADIUS, 60).normalize().multiplyScalar(PLANET_RADIUS);
    const res = director.update(1 / 60, truckPos, new THREE.Vector3(0, 0, -1), new THREE.Vector3(), 0, false, particles);

    expect(res.cruisersDestroyed.length).toBe(1);
    expect(res.cruisersDestroyed[0].cause).toBe('spike');
    expect(internal.spikeStrips.length).toBe(0);
    expect(director.getActiveCount()).toBe(0);
  });

  it('continuously separates cruisers from the semi even while ramCooldown is active', () => {
    const truckPos = new THREE.Vector3(0, PLANET_RADIUS, 0);
    const unitPos = new THREE.Vector3(1.2, PLANET_RADIUS, 0).normalize().multiplyScalar(PLANET_RADIUS);
    const { director, internal } = makeDirectorWithUnit(unitPos, new THREE.Vector3(-10, 0, 0));
    internal.units[0].ramCooldown = 0.8;

    const particles = makeParticles();
    const res = director.update(1 / 60, truckPos, new THREE.Vector3(0, 0, -1), new THREE.Vector3(), 0, false, particles);

    // No damage during cooldown, yet positional separation still pushed cruiser out beyond hitRadius (3.85)
    expect(res.damageToPlayer).toBe(0);
    expect(res.cruisersSmashed.length).toBe(0);
    expect((internal.units[0].pos as THREE.Vector3).distanceTo(truckPos)).toBeGreaterThanOrEqual(3.85);
  });

  it('recycles wrecked cruisers in place when wantedStars keeps the pool active (never exceeds STAR_CAP)', () => {
    const truckPos = new THREE.Vector3(0, PLANET_RADIUS, 60).normalize().multiplyScalar(PLANET_RADIUS);
    const unitPos = new THREE.Vector3(0, PLANET_RADIUS, 20).normalize().multiplyScalar(PLANET_RADIUS);
    const { director, scene, internal } = makeDirectorWithUnit(unitPos, new THREE.Vector3(0, 0, -10));
    const originalMesh = internal.units[0].mesh;
    const stripMesh = new THREE.Group();
    scene.add(stripMesh);
    internal.spikeStrips.push({ mesh: stripMesh, pos: unitPos.clone(), age: 1.0 });

    const particles = makeParticles();
    const res = director.update(1 / 60, truckPos, new THREE.Vector3(0, 0, -1), new THREE.Vector3(), 1, false, particles);
    expect(res.cruisersDestroyed.length).toBe(1);
    // STAR_CAP[1] === 2, so pool never balloons past 2 total meshes
    expect(internal.units.length).toBeLessThanOrEqual(2);

    // Advance past WRECK_LIFETIME_SEC (3.4s) so the wreck recycles in place
    for (let i = 0; i < 40; i++) {
      director.update(0.1, truckPos, new THREE.Vector3(0, 0, -1), new THREE.Vector3(), 1, false, particles);
    }
    expect(internal.units.length).toBe(2);
    expect(director.getActiveCount()).toBe(2);
    expect(internal.units[0].mesh).toBe(originalMesh);
    expect(internal.units[0].destroyed).toBe(false);
    expect(internal.units[0].hp).toBe(100);
  });

  it('applyFloodWave wrecks close cruisers with cause=flood, pushes outer units, and disarms spikes', () => {
    const origin = new THREE.Vector3(0, PLANET_RADIUS, 0);
    const closePos = new THREE.Vector3(8, PLANET_RADIUS, 0).normalize().multiplyScalar(PLANET_RADIUS);
    const outerPos = new THREE.Vector3(26, PLANET_RADIUS, 0).normalize().multiplyScalar(PLANET_RADIUS);
    const { director, scene, internal } = makeDirectorWithUnit(closePos, new THREE.Vector3());

    const outerMesh = new THREE.Group();
    scene.add(outerMesh);
    internal.units.push({
      mesh: outerMesh,
      pos: outerPos.clone(),
      forward: new THREE.Vector3(0, 0, -1),
      vel: new THREE.Vector3(),
      flankSide: 1,
      stunTimer: 0,
      ramCooldown: 0,
      trailerHitCooldown: 0,
      nearMissCooldown: 10,
      isSwat: false,
      hp: 100,
      destroyed: false,
      wreckTimer: 0,
      wreckSpinVel: 0,
      wreckRoll: 0,
      wreckPitch: 0,
      wreckSmokeTimer: 0,
      lastAttackerTimer: 0,
      redMat: null,
      blueMat: null,
      clonedMats: [],
      strobePhase: 0,
    });

    const spikeMesh = new THREE.Group();
    scene.add(spikeMesh);
    internal.spikeStrips.push({ mesh: spikeMesh, pos: outerPos.clone(), age: 2 });

    const particles = makeParticles();
    const res = director.applyFloodWave(origin, 20, 34, particles);

    expect(res.wrecked.length).toBe(1);
    expect(res.wrecked[0].cause).toBe('flood');
    expect(res.pushed).toBe(2);
    expect(res.spikeDisarmed).toBe(1);
    expect(internal.spikeStrips.length).toBe(0);
    expect(internal.units[1].destroyed).toBe(false);
    expect((internal.units[1].vel as THREE.Vector3).length()).toBeGreaterThan(20);
  });

  it('supports setpiece reactions: applyDropCrush, applyBlindingFlash, applyDustCloud, checkGantryHazard', () => {
    const origin = new THREE.Vector3(0, PLANET_RADIUS, 0);
    const closePos = new THREE.Vector3(5, PLANET_RADIUS, 0).normalize().multiplyScalar(PLANET_RADIUS);
    const midPos = new THREE.Vector3(24, PLANET_RADIUS, 0).normalize().multiplyScalar(PLANET_RADIUS);
    const particles = makeParticles();

    // 1. applyDropCrush with gantry/billboard/container
    for (const cause of ['gantry', 'billboard', 'container'] as const) {
      const { director } = makeDirectorWithUnit(closePos, new THREE.Vector3());
      const wrecked = director.applyDropCrush(origin, 10, cause, particles);
      expect(wrecked.length).toBe(1);
      expect(wrecked[0].cause).toBe(cause);
    }

    // 2. applyBlindingFlash wrecks inner unit and stuns outer unit
    const { director: flashDir, scene: flashScene, internal: flashInt } = makeDirectorWithUnit(
      closePos,
      new THREE.Vector3(),
    );
    const midMesh = new THREE.Group();
    flashScene.add(midMesh);
    flashInt.units.push({
      mesh: midMesh,
      pos: midPos.clone(),
      forward: new THREE.Vector3(0, 0, -1),
      vel: new THREE.Vector3(0, 0, -10),
      flankSide: 1,
      stunTimer: 0,
      ramCooldown: 0,
      trailerHitCooldown: 0,
      nearMissCooldown: 10,
      isSwat: false,
      hp: 100,
      destroyed: false,
      wreckTimer: 0,
      wreckSpinVel: 0,
      wreckRoll: 0,
      wreckPitch: 0,
      wreckSmokeTimer: 0,
      lastAttackerTimer: 0,
      redMat: null,
      blueMat: null,
      clonedMats: [],
      strobePhase: 0,
    });
    const flashRes = flashDir.applyBlindingFlash(origin, 14, 38, 3.2, particles);
    expect(flashRes.blinded).toBe(2);
    expect(flashRes.wrecked.length).toBe(1);
    expect(flashRes.wrecked[0].cause).toBe('beacon');
    expect(flashInt.units[1].destroyed).toBe(false);
    expect(flashInt.units[1].stunTimer).toBeGreaterThanOrEqual(3.2);

    // 3. applyDustCloud stalls and stuns pursuing unit
    const { director: dustDir, internal: dustInt } = makeDirectorWithUnit(
      closePos,
      new THREE.Vector3(0, 0, -20),
    );
    const blinded = dustDir.applyDustCloud(origin, 28, 3.0);
    expect(blinded).toBe(1);
    expect(dustInt.units[0].stunTimer).toBeGreaterThanOrEqual(3.0);
    expect((dustInt.units[0].vel as THREE.Vector3).length()).toBeLessThan(10);

    // 4. checkGantryHazard wrecks fast-moving unit and spares slow unit
    const { director: slowDir } = makeDirectorWithUnit(closePos, new THREE.Vector3(0, 0, -5));
    expect(slowDir.checkGantryHazard(origin, 8, particles).length).toBe(0);
    const { director: fastDir } = makeDirectorWithUnit(closePos, new THREE.Vector3(0, 0, -18));
    const hazardWrecks = fastDir.checkGantryHazard(origin, 8, particles);
    expect(hazardWrecks.length).toBe(1);
    expect(hazardWrecks[0].cause).toBe('gantry');
  });

  it('resolves solid cop-vs-trailer contact: drift whip wrecks with zero damage, straight hits bounce & respect cooldown', () => {
    const centerPos = new THREE.Vector3(0, PLANET_RADIUS, 0);
    const tailPos = new THREE.Vector3(0, PLANET_RADIUS, 3.2).normalize().multiplyScalar(PLANET_RADIUS);
    const particles = makeParticles();

    // 1. Active drift whip (even at lower 0.18 threshold) wrecks cruiser with zero trailer damage
    const whipHitPos = new THREE.Vector3(0, PLANET_RADIUS, 5.5).normalize().multiplyScalar(PLANET_RADIUS);
    const { director: whipDir } = makeDirectorWithUnit(whipHitPos, new THREE.Vector3(0, 0, -25));
    const whipRes = whipDir.resolveTrailerContact(centerPos, tailPos, 0.18, false, particles);
    expect(whipRes.wrecked.length).toBe(1);
    expect(whipRes.wrecked[0].cause).toBe('trailer');
    expect(whipRes.trailerDamage).toBe(0);

    // 2. Straight driving bounces cruiser, deals 12 damage, separates position, and honors cooldown
    const bumpPos = new THREE.Vector3(0, PLANET_RADIUS, 5.2).normalize().multiplyScalar(PLANET_RADIUS);
    const { director: bumpDir, internal: bumpInt } = makeDirectorWithUnit(bumpPos, new THREE.Vector3(0, 0, -25));
    const first = bumpDir.resolveTrailerContact(centerPos, tailPos, 0.0, false, particles);
    expect(first.wrecked.length).toBe(0);
    expect(first.trailerDamage).toBe(12);
    expect(first.copsBounced).toBe(1);
    expect((bumpInt.units[0].vel as THREE.Vector3).z).toBeGreaterThan(10);
    expect((bumpInt.units[0].pos as THREE.Vector3).distanceTo(tailPos)).toBeGreaterThan(4.2);

    // Move cruiser back into contact immediately: cooldown prevents double-damage spam
    (bumpInt.units[0].pos as THREE.Vector3).copy(bumpPos);
    const second = bumpDir.resolveTrailerContact(centerPos, tailPos, 0.0, false, particles);
    expect(second.trailerDamage).toBe(0);
    expect(second.copsBounced).toBe(0);

    // 3. Multi-cop pileup caps single-tick trailer damage at 20 while bouncing all contacting units
    const { director: pileDir, scene: pileScene, internal: pileInt } = makeDirectorWithUnit(
      bumpPos,
      new THREE.Vector3(0, 0, -25),
    );
    const extraMesh = new THREE.Group();
    pileScene.add(extraMesh);
    pileInt.units.push({
      mesh: extraMesh,
      pos: bumpPos.clone(),
      forward: new THREE.Vector3(0, 0, -1),
      vel: new THREE.Vector3(0, 0, -25),
      flankSide: 1,
      stunTimer: 0,
      ramCooldown: 0,
      trailerHitCooldown: 0,
      nearMissCooldown: 10,
      isSwat: true,
      hp: 165,
      destroyed: false,
      wreckTimer: 0,
      wreckSpinVel: 0,
      wreckRoll: 0,
      wreckPitch: 0,
      wreckSmokeTimer: 0,
      lastAttackerTimer: 0,
      redMat: null,
      blueMat: null,
      clonedMats: [],
      strobePhase: 0,
    });
    const pileRes = pileDir.resolveTrailerContact(centerPos, tailPos, 0.0, false, particles);
    expect(pileRes.copsBounced).toBe(2);
    expect(pileRes.trailerDamage).toBe(20);

    // 4. LoggingTrailer global damage i-frame blocks rapid multi-hit melting, bypassed only explicitly
    const trScene = new THREE.Scene();
    const trailer = new LoggingTrailer(trScene);
    const fwd = new THREE.Vector3(0, 0, -1);
    const zeroVel = new THREE.Vector3();
    trailer.setAttached(true, centerPos, fwd, 0);
    expect(trailer.applyDamage(12)).toBe(false);
    expect(trailer.getHealth()).toBe(88);
    expect(trailer.applyDamage(12)).toBe(false);
    expect(trailer.getHealth()).toBe(88);
    trailer.update(TRAILER_HIT_IFRAME_SEC + 0.05, centerPos, fwd, zeroVel, 0, false, 0);
    expect(trailer.applyDamage(12)).toBe(false);
    expect(trailer.getHealth()).toBe(76);
    expect(trailer.applyDamage(76, true)).toBe(true);
    expect(trailer.getHealth()).toBe(0);

    // 5. Multi-beat physical detach wreck animation runs cleanly, tumbles, retires, and resets on re-hitch
    const startPos = centerPos.clone();
    trailer.triggerDetachWreck(new THREE.Vector3(0, 0, 22));
    expect(trailer.isAttached()).toBe(false);
    expect(trailer.isWreckAnimating()).toBe(true);
    expect(trailer.group.visible).toBe(true);

    trailer.updateWreck(0.05);
    trailer.updateWreck(0.05);
    trailer.updateWreck(0.05);
    trailer.updateWreck(0.05);
    const midPos = trailer.group.position.clone();
    expect(midPos.distanceTo(startPos)).toBeGreaterThan(0.5);
    expect(Math.abs(trailer.group.rotation.z) + Math.abs(trailer.group.rotation.x)).toBeGreaterThan(0.05);
    const midPose = trailer.captureReplayPose();
    expect(midPose.visible).toBe(true);
    expect(midPose.wreckRoll).not.toBe(0);
    expect(midPose.wreckProgress01).toBeGreaterThan(0);
    expect(midPose.wreckSideSign).toBe(1);

    // applyReplayPose restores sub-mesh breakaway during wreck frames and resets on intact frames
    const saved = trailer.saveVisualPose();
    trailer.applyReplayPose(midPose);
    const loadMesh = trailer.group.getObjectByName('Trailer_TimberLoad')!;
    const axleRear = trailer.group.getObjectByName('Trailer_AxleRear')!;
    expect(loadMesh.position.y).toBeGreaterThan(0.1);
    expect(axleRear.position.z).toBeGreaterThan(1.75);
    trailer.applyReplayPose({
      visible: true,
      pos: [centerPos.x, centerPos.y, centerPos.z],
      forward: [fwd.x, fwd.y, fwd.z],
      wheelSpin: 0,
    });
    expect(loadMesh.position.y).toBe(0);
    expect(axleRear.position.z).toBe(1.75);
    trailer.restoreVisualPose(saved);

    // Advance past full duration: carcass cleanly hides and resets child transforms
    for (let i = 0; i < Math.ceil(TRAILER_DETACH_DURATION_SEC / 0.05) + 2; i++) {
      trailer.updateWreck(0.05);
    }
    expect(trailer.isWreckAnimating()).toBe(false);
    expect(trailer.group.visible).toBe(false);
    expect(trailer.group.scale.x).toBe(1);

    // Mid-wreck re-hitch cancels wreck cleanly and restores 100 HP
    trailer.setAttached(true, centerPos, fwd, 0);
    trailer.triggerDetachWreck(new THREE.Vector3(0, 0, 18));
    trailer.updateWreck(0.05);
    trailer.setAttached(true, centerPos, fwd, 0);
    expect(trailer.isAttached()).toBe(true);
    expect(trailer.isWreckAnimating()).toBe(false);
    expect(trailer.getHealth()).toBe(100);
    expect(trailer.group.scale.x).toBe(1);
    const chassisMat = (trailer.group.getObjectByName('Trailer_Chassis') as THREE.Mesh)
      .material as THREE.MeshStandardMaterial;
    expect(chassisMat.emissiveIntensity).toBe(0);
    trailer.dispose();
  });

  it('reverses charging 5-star cruisers on apology shockwave, pops close-range units, and blasts around secondary trailer origin', () => {
    const truckPos = new THREE.Vector3(0, PLANET_RADIUS, 0);
    const truckFwd = new THREE.Vector3(0, 0, -1);
    const particles = makeParticles();

    // 1. Cruiser charging straight at truck at 38 m/s gets fully reversed and pushed far back over 0.5s
    const chargePos = new THREE.Vector3(0, PLANET_RADIUS, 12).normalize().multiplyScalar(PLANET_RADIUS);
    const { director: chargeDir, internal: chargeInt } = makeDirectorWithUnit(
      chargePos,
      new THREE.Vector3(0, 0, -38),
    );
    const blastRes = chargeDir.applyApologyShockwave(truckPos, 22, false, undefined, particles);
    expect(blastRes.pushed).toBe(1);
    expect((chargeInt.units[0].vel as THREE.Vector3).z).toBeGreaterThan(20);
    expect(chargeInt.units[0].stunTimer).toBeGreaterThanOrEqual(1.3);
    for (let i = 0; i < 30; i++) {
      chargeDir.update(1 / 60, truckPos, truckFwd, new THREE.Vector3(), 5, false, particles);
    }
    expect((chargeInt.units[0].pos as THREE.Vector3).z).toBeGreaterThan(20);

    // 2. Close-range cruiser (6m) gets immediate positional pop outward
    const closePos = new THREE.Vector3(0, PLANET_RADIUS, 6).normalize().multiplyScalar(PLANET_RADIUS);
    const { director: closeDir, internal: closeInt } = makeDirectorWithUnit(
      closePos,
      new THREE.Vector3(0, 0, -20),
    );
    const distBefore = (closeInt.units[0].pos as THREE.Vector3).distanceTo(truckPos);
    closeDir.applyApologyShockwave(truckPos, 22, false, undefined, particles);
    const distAfter = (closeInt.units[0].pos as THREE.Vector3).distanceTo(truckPos);
    expect(distAfter).toBeGreaterThan(distBefore + 0.5);

    // 3. Cruiser closer to secondaryOrigin (trailer center 8m behind truck) is blasted away from trailer
    const trailerPos = new THREE.Vector3(0, PLANET_RADIUS, 8).normalize().multiplyScalar(PLANET_RADIUS);
    const behindTrailerPos = new THREE.Vector3(0, PLANET_RADIUS, 24).normalize().multiplyScalar(PLANET_RADIUS);
    const { director: secDir, internal: secInt } = makeDirectorWithUnit(
      behindTrailerPos,
      new THREE.Vector3(0, 0, -30),
    );
    const secRes = secDir.applyApologyShockwave(truckPos, 26, false, trailerPos, particles);
    expect(secRes.pushed).toBe(1);
    expect((secInt.units[0].vel as THREE.Vector3).z).toBeGreaterThan(15);

    // 4. Outer-perimeter cruiser (29m, inside 26 * 1.32 = 34.3m) is startled outward instead of immediately swarming
    const outerPos = new THREE.Vector3(0, PLANET_RADIUS, 29).normalize().multiplyScalar(PLANET_RADIUS);
    const { director: outerDir, internal: outerInt } = makeDirectorWithUnit(
      outerPos,
      new THREE.Vector3(0, 0, -34),
    );
    const outerRes = outerDir.applyApologyShockwave(truckPos, 26, false, undefined, particles);
    expect(outerRes.pushed).toBe(0);
    expect((outerInt.units[0].vel as THREE.Vector3).z).toBeGreaterThan(10);
    expect(outerInt.units[0].stunTimer).toBeGreaterThanOrEqual(0.7);

    // 5. Cruiser flanking near the hitch blasts cleanly laterally away (never forward into the cab)
    const hitchTrailerPos = new THREE.Vector3(0, PLANET_RADIUS, 6.6).normalize().multiplyScalar(PLANET_RADIUS);
    const hitchFlankPos = new THREE.Vector3(2.0, PLANET_RADIUS, 4.0).normalize().multiplyScalar(PLANET_RADIUS);
    const { director: hitchDir, internal: hitchInt } = makeDirectorWithUnit(
      hitchFlankPos,
      new THREE.Vector3(-12, 0, 0),
    );
    const hitchRes = hitchDir.applyApologyShockwave(truckPos, 26, false, hitchTrailerPos, particles);
    expect(hitchRes.pushed).toBe(1);
    const hv = hitchInt.units[0].vel as THREE.Vector3;
    expect(hv.x).toBeGreaterThan(25);
    expect(Math.abs(hv.z)).toBeLessThan(2.5);

    // 6. Lightweight air-horn startle stays gentle and never disarms spike strips
    const hornPos = new THREE.Vector3(0, PLANET_RADIUS, 8).normalize().multiplyScalar(PLANET_RADIUS);
    const { director: hornDir, scene: hornScene, internal: hornInt } = makeDirectorWithUnit(
      hornPos,
      new THREE.Vector3(0, 0, -20),
    );
    const hornSpike = new THREE.Group();
    hornScene.add(hornSpike);
    hornInt.spikeStrips.push({ mesh: hornSpike, pos: hornPos.clone(), age: 1.0 });
    expect(hornDir.applyHornStartle(truckPos, 11)).toBe(1);
    expect(hornInt.units[0].stunTimer).toBeCloseTo(0.3, 3);
    expect(hornInt.spikeStrips.length).toBe(1);
  });
});
