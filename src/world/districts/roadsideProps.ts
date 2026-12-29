import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { surfacePoint, surfaceTransformMatrix } from '../PlanetMath';
import { isNearRoad, isOrientedFootprintClearOfRoads, sampleRoadAtUnit } from '../RoadNetwork';
import { buildMergedParkedCarGroup } from '../../entities/CivilianTraffic';
import {
  makeSignTexture,
  mergePaintedBoxes,
  unitToLatLon,
  type DistrictContext,
  type UtilityPoleController,
} from './shared';

export interface RoadsidePropSpawners {
  spawnCone: (lat: number, lon: number) => void;
  spawnMailbox: (lat: number, lon: number, heading?: number) => void;
  spawnHydrant: (lat: number, lon: number) => void;
  spawnBench: (lat: number, lon: number, heading?: number) => void;
  spawnDumpster: (lat: number, lon: number, heading?: number) => void;
  spawnStreetlight: (lat: number, lon: number, heading?: number) => void;
  spawnMarketStall: (lat: number, lon: number, heading?: number) => void;
  spawnGasPump: (lat: number, lon: number, heading?: number, partOfCanopy?: boolean) => void;
  spawnParkedCar: (lat: number, lon: number, heading: number, colorIdx: number) => void;
  spawnBusStop: (lat: number, lon: number, heading: number) => void;
  spawnBillboard: (
    lat: number,
    lon: number,
    heading: number,
    bg: string,
    border: string,
    l1: string,
    l2: string,
  ) => void;
}

