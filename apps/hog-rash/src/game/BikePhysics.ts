import { getBikeDef, type BikeId } from '../meta';
import {
  GUARDRAIL_OFFSET_X,
  ROAD_HALF_WIDTH,
  sampleRoad,
  type ChunkHazard,
  type RoadSample,
} from '../world/HighwaySpline';

export interface BikeInput {
  throttle: number; // -1..1
  steer: number; // -1..1 (positive = right)
  boost: boolean;
  brake: boolean;
}

export interface PlayerBikeState {
  bikeId: BikeId;
  s: number;
  lateralX: number;
  lateralVel: number;
  speedMps: number;
  baseTopSpeedMps: number;
  accelMps2: number;
  handling: number;
  leanRad: number;
  wheelieRad: number;
  airborneY: number;
  verticalVel: number;
  airTimeSec: number;
  totalAirRamps: number;
  launchedFromRamp: boolean;
  crestHopCooldown: number;
  draftCharge01: number;
  draftBonusCooldown: number;
  hp: number;
  maxHp: number;
  nitro: number;
  nitroActiveTimer: number;
  oilWobbleTimer: number;
  hitFlashTimer: number;
  invulnTimer: number;
  sinceLastDamageSec: number;
  healFlashTimer: number;
  busted: boolean;
  wheelSpinRad: number;
  steerRad: number;
}

export interface BikeStepEvent {
  type:
    | 'ramp_launch'
    | 'ramp_land'
    | 'crest_hop'
    | 'slipstream_burst'
    | 'boost_arch'
    | 'oil_slick'
    | 'guardrail_scrape'
    | 'barrier_hit'
    | 'busted';
  amount?: number;
}

