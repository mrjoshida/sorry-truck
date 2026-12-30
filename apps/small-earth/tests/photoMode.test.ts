import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PHOTO_DISTANCE,
  DEFAULT_PHOTO_FILTER,
  DEFAULT_PHOTO_PITCH_OFFSET,
  DEFAULT_PHOTO_ROLL_DEG,
  DEFAULT_PHOTO_YAW_OFFSET,
  PHOTO_DISTANCE_MAX,
  PHOTO_DISTANCE_MIN,
  PHOTO_FILTER_INDEX,
  PHOTO_PITCH_MAX,
  PHOTO_PITCH_MIN,
  PHOTO_ROLL_MAX,
  PHOTO_ROLL_MIN,
  PhotoMode,
  clampPhotoState,
  computePhotoCameraPose,
  createDefaultPhotoState,
  filterToIndex,
} from '../src/ui/PhotoMode';
import { PLANET_RADIUS } from '../src/world/PlanetMath';

describe('PhotoMode state clamping and filter mapping', () => {
  it('maps every filter to its exact shader uFilterMode index', () => {
    expect(PHOTO_FILTER_INDEX).toEqual({
      dusk: 0,
      vhs: 1,
      noir: 2,
      clean: 3,
      comic: 4,
      flir: 5,
      crt: 6,
      dashcam: 7,
    });
    expect(filterToIndex('dusk')).toBe(0);
    expect(filterToIndex('vhs')).toBe(1);
    expect(filterToIndex('noir')).toBe(2);
    expect(filterToIndex('clean')).toBe(3);
    expect(filterToIndex('comic')).toBe(4);
    expect(filterToIndex('flir')).toBe(5);
    expect(filterToIndex('crt')).toBe(6);
    expect(filterToIndex('dashcam')).toBe(7);
  });

  it('clamps distance, pitchOffset, and rollDeg within bounds and sanitizes NaN', () => {
    const low = clampPhotoState({
      active: true,
      yawOffset: 0.2,
      pitchOffset: -4.5,
      distance: 1.2,
      rollDeg: -99,
      filter: 'vhs',
      stampEnabled: false,
    });
    expect(low.pitchOffset).toBe(PHOTO_PITCH_MIN);
    expect(low.distance).toBe(PHOTO_DISTANCE_MIN);
    expect(low.rollDeg).toBe(PHOTO_ROLL_MIN);

    const high = clampPhotoState({
      active: false,
      yawOffset: -1.1,
      pitchOffset: 9.0,
      distance: 150,
      rollDeg: 75,
      filter: 'noir',
      stampEnabled: true,
    });
    expect(high.pitchOffset).toBe(PHOTO_PITCH_MAX);
    expect(high.distance).toBe(PHOTO_DISTANCE_MAX);
    expect(high.rollDeg).toBe(PHOTO_ROLL_MAX);

    const nanState = clampPhotoState({
      active: false,
      yawOffset: Number.NaN,
      pitchOffset: Number.NaN,
      distance: Number.NaN,
      rollDeg: Number.NaN,
      filter: 'clean',
      stampEnabled: true,
    });
    expect(nanState.yawOffset).toBe(DEFAULT_PHOTO_YAW_OFFSET);
    expect(nanState.pitchOffset).toBe(DEFAULT_PHOTO_PITCH_OFFSET);
    expect(nanState.distance).toBe(DEFAULT_PHOTO_DISTANCE);
    expect(nanState.rollDeg).toBe(DEFAULT_PHOTO_ROLL_DEG);
  });
});