export function createRoadsidePropSpawners(ctx: DistrictContext): RoadsidePropSpawners {
  const { mats, props, placeOnGlobe } = ctx;

  const coneGeo = new THREE.ConeGeometry(0.42, 1.05, 8);
  coneGeo.translate(0, 0.52, 0);
  const hydrantGeo = new THREE.CylinderGeometry(0.32, 0.38, 1.15, 10);
  hydrantGeo.translate(0, 0.58, 0);
  const mailboxGeo = new THREE.BoxGeometry(0.65, 1.35, 0.65);
  mailboxGeo.translate(0, 0.68, 0);
  const benchGeo = new THREE.BoxGeometry(2.1, 0.85, 0.8);
  benchGeo.translate(0, 0.42, 0);
  const dumpsterGeo = new THREE.BoxGeometry(2.2, 1.45, 1.5);
  dumpsterGeo.translate(0, 0.72, 0);

  const spawnCone = (lat: number, lon: number) => {
    const m = new THREE.Mesh(coneGeo, mats.cone);
    placeOnGlobe(m, lat, lon, Math.random() * Math.PI);
    props.register('cone', 300, 'TRAFFIC CONE', 0.65, m);
  };

  const spawnMailbox = (lat: number, lon: number, heading = 0) => {
    const proxy = new THREE.Group();
    const fallback = new THREE.Mesh(mailboxGeo, mats.mailbox);
    proxy.add(fallback);
    placeOnGlobe(proxy, lat, lon, heading);
    ctx.instancedSlots.mailbox.push({ proxy, fallback });
    props.register('mailbox', 600, 'MAILBOX SMASHED', 0.75, proxy);
  };

  const spawnHydrant = (lat: number, lon: number) => {
    const proxy = new THREE.Group();
    const fallback = new THREE.Mesh(hydrantGeo, mats.hydrant);
    proxy.add(fallback);
    placeOnGlobe(proxy, lat, lon);
    ctx.instancedSlots.hydrant.push({ proxy, fallback });
    props.register('hydrant', 2200, 'FIRE HYDRANT GEYSER!', 0.75, proxy);
  };

  const spawnBench = (lat: number, lon: number, heading = 0) => {
    const m = new THREE.Mesh(benchGeo, mats.wood);
    placeOnGlobe(m, lat, lon, heading);
    props.register('bench', 1500, 'PARK BENCH', 1.1, m);
  };

  const spawnDumpster = (lat: number, lon: number, heading = 0) => {
    const proxy = new THREE.Group();
    const fallback = new THREE.Mesh(dumpsterGeo, mats.dumpster);
    proxy.add(fallback);
    placeOnGlobe(proxy, lat, lon, heading);
    ctx.instancedSlots.dumpster.push({ proxy, fallback });
    props.register('dumpster', 2800, 'DUMPSTER LAUNCHED!', 1.35, proxy);
  };

  const stFrameGeo = mergePaintedBoxes([
    { geo: new THREE.CylinderGeometry(0.14, 0.18, 6.2, 8).translate(0, 3.1, 0), color: 0x626a75 },
    { geo: new THREE.BoxGeometry(0.18, 0.18, 2.0).translate(0, 6.1, -0.9), color: 0x626a75 },
  ]);
  const stLampGeo = new THREE.BoxGeometry(0.45, 0.16, 0.75);
  const spawnStreetlight = (lat: number, lon: number, heading = 0) => {
    const proxy = new THREE.Group();
    const fallback = new THREE.Group();
    const frame = new THREE.Mesh(stFrameGeo, mats.vertexProps);
    const lamp = new THREE.Mesh(stLampGeo, mats.streetlampGlow);
    lamp.position.set(0, 6.0, -1.7);
    fallback.add(frame, lamp);
    proxy.add(fallback);
    placeOnGlobe(proxy, lat, lon, heading);
    ctx.streetlampPositions.push(proxy.position.clone());
    ctx.instancedSlots.streetlight.push({ proxy, fallback });
    props.register('streetlight', 3200, 'STREETLIGHT DOWN!', 0.9, proxy);
  };

  const stallMergedGeo = mergePaintedBoxes([
    { geo: new THREE.BoxGeometry(2.6, 1.0, 1.3).translate(0, 0.5, 0), color: 0x7c5332 },
    { geo: new THREE.BoxGeometry(2.8, 0.18, 1.6).translate(0, 2.4, 0), color: 0xd92525 },
    { geo: new THREE.CylinderGeometry(0.06, 0.06, 2.4, 6).translate(-1.2, 1.2, 0), color: 0x626a75 },
    { geo: new THREE.CylinderGeometry(0.06, 0.06, 2.4, 6).translate(1.2, 1.2, 0), color: 0x626a75 },
  ]);
  const spawnMarketStall = (lat: number, lon: number, heading = 0) => {
    const m = new THREE.Mesh(stallMergedGeo, mats.vertexProps);
    placeOnGlobe(m, lat, lon, heading);
    props.register('stall', 4000, 'FARMERS MARKET STALL!', 1.5, m);
  };

  const pumpBodyGeo = new THREE.BoxGeometry(1.15, 2.25, 0.85);
  const pumpScreenGeo = new THREE.BoxGeometry(0.85, 0.55, 0.9);
  const spawnGasPump = (lat: number, lon: number, heading = 0, partOfCanopy = false) => {
    const proxy = new THREE.Group();
    const fallback = new THREE.Group();
    const body = new THREE.Mesh(pumpBodyGeo, mats.gasRed);
    body.position.y = 1.12;
    const screen = new THREE.Mesh(pumpScreenGeo, mats.glowWhite);
    screen.position.y = 1.55;
    fallback.add(body, screen);
    proxy.add(fallback);
    placeOnGlobe(proxy, lat, lon, heading);
    ctx.gasPumpSlots.push({ proxy, fallback });
    if (partOfCanopy) {
      ctx.stationCanopyPumps.push(proxy.position.clone());
    }
    props.register('gaspump', 25000, 'GAS PUMP OBLITERATED!', 1.3, proxy);
  };

  const spawnParkedCar = (lat: number, lon: number, heading: number, colorIdx: number) => {
    const group = buildMergedParkedCarGroup(ctx.vehicleKit, colorIdx, colorIdx + 1);
    placeOnGlobe(group, lat, lon, heading);
    props.register('dumpster', 4500, 'PARKED CAR TOSSED!', 1.85, group);
  };

  const busFrameGeo = mergePaintedBoxes([
    { geo: new THREE.BoxGeometry(3.8, 0.18, 1.8).translate(0, 2.65, 0), color: 0x626a75 },
    { geo: new THREE.BoxGeometry(2.6, 0.45, 0.6).translate(0, 0.45, -0.2), color: 0x7c5332 },
    { geo: new THREE.CylinderGeometry(0.08, 0.08, 2.65, 6).translate(-1.7, 1.32, -0.8), color: 0x626a75 },
    { geo: new THREE.CylinderGeometry(0.08, 0.08, 2.65, 6).translate(1.7, 1.32, -0.8), color: 0x626a75 },
  ]);
  const busBackGeo = new THREE.BoxGeometry(3.6, 2.4, 0.12);
  const spawnBusStop = (lat: number, lon: number, heading: number) => {
    const g = new THREE.Group();
    const frame = new THREE.Mesh(busFrameGeo, mats.vertexProps);
    const back = new THREE.Mesh(busBackGeo, mats.glassShelter);
    back.position.set(0, 1.35, -0.8);
    g.add(frame, back);
    placeOnGlobe(g, lat, lon, heading);
    props.register('stall', 3800, 'BUS SHELTER SMASHED!', 1.65, g);
  };

  const billboardLegsGeo = mergeGeometries(
    [
      new THREE.CylinderGeometry(0.20, 0.26, 6.8, 8).translate(-3.1, 3.4, 0).toNonIndexed(),
      new THREE.CylinderGeometry(0.20, 0.26, 6.8, 8).translate(3.1, 3.4, 0).toNonIndexed(),
    ],
    false,
  )!;
  const spawnBillboard = (
    lat: number,
    lon: number,
    heading: number,
    bg: string,
    border: string,
    l1: string,
    l2: string,
  ) => {
    if (ctx.isHarborWater(lat, lon) || !isOrientedFootprintClearOfRoads(lat, lon, heading, 3.6, 0.7, 1.5)) {
      return;
    }
    const g = new THREE.Group();
    const pivot = new THREE.Group();
    const legs = new THREE.Mesh(billboardLegsGeo, mats.metal);
    const tex = makeSignTexture(bg, border, l1, l2, '#f8fafc');
    const boardMat = new THREE.MeshStandardMaterial({
      map: tex,
      emissive: 0xffffff,
      emissiveMap: tex,
      emissiveIntensity: 0.14,
      roughness: 0.72,
    });
    const board = new THREE.Mesh(new THREE.BoxGeometry(10.0, 3.7, 0.45), [
      mats.metal,
      mats.metal,
      mats.metal,
      mats.metal,
      boardMat,
      boardMat,
    ]);
    board.position.y = 8.4;
    pivot.add(legs, board);
    g.add(pivot);
    placeOnGlobe(g, lat, lon, heading, 0, true);
    const bbId = ctx.billboardRigs.length;
    const { collider, rapierCollider } = ctx.addStaticBoxCollider(
      lat,
      lon,
      heading,
      3.3,
      5.1,
      0.55,
      'billboard',
      10.2,
      bbId,
    );
    const bbMat4 = surfaceTransformMatrix(lat, lon, heading, 0);
    const bbRight = new THREE.Vector3().setFromMatrixColumn(bbMat4, 0).normalize();
    const bbFwd = new THREE.Vector3().setFromMatrixColumn(bbMat4, 2).negate().normalize();
    ctx.billboardRigs.push({
      id: bbId,
      root: g,
      pivot,
      pos: surfacePoint(lat, lon, 0),
      right: bbRight,
      forward: bbFwd,
      fallDir: bbFwd.clone(),
      fallSign: 1,
      collider,
      rapierCollider,
      rampCooldown: 0,
    });
  };

  return {
    spawnCone,
    spawnMailbox,
    spawnHydrant,
    spawnBench,
    spawnDumpster,
    spawnStreetlight,
    spawnMarketStall,
    spawnGasPump,
    spawnParkedCar,
    spawnBusStop,
    spawnBillboard,
  };
}