export function createInitialBikeState(bikeId: BikeId): PlayerBikeState {
  const def = getBikeDef(bikeId);
  return {
    bikeId,
    s: 12,
    lateralX: 1.4,
    lateralVel: 0,
    speedMps: 0,
    baseTopSpeedMps: def.topSpeedMps,
    accelMps2: def.accelMps2,
    handling: def.handling,
    leanRad: 0,
    wheelieRad: 0,
    airborneY: 0,
    verticalVel: 0,
    airTimeSec: 0,
    totalAirRamps: 0,
    launchedFromRamp: false,
    crestHopCooldown: 0,
    draftCharge01: 0,
    draftBonusCooldown: 0,
    hp: def.maxHp,
    maxHp: def.maxHp,
    nitro: 45,
    nitroActiveTimer: 0,
    oilWobbleTimer: 0,
    hitFlashTimer: 0,
    invulnTimer: 0,
    sinceLastDamageSec: 0,
    healFlashTimer: 0,
    busted: false,
    wheelSpinRad: 0,
    steerRad: 0,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

export function healBike(state: PlayerBikeState, amount: number): number {
  if (state.busted || amount <= 0 || !Number.isFinite(amount)) return 0;
  const before = state.hp;
  state.hp = Math.min(state.maxHp, state.hp + amount);
  const gained = state.hp - before;
  if (gained > 0) {
    state.healFlashTimer = 0.45;
  }
  return gained;
}

export function applyBikeDamage(state: PlayerBikeState, damage: number, events: BikeStepEvent[], ignoreInvuln = false): boolean {
  if (state.busted || !Number.isFinite(damage) || damage <= 0) return false;
  if (!ignoreInvuln && state.invulnTimer > 0) return false;
  state.hp = Math.max(0, state.hp - damage);
  state.hitFlashTimer = 0.28;
  state.invulnTimer = 1.35;
  state.sinceLastDamageSec = 0;
  state.draftCharge01 = 0;
  if (state.hp <= 0) {
    state.busted = true;
    state.nitroActiveTimer = 0;
    events.push({ type: 'busted' });
  }
  return true;
}

export function isPlayerDrafting(
  state: PlayerBikeState,
  traffic: ReadonlyArray<{ active: boolean; oncoming: boolean; s: number; lateralX: number; halfWidth: number }>,
): boolean {
  if (state.busted || state.airborneY > 0.5 || state.speedMps < 28) return false;
  for (const car of traffic) {
    if (!car.active || car.oncoming) continue;
    const ds = car.s - state.s;
    if (ds >= 3.5 && ds <= 20.0 && Math.abs(car.lateralX - state.lateralX) <= car.halfWidth + 0.7) {
      return true;
    }
  }
  return false;
}

export function stepBikePhysics(
  state: PlayerBikeState,
  input: BikeInput,
  dtRaw: number,
  hazards: readonly ChunkHazard[],
  consumedHazards: Set<string>,
  autoCruise = true,
  timeSec = 0,
  roadSample?: RoadSample,
  drafting = false,
): BikeStepEvent[] {
  const dt = clamp(dtRaw, 0, 0.05);
  const events: BikeStepEvent[] = [];
  const road = roadSample ?? sampleRoad(state.s);

  state.hitFlashTimer = Math.max(0, state.hitFlashTimer - dt);
  state.invulnTimer = Math.max(0, state.invulnTimer - dt);
  state.healFlashTimer = Math.max(0, state.healFlashTimer - dt);
  state.oilWobbleTimer = Math.max(0, state.oilWobbleTimer - dt);
  state.nitroActiveTimer = Math.max(0, state.nitroActiveTimer - dt);
  state.crestHopCooldown = Math.max(0, state.crestHopCooldown - dt);
  state.draftBonusCooldown = Math.max(0, state.draftBonusCooldown - dt);
  state.sinceLastDamageSec += dt;

  if (!state.busted && state.hp > 0 && state.hp < state.maxHp && state.sinceLastDamageSec >= 5.5) {
    state.hp = Math.min(state.maxHp, state.hp + 5.0 * dt);
  }

  if (state.busted) {
    state.speedMps = Math.max(0, state.speedMps - 28 * dt);
    state.s += state.speedMps * dt;
    state.wheelSpinRad += (state.speedMps / 0.43) * dt;
    if (state.airborneY > 0 || state.verticalVel > 0) {
      state.verticalVel -= 26.0 * dt;
      state.airborneY += state.verticalVel * dt;
      if (state.airborneY <= 0) {
        state.airborneY = 0;
        state.verticalVel = 0;
      }
    }
    state.leanRad += (1.15 - state.leanRad) * Math.min(1, dt * 4.5);
    return events;
  }

  const safeSlope = Number.isFinite(road.slopeRad) ? road.slopeRad : 0;
  const safeCurv = Number.isFinite(road.curvature) ? road.curvature : 0;
  const safeVertCurv = Number.isFinite(road.verticalCurvature) ? road.verticalCurvature : 0;
  const wantsBrake = input.brake || input.throttle < -0.2;

  // Drafting / slipstream charge & pull-out burst (blocked when braking, slow, or hit)
  if (drafting && !wantsBrake) {
    state.draftCharge01 = Math.min(1, state.draftCharge01 + dt / 0.85);
    state.nitro = Math.min(100, state.nitro + dt * 6.5 * state.draftCharge01);
  } else {
    if (
      state.draftCharge01 >= 0.85 &&
      state.draftBonusCooldown <= 0 &&
      !wantsBrake &&
      state.speedMps >= 28 &&
      state.hitFlashTimer <= 0.15
    ) {
      state.nitro = Math.min(100, state.nitro + 10);
      state.speedMps = Math.max(state.speedMps, Math.min(state.baseTopSpeedMps * 1.24, state.speedMps + 5.5));
      state.draftBonusCooldown = 3.0;
      events.push({ type: 'slipstream_burst', amount: 125 });
    }
    state.draftCharge01 = Math.max(0, state.draftCharge01 - dt * 2.2);
  }

  // Trigger nitro burst if requested and fueled (threshold matches deduction)
  if (input.boost && state.nitro >= 22 && state.nitroActiveTimer <= 0.05) {
    state.nitroActiveTimer = 1.65;
    state.nitro = Math.max(0, state.nitro - 22);
  }
  const boostMult = state.nitroActiveTimer > 0 ? 1.28 : 1.0;
  const draftMult = 1 + state.draftCharge01 * 0.08;
  const downhillBonus = safeSlope < 0 ? Math.min(0.04, -safeSlope * 0.5) : 0;
  const maxSpeed = state.baseTopSpeedMps * boostMult * draftMult * (1 + downhillBonus);

  // Longitudinal speed: arcade infinite-runner auto-cruise keeps pace fast unless braking
  const cruiseFloor = autoCruise ? state.baseTopSpeedMps * 0.56 : 0;

  if (wantsBrake) {
    state.speedMps = Math.max(14, state.speedMps - 34 * dt);
  } else if (state.nitroActiveTimer > 0) {
    state.speedMps = Math.min(maxSpeed, state.speedMps + state.accelMps2 * 1.9 * dt);
  } else if (input.throttle > 0.1 || state.speedMps < cruiseFloor) {
    const accel = input.throttle > 0.1 ? state.accelMps2 : state.accelMps2 * 0.85;
    state.speedMps = Math.min(maxSpeed, state.speedMps + accel * dt);
  } else {
    // Gentle coasting toward 72% top speed for crisp arcade pacing
    const target = state.baseTopSpeedMps * 0.72;
    state.speedMps += (target - state.speedMps) * Math.min(1, dt * 0.85);
  }

  // Slope gravity feel on grounded bikes
  if (state.airborneY <= 0.05) {
    state.speedMps = clamp(state.speedMps - Math.sin(safeSlope) * 24 * dt, 14, maxSpeed * 1.05);
  }

  // Slow passive nitro trickle so players stay engaged
  state.nitro = Math.min(100, state.nitro + dt * 1.8);

  // Steering & counter-lean with centrifugal corner drift and oil-slick wobble hazard
  const steerInput = clamp(input.steer, -1, 1);
  const wobble = state.oilWobbleTimer > 0 ? Math.sin(timeSec * 24) * 5.6 * (state.oilWobbleTimer / 0.9) : 0;
  const airControl = state.airborneY > 0.05 ? 0.55 : 1.0;
  const airCornerScale = state.airborneY > 0.15 ? 0.35 : 1.0;
  const centrifugalVel = clamp(-safeCurv * state.speedMps * state.speedMps * 1.45, -5.2, 5.2) * airCornerScale;
  const targetLatVel = steerInput * 11.4 * state.handling * airControl + centrifugalVel + wobble;
  state.lateralVel += (targetLatVel - state.lateralVel) * Math.min(1, dt * 10.5 * state.handling);

  state.s += state.speedMps * dt;
  state.lateralX += state.lateralVel * dt;
  state.wheelSpinRad += (state.speedMps / 0.43) * dt;

  // Leaning & steering visuals (holding a line against corner drift still leans visibly into the turn)
  const targetLean = clamp(-steerInput * 0.20 - state.lateralVel * 0.032, -0.46, 0.46);
  state.leanRad += (targetLean - state.leanRad) * Math.min(1, dt * 11.0);
  state.steerRad += (clamp(-steerInput * 0.24, -0.28, 0.28) - state.steerRad) * Math.min(1, dt * 12.0);

  // Guardrail containment & spark scrape
  const edgeLimit = GUARDRAIL_OFFSET_X - 0.88;
  if (Math.abs(state.lateralX) > edgeLimit) {
    state.lateralX = Math.sign(state.lateralX) * edgeLimit;
    state.lateralVel *= -0.22;
    state.speedMps = Math.max(18, state.speedMps - 8.5 * dt);
    events.push({ type: 'guardrail_scrape' });
  }

  // Hill-crest mini-hop at high speed
  if (
    state.airborneY === 0 &&
    state.verticalVel === 0 &&
    state.speedMps >= state.baseTopSpeedMps * 0.96 &&
    state.crestHopCooldown <= 0 &&
    safeVertCurv < -0.00055
  ) {
    state.verticalVel = clamp(-safeVertCurv * state.speedMps * state.speedMps * 1.45, 4.2, 7.6);
    state.airborneY = 0.05;
    state.airTimeSec = 0;
    state.launchedFromRamp = false;
    state.wheelieRad = 0.22;
    state.crestHopCooldown = 2.5;
    events.push({ type: 'crest_hop' });
  }

  // Airborne ramp & crest gravity
  if (state.airborneY > 0 || state.verticalVel > 0) {
    state.airTimeSec += dt;
    state.verticalVel -= 26.0 * dt;
    state.airborneY += state.verticalVel * dt;
    const targetWheelie = clamp(state.verticalVel * 0.022, -0.14, 0.34);
    state.wheelieRad += (targetWheelie - state.wheelieRad) * Math.min(1, dt * 10);
    if (state.airborneY <= 0) {
      state.airborneY = 0;
      state.verticalVel = 0;
      const fromRamp = state.launchedFromRamp;
      state.launchedFromRamp = false;
      const airBonus = Math.round(clamp(state.airTimeSec, 0.2, 3.0) * 180);
      state.airTimeSec = 0;
      if (fromRamp) {
        state.nitro = Math.min(100, state.nitro + 16);
        events.push({ type: 'ramp_land', amount: airBonus });
      }
    }
  } else {
    const targetWheelie = state.nitroActiveTimer > 0 ? 0.14 : 0;
    state.wheelieRad += (targetWheelie - state.wheelieRad) * Math.min(1, dt * 8);
  }

  // Hazard checks (sweep-safe longitudinal margin prevents high-speed barrier tunneling)
  const sweepMargin = Math.max(0.9, state.speedMps * dt * 0.55);
  for (const h of hazards) {
    if (consumedHazards.has(h.id)) continue;
    const ds = Math.abs(state.s - h.s);
    const dx = Math.abs(state.lateralX - h.lateralX);
    if (ds > h.halfLength + sweepMargin || dx > h.halfWidth + 0.45) continue;

    if (h.kind === 'ramp') {
      if (state.airborneY < 0.35) {
        consumedHazards.add(h.id);
        state.verticalVel = Math.max(10.5, state.speedMps * 0.24);
        state.airborneY = 0.06;
        state.airTimeSec = 0;
        state.launchedFromRamp = true;
        state.totalAirRamps += 1;
        state.wheelieRad = 0.3;
        events.push({ type: 'ramp_launch' });
      }
    } else if (h.kind === 'boost_arch') {
      consumedHazards.add(h.id);
      state.nitro = Math.min(100, state.nitro + 28);
      state.nitroActiveTimer = Math.max(state.nitroActiveTimer, 1.35);
      state.speedMps = Math.min(state.baseTopSpeedMps * 1.34, state.speedMps + 10);
      events.push({ type: 'boost_arch', amount: 150 });
    } else if (h.kind === 'oil_slick') {
      if (state.airborneY < 0.35) {
        consumedHazards.add(h.id);
        state.oilWobbleTimer = 0.9;
        events.push({ type: 'oil_slick' });
      }
    } else if (h.kind === 'barrier') {
      if (state.airborneY < 1.1) {
        consumedHazards.add(h.id);
        const dmg = Math.round(14 + state.speedMps * 0.16);
        if (applyBikeDamage(state, dmg, events)) {
          state.speedMps = Math.max(20, state.speedMps * 0.72);
          state.lateralVel = (state.lateralX >= h.lateralX ? 1 : -1) * 7.5;
          events.push({ type: 'barrier_hit', amount: dmg });
        }
      }
    }
  }

  return events;
}

export interface NearMissTarget {
  id: string;
  s: number;
  lateralX: number;
  halfWidth: number;
  nearMissAwarded: boolean;
}

export function checkNearMiss(
  state: PlayerBikeState,
  target: NearMissTarget,
): boolean {
  if (state.busted || target.nearMissAwarded || state.speedMps < 26) return false;
  if (state.airborneY > 1.4) return false;
  const ds = Math.abs(state.s - target.s);
  const dx = Math.abs(state.lateralX - target.lateralX);
  const minHitDx = target.halfWidth + 0.42;
  const maxNearDx = target.halfWidth + 2.35;
  if (ds <= 2.4 && dx > minHitDx && dx <= maxNearDx) {
    target.nearMissAwarded = true;
    state.nitro = Math.min(100, state.nitro + 12);
    return true;
  }
  return false;
}

export function isOffShoulder(lateralX: number): boolean {
  return Math.abs(lateralX) > ROAD_HALF_WIDTH;
}