describe('computePhotoCameraPose', () => {
  it('places camera on the sphere behind the truck at yaw=0 and preserves exact distance', () => {
    const truckPos = new THREE.Vector3(0, PLANET_RADIUS, 0);
    const truckForward = new THREE.Vector3(0, 0, -1);
    const state = {
      ...createDefaultPhotoState(),
      yawOffset: 0,
      pitchOffset: 0,
      distance: 16,
      rollDeg: 0,
    };

    const pos = new THREE.Vector3();
    const look = new THREE.Vector3();
    const up = new THREE.Vector3();
    computePhotoCameraPose(truckPos, truckForward, state, pos, look, up);

    expect(pos.z).toBeCloseTo(16, 4);
    expect(pos.x).toBeCloseTo(0, 4);
    expect(pos.distanceTo(look)).toBeCloseTo(16, 4);
    expect(look.y).toBeGreaterThan(PLANET_RADIUS);
    expect(up.length()).toBeCloseTo(1, 5);
    expect(up.y).toBeCloseTo(1, 4);
  });

  it('orbits around the truck right side for positive yaw and clamps extreme low shots above the globe', () => {
    const truckPos = new THREE.Vector3(0, PLANET_RADIUS, 0);
    const truckForward = new THREE.Vector3(0, 0, -1);

    const pos = new THREE.Vector3();
    const look = new THREE.Vector3();
    const up = new THREE.Vector3();
    computePhotoCameraPose(
      truckPos,
      truckForward,
      {
        ...createDefaultPhotoState(),
        yawOffset: Math.PI / 2,
        pitchOffset: 0.3,
        distance: 14,
        rollDeg: 0,
      },
      pos,
      look,
      up,
    );
    expect(pos.x).toBeGreaterThan(10);
    expect(pos.y).toBeGreaterThan(look.y);

    computePhotoCameraPose(
      truckPos,
      truckForward,
      {
        ...createDefaultPhotoState(),
        yawOffset: 0,
        pitchOffset: -0.25,
        distance: 38,
        rollDeg: 0,
      },
      pos,
      look,
      up,
    );
    expect(pos.length()).toBeGreaterThan(PLANET_RADIUS + 0.5);
  });

  it('rotates up vector by exact Dutch-tilt roll angle orthogonal to look direction', () => {
    const truckPos = new THREE.Vector3(0, PLANET_RADIUS, 0);
    const truckForward = new THREE.Vector3(0, 0, -1);

    const pos = new THREE.Vector3();
    const look = new THREE.Vector3();
    const levelUp = new THREE.Vector3();
    const rolledUp = new THREE.Vector3();

    const base = {
      ...createDefaultPhotoState(),
      yawOffset: 0.4,
      pitchOffset: 0.25,
      distance: 15,
      rollDeg: 0,
    };
    computePhotoCameraPose(truckPos, truckForward, base, pos, look, levelUp);
    computePhotoCameraPose(
      truckPos,
      truckForward,
      { ...base, rollDeg: 18 },
      pos,
      look,
      rolledUp,
    );

    const lookDir = look.clone().sub(pos).normalize();
    expect(rolledUp.length()).toBeCloseTo(1, 5);
    expect(rolledUp.dot(lookDir)).toBeCloseTo(0, 5);
    expect(rolledUp.dot(levelUp)).toBeCloseTo(Math.cos(THREE.MathUtils.degToRad(18)), 4);
  });
});

describe('PhotoMode controller (headless)', () => {
  it('handles toggle, setActive, filter changes, keyboard orbit nudges, and reset safely without DOM', async () => {
    const onActiveChange = vi.fn();
    const onFilterChange = vi.fn();
    const photo = new PhotoMode({ onActiveChange, onFilterChange });

    expect(photo.isActive()).toBe(false);
    expect(photo.getFilterModeIndex()).toBe(0);

    photo.setActive(true, 'vhs');
    expect(photo.isActive()).toBe(true);
    expect(photo.getState().filter).toBe('vhs');
    expect(photo.getFilterModeIndex()).toBe(1);
    expect(onActiveChange).toHaveBeenCalledTimes(1);
    expect(onFilterChange).toHaveBeenCalledWith('vhs', 1);

    photo.setFilter('noir');
    photo.setRollDeg(40);
    photo.setStampEnabled(false);
    expect(photo.getFilterModeIndex()).toBe(2);
    expect(photo.getState().rollDeg).toBe(PHOTO_ROLL_MAX);
    expect(photo.getState().stampEnabled).toBe(false);

    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
    const truckPos = new THREE.Vector3(0, PLANET_RADIUS, 0);
    const truckFwd = new THREE.Vector3(0, 0, -1);
    const beforeYaw = photo.getState().yawOffset;
    const beforePitch = photo.getState().pitchOffset;
    const beforeDist = photo.getState().distance;

    photo.applyCamera(
      cam,
      truckPos,
      truckFwd,
      0.05,
      new Set(['KeyD', 'ArrowUp', 'KeyQ']),
    );
    expect(photo.getState().yawOffset).toBeGreaterThan(beforeYaw);
    expect(photo.getState().pitchOffset).toBeGreaterThan(beforePitch);
    expect(photo.getState().distance).toBeGreaterThan(beforeDist);
    expect(Number.isFinite(cam.position.x)).toBe(true);

    // Returns false cleanly without DOM
    expect(await photo.capturePng(null)).toBe(false);

    // Reset restores framing, filter, roll, and stamp while staying active
    photo.reset();
    const afterReset = photo.getState();
    expect(afterReset.active).toBe(true);
    expect(afterReset.filter).toBe(DEFAULT_PHOTO_FILTER);
    expect(afterReset.yawOffset).toBe(DEFAULT_PHOTO_YAW_OFFSET);
    expect(afterReset.pitchOffset).toBe(DEFAULT_PHOTO_PITCH_OFFSET);
    expect(afterReset.distance).toBe(DEFAULT_PHOTO_DISTANCE);
    expect(afterReset.rollDeg).toBe(DEFAULT_PHOTO_ROLL_DEG);
    expect(afterReset.stampEnabled).toBe(true);

    // Toggle closes Photo Mode cleanly
    expect(photo.toggle()).toBe(false);
    expect(photo.isActive()).toBe(false);
    expect(onActiveChange).toHaveBeenCalledTimes(2);

    photo.dispose();
  });
});