export function populateConstructionZone(ctx: DistrictContext): void {
  const beaconGeo = new THREE.SphereGeometry(0.28, 10, 8);
  for (let i = 0; i < 6; i++) {
    const lon = -1.40 + i * 0.036;
    const lat = 0.068;
    const barr = new THREE.Group();
    const board = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.65, 0.25), ctx.mats.cone);
    board.position.y = 0.95;
    for (const lx of [-1.1, 1.1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.9, 0.22), ctx.mats.metal);
      leg.position.set(lx, 0.45, 0);
      barr.add(leg);
    }
    const bMat = new THREE.MeshStandardMaterial({
      color: 0xffb300,
      emissive: 0xff9500,
      emissiveIntensity: 3.5,
    });
    ctx.flashingBeacons.push(bMat);
    const beacon = new THREE.Mesh(beaconGeo, bMat);
    beacon.position.y = 1.48;
    barr.add(board, beacon);
    ctx.placeOnGlobe(barr, lat, lon, 0);
    ctx.props.register('cone', 900, 'CONSTRUCTION BARRICADE!', 1.25, barr);
  }
}

export function populateParkedCarsAndGlobalRing(
  ctx: DistrictContext,
  spawners: RoadsidePropSpawners,
): void {
  for (let i = 0; i < 12; i++) {
    const lon = -2.8 + i * 0.48;
    if (Math.abs(lon) < 0.16) continue;
    const side = i % 2 === 0 ? 1 : -1;
    const lat = side * 0.088;
    ctx.spawnPropIfRoadClear(lat, lon, 1.0, () => spawners.spawnParkedCar(lat, lon, Math.PI / 2, i));
  }

  for (let i = 0; i < 36; i++) {
    const lon = (i / 36) * Math.PI * 2 - Math.PI;
    if (Math.abs(lon) < 0.08) continue;
    const side = i % 2 === 0 ? 1 : -1;
    if (!ctx.isNearRoundabout(side * 0.072, lon) && !ctx.isHarborWater(side * 0.072, lon)) {
      const cu = surfacePoint(side * 0.072, lon, 0).normalize();
      if (!sampleRoadAtUnit(cu.x, cu.y, cu.z).onRoad) spawners.spawnCone(side * 0.072, lon);
    }
    if (i % 3 === 0) ctx.spawnPropIfRoadClear(side * 0.098, lon + 0.03, 0.8, () => spawners.spawnMailbox(side * 0.098, lon + 0.03));
    if (i % 4 === 0) ctx.spawnPropIfRoadClear(-side * 0.102, lon, 0.8, () => spawners.spawnStreetlight(-side * 0.102, lon, side > 0 ? Math.PI : 0));
    if (i % 6 === 0) ctx.spawnPropIfRoadClear(side * 0.096, lon - 0.02, 0.8, () => spawners.spawnHydrant(side * 0.096, lon - 0.02));
  }
}

export function populateUtilityPoles(ctx: DistrictContext): UtilityPoleController {
  let utilityPoles: UtilityPoleController = {
    update: () => {},
    triggerBlast: () => 0,
    reset: () => {},
    getNearestIntactPosition: () => null,
  };

  const poleGeo = mergePaintedBoxes([
    { geo: new THREE.CylinderGeometry(0.14, 0.20, 8.6, 6).translate(0, 4.3, 0), color: 0x5f422b },
    { geo: new THREE.BoxGeometry(2.8, 0.20, 0.20).translate(0, 7.75, 0), color: 0x4f3623 },
    { geo: new THREE.BoxGeometry(1.9, 0.16, 0.16).translate(0, 6.75, 0), color: 0x4f3623 },
    { geo: new THREE.CylinderGeometry(0.08, 0.10, 0.24, 6).translate(-1.15, 7.95, 0), color: 0xd0dce3 },
    { geo: new THREE.CylinderGeometry(0.08, 0.10, 0.24, 6).translate(1.15, 7.95, 0), color: 0xd0dce3 },
    { geo: new THREE.CylinderGeometry(0.08, 0.10, 0.24, 6).translate(-0.72, 6.94, 0), color: 0xd0dce3 },
    { geo: new THREE.CylinderGeometry(0.08, 0.10, 0.24, 6).translate(0.72, 6.94, 0), color: 0xd0dce3 },
  ]);
  const poleMatrices: THREE.Matrix4[] = [];
  const polePositions: THREE.Vector3[] = [];
  const addPoleIfClear = (lat: number, lon: number, heading: number): void => {
    if (poleMatrices.length >= 44) return;
    if (isNearRoad(lat, lon, 2.0) || ctx.isNearRoundabout(lat, lon, 2.6) || ctx.isHarborWater(lat, lon)) return;
    const wp = surfacePoint(lat, lon, 0);
    for (const prev of polePositions) {
      if (prev.distanceToSquared(wp) < 12 * 12) return;
    }
    polePositions.push(wp);
    poleMatrices.push(surfaceTransformMatrix(lat, lon, heading, 0));
  };

  for (let i = 0; i < 24; i++) {
    const lon = (i / 24) * Math.PI * 2 - Math.PI;
    if (Math.abs(lon) < 0.14) continue;
    const side = i % 2 === 0 ? 1 : -1;
    addPoleIfClear(side * 0.108, lon, Math.PI / 2);
  }
  for (let i = 0; i < 14; i++) {
    const ang = (i / 14) * Math.PI * 2 + 0.22;
    const { p, fwd, right } = ctx.sampleBeltwayFrame(0, ang);
    const u = ctx.offsetUnit(p, right, (i % 2 === 0 ? 1 : -1) * 9.8);
    const { lat, lon } = unitToLatLon(u);
    addPoleIfClear(lat, lon, Math.atan2(fwd.x, fwd.z));
  }
  for (let i = 0; i < 14; i++) {
    const ang = (i / 14) * Math.PI * 2 + 0.18;
    const { p, fwd, right } = ctx.sampleBeltwayFrame(1, ang);
    const u = ctx.offsetUnit(p, right, (i % 2 === 0 ? -1 : 1) * 9.8);
    const { lat, lon } = unitToLatLon(u);
    addPoleIfClear(lat, lon, Math.atan2(fwd.x, fwd.z));
  }

  if (poleMatrices.length > 0) {
    const poleMesh = new THREE.InstancedMesh(poleGeo, ctx.mats.vertexProps, poleMatrices.length);
    poleMesh.name = 'Instanced_UtilityPoles';
    poleMesh.castShadow = false;
    poleMesh.receiveShadow = false;
    poleMesh.frustumCulled = false;
    for (let i = 0; i < poleMatrices.length; i++) {
      poleMesh.setMatrixAt(i, poleMatrices[i]);
    }
    poleMesh.instanceMatrix.needsUpdate = true;
    ctx.scene.add(poleMesh);
    ctx.reflectHiddenMeshes.push(poleMesh);

    const poleStates = polePositions.map((pos, idx) => ({
      pos,
      up: pos.clone().normalize(),
      restMatrix: poleMatrices[idx].clone(),
      snapped: false,
      respawnTimer: 0,
    }));
    const poleHitSq = (2.6 + 0.95) * (2.6 + 0.95);
    const poleRespawnDistSq = 75 * 75;

    utilityPoles = {
      update: (dt, truckPos, truckVel, truckAlt, onSnap) => {
        const speedSq = truckVel.lengthSq();
        let dirty = false;
        for (let i = 0; i < poleStates.length; i++) {
          const st = poleStates[i];
          if (!st.snapped) {
            if (truckAlt < 6.5 && speedSq > 4.5 * 4.5 && st.pos.distanceToSquared(truckPos) < poleHitSq) {
              st.snapped = true;
              st.respawnTimer = 0;
              poleMesh.setMatrixAt(i, ctx.zeroScaleMat);
              dirty = true;
              onSnap({
                pos: st.pos.clone(),
                up: st.up.clone(),
                dollars: 3600,
                label: 'POWER POLE SNAPPED!',
              });
            }
          } else {
            st.respawnTimer += dt;
            if (st.respawnTimer > 20.0 && st.pos.distanceToSquared(truckPos) > poleRespawnDistSq) {
              st.snapped = false;
              st.respawnTimer = 0;
              poleMesh.setMatrixAt(i, st.restMatrix);
              dirty = true;
            }
          }
        }
        if (dirty) poleMesh.instanceMatrix.needsUpdate = true;
      },
      triggerBlast: (origin, radius, onSnap) => {
        const rSq = radius * radius;
        let count = 0;
        let dirty = false;
        for (let i = 0; i < poleStates.length; i++) {
          const st = poleStates[i];
          if (st.snapped) continue;
          if (st.pos.distanceToSquared(origin) > rSq) continue;
          st.snapped = true;
          st.respawnTimer = 0;
          poleMesh.setMatrixAt(i, ctx.zeroScaleMat);
          dirty = true;
          count++;
          onSnap({
            pos: st.pos.clone(),
            up: st.up.clone(),
            dollars: 3600,
            label: 'POWER POLE SNAPPED!',
          });
        }
        if (dirty) poleMesh.instanceMatrix.needsUpdate = true;
        return count;
      },
      reset: () => {
        for (let i = 0; i < poleStates.length; i++) {
          poleStates[i].snapped = false;
          poleStates[i].respawnTimer = 0;
          poleMesh.setMatrixAt(i, poleStates[i].restMatrix);
        }
        poleMesh.instanceMatrix.needsUpdate = true;
      },
      getNearestIntactPosition: (origin) => {
        let best: THREE.Vector3 | null = null;
        let bestDSq = Infinity;
        for (const st of poleStates) {
          if (st.snapped) continue;
          const dSq = st.pos.distanceToSquared(origin);
          if (dSq < bestDSq) {
            bestDSq = dSq;
            best = st.pos.clone();
          }
        }
        return best;
      },
    };
  }

  return utilityPoles;
}
