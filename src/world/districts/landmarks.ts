import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PLANET_RADIUS, surfaceBasis, surfacePoint, surfaceTransformMatrix } from '../PlanetMath';
import { isNearRoad, isOrientedFootprintClearOfRoads } from '../RoadNetwork';
import type { BuildingCollider, BuildingStyle } from '../BuildingArchitect';
import {
  makeSignTexture,
  mergePaintedBoxes,
  unitToLatLon,
  type DistrictContext,
} from './shared';
import type { RoadsidePropSpawners } from './roadsideProps';

export function populateGasStationAndBillboards(
  ctx: DistrictContext,
  spawners: RoadsidePropSpawners,
): void {
  const gasLon = 0.62;
  ctx.canopyPos.copy(surfacePoint(0.14, gasLon, 0));
  const canopyMat4 = surfaceTransformMatrix(0.14, gasLon, 0, 0);
  ctx.canopyRight.setFromMatrixColumn(canopyMat4, 0).normalize();
  ctx.canopyForward.setFromMatrixColumn(canopyMat4, 2).negate().normalize();
  {
    const g = new THREE.Group();
    const fallback = new THREE.Group();
    const fbRestRoofY = 6.2;
    const fbRoofPivot = new THREE.Group();
    fbRoofPivot.position.set(0, fbRestRoofY, 0);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(15.4, 1.45, 9.8), ctx.mats.gasRed);
    roof.castShadow = true;
    const underglow = new THREE.Mesh(new THREE.BoxGeometry(14.4, 0.15, 8.8), ctx.mats.glowWhite);
    underglow.position.y = -0.75;
    fbRoofPivot.add(roof, underglow);
    fallback.add(fbRoofPivot);
    for (const px of [-5.8, 5.8]) {
      for (const pz of [-3.2, 3.2]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 5.6, 10), ctx.mats.concrete);
        col.position.set(px, 2.8, pz);
        col.castShadow = true;
        fallback.add(col);
      }
    }
    g.add(fallback);
    ctx.placeOnGlobe(g, 0.14, gasLon, 0, 0, true);
    ctx.canopyAnchorGroup = g;
    ctx.canopyFallback = fallback;
    ctx.canopyRig = {
      root: fallback,
      roofPivot: fbRoofPivot,
      restRoofY: fbRestRoofY,
      pumpPositions: ctx.stationCanopyPumps,
      pos: ctx.canopyPos,
      right: ctx.canopyRight,
      forward: ctx.canopyForward,
      rampCooldown: 0,
    };

    const signTex = makeSignTexture('#7f1d1d', '#facc15', 'OPE! & GO', 'GAS $2.99 · SORRY!', '#ffffff');
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      emissive: 0xffffff,
      emissiveMap: signTex,
      emissiveIntensity: 0.16,
      roughness: 0.68,
    });
    const sign = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.35, 11.5, 10), ctx.mats.metal);
    pole.position.y = 5.75;
    const board = new THREE.Mesh(new THREE.BoxGeometry(6.2, 2.8, 0.6), signMat);
    board.position.y = 10.6;
    sign.add(pole, board);
    ctx.placeOnGlobe(sign, 0.11, gasLon - 0.10, 0.25, 0, false);
    ctx.props.register('sign', 2400, 'GAS SIGN TOPPLED!', 1.5, sign);

    for (const lonOff of [-0.038, -0.013, 0.013, 0.038]) {
      spawners.spawnGasPump(0.14, gasLon + lonOff, 0, true);
    }
    ctx.trySpawnBuilding(0.25, gasLon, 0, 14, 5.5, 8, 'commercial');

    const dinerSlot = ctx.trySpawnBuilding(-0.20, gasLon - 0.04, 0, 13.5, 5.2, 7.2, 'slate');
    if (dinerSlot) {
      const dinerSignTex = makeSignTexture('#111827', '#ef4444', 'MEAT & APOLOGIZE', '24HR PIE & HOT REGRET', '#fef08a');
      const dinerSignMat = new THREE.MeshStandardMaterial({
        map: dinerSignTex,
        emissive: 0xffffff,
        emissiveMap: dinerSignTex,
        emissiveIntensity: 0.22,
        roughness: 0.62,
      });
      const dSign = new THREE.Mesh(new THREE.BoxGeometry(8.2, 2.6, 0.5), dinerSignMat);
      ctx.placeOnGlobe(dSign, dinerSlot.lat, dinerSlot.lon, 0, 6.8, true);
      for (let p = -1; p <= 1; p++) {
        const sLat = dinerSlot.lat + 0.075;
        const sLon = dinerSlot.lon + p * 0.045;
        ctx.spawnPropIfRoadClear(sLat, sLon, 1.0, () => spawners.spawnMarketStall(sLat, sLon, 0));
      }
    }

    for (let i = -1; i <= 1; i++) {
      const pLat = -0.14;
      const pLon = -1.8 + i * 0.032;
      ctx.spawnPropIfRoadClear(pLat, pLon, 1.0, () => spawners.spawnGasPump(pLat, pLon, 0));
    }
    ctx.trySpawnBuilding(-0.26, -1.8, 0, 12, 5.2, 7.5, 'brick');
  }

  spawners.spawnBillboard(0.135, 0.26, Math.PI, '#1e3a5f', '#39ff14', "HONK IF YOU'RE SORRRY", 'THIS RIG DEFINITELY IS');
  spawners.spawnBillboard(-0.14, 1.15, 0, '#7f1d1d', '#facc15', 'TIRE BARN & REMORSE', 'FREE SPARK CHECK AHEAD');
  spawners.spawnBillboard(0.14, -1.15, Math.PI, '#14532d', '#fbbf24', 'WHOOPSIE DAISY FLORIST', 'FOR SMASHED MAILBOXES');
  spawners.spawnBillboard(-0.14, 2.45, 0, '#312e81', '#93c5fd', 'MY OTHER SEMI IS POLITE', 'COUNTY LINE · WATCH SHINS');
  spawners.spawnBillboard(0.14, -2.25, Math.PI, '#581c87', '#f9a8d4', 'BUMPER-TO-MOLAR DENTAL', 'CROWNED IN 5 MINUTES');
}

export function populateDowntownAndWaterTower(
  ctx: DistrictContext,
  spawners: RoadsidePropSpawners,
): void {
  const dtStyles: BuildingStyle[] = ['brick', 'commercial', 'slate', 'brick'];
  for (let i = 0; i < 12; i++) {
    const lon = 1.45 + i * 0.115;
    const side = i % 2 === 0 ? 1 : -1;
    const lat = side * (0.165 + (i % 3) * 0.02);
    const w = 7.5 + (i % 3) * 2.5;
    const h = 9.0 + (i % 4) * 4.5;
    const d = 7.0 + (i % 2) * 2.0;
    ctx.trySpawnBuilding(lat, lon, 0, w, h, d, dtStyles[i % dtStyles.length], 40);
    ctx.spawnPropIfRoadClear(side * 0.105, lon - 0.025, 1.0, () => spawners.spawnHydrant(side * 0.105, lon - 0.025));
    ctx.spawnPropIfRoadClear(side * 0.102, lon + 0.025, 1.0, () => spawners.spawnStreetlight(side * 0.102, lon + 0.025, side > 0 ? 0 : Math.PI));
    ctx.spawnPropIfRoadClear(side * 0.112, lon, 1.0, () => spawners.spawnBench(side * 0.112, lon, 0));
    if (i % 2 === 0) ctx.spawnPropIfRoadClear(-side * 0.108, lon + 0.01, 1.0, () => spawners.spawnMarketStall(-side * 0.108, lon + 0.01, 0));
    if (i % 3 === 0) ctx.spawnPropIfRoadClear(side * 0.118, lon - 0.045, 1.2, () => spawners.spawnDumpster(side * 0.118, lon - 0.045, 0.3));
    if (i % 4 === 1) ctx.spawnPropIfRoadClear(-side * 0.106, lon - 0.03, 1.2, () => spawners.spawnBusStop(-side * 0.106, lon - 0.03, side > 0 ? 0 : Math.PI));
  }

  const storefrontMarquees: Array<[number, number, string, string, string, string]> = [
    [1, 1.45, '#7c2d12', '#fde68a', 'SORRY NOT SORRY BAKERY', 'CRUSHED CROISSANTS DAILY'],
    [-1, 1.68, '#1e3a8a', '#bae6fd', 'BUMPER 2 BUMPER BOOKS', 'NOW WITH DRIVE-THRU'],
    [1, 2.14, '#064e3b', '#6ee7b7', 'EXCUSE ME ESPRESSO', 'PARDON OUR STEAM'],
    [-1, 2.48, '#4a044e', '#f5d0fe', 'THE POLITE PAWN SHOP', 'WE BUY LOOSE HUBCAPS'],
  ];
  for (const [side, lon, bg, border, l1, l2] of storefrontMarquees) {
    const mLat = side * 0.132;
    const mHead = side > 0 ? Math.PI : 0;
    if (isNearRoad(mLat, lon, 1.2) || ctx.isHarborWater(mLat, lon)) continue;
    const mTex = makeSignTexture(bg, border, l1, l2, '#f8fafc');
    const mMat = new THREE.MeshStandardMaterial({
      map: mTex,
      emissive: 0xffffff,
      emissiveMap: mTex,
      emissiveIntensity: 0.14,
      roughness: 0.68,
    });
    const marquee = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.85, 0.35), mMat);
    ctx.placeOnGlobe(marquee, mLat, lon, mHead, 5.2, true);
  }

  const dtBackRow: Array<[number, number, number, number, number, BuildingStyle]> = [
    [0.33, 1.52, 11.5, 16.5, 8.2, 'brick'],
    [-0.33, 1.66, 12.2, 19.0, 8.8, 'commercial'],
    [-0.34, 1.44, 10.6, 14.5, 7.6, 'slate'],
    [-0.34, 1.92, 11.4, 21.0, 8.6, 'brick'],
    [0.33, 2.46, 12.0, 17.5, 8.4, 'commercial'],
    [0.34, 2.74, 10.8, 13.5, 7.8, 'slate'],
  ];
  for (const [lat, lon, w, h, d, style] of dtBackRow) {
    ctx.trySpawnBuilding(lat, lon, 0, w, h, d, style, 40);
  }

  const wtSlot = ctx.findClearPlacement(0.32, 2.15, 0, 3.2, 3.2, 2.2, 44, true);
  if (wtSlot) {
    const wt = new THREE.Group();
    const fallAxisGroup = new THREE.Group();
    const pivot = new THREE.Group();

    const legGeo = new THREE.CylinderGeometry(0.28, 0.38, 13.5, 6);
    for (const [lx, lz] of [[-2.4, -2.4], [2.4, -2.4], [-2.4, 2.4], [2.4, 2.4]]) {
      const leg = new THREE.Mesh(legGeo, ctx.mats.steelLight);
      leg.position.set(lx, 6.75, lz);
      leg.castShadow = false;
      pivot.add(leg);
    }
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 5.2, 16), ctx.mats.steelLight);
    tank.position.y = 15.2;
    tank.castShadow = true;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(4.5, 2.8, 16), ctx.mats.bridgeRed);
    roof.position.y = 19.2;
    const wtTex = makeSignTexture('#1e293b', '#facc15', 'SMALL EARTH, WA', 'POP. 45 (SCATTERING)', '#ffffff');
    const wtMat = new THREE.MeshStandardMaterial({
      map: wtTex,
      emissive: 0xffffff,
      emissiveMap: wtTex,
      emissiveIntensity: 0.12,
      roughness: 0.72,
    });
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(6.8, 2.4, 0.3), wtMat);
    plaque.position.set(0, 15.2, 4.25);
    const plaqueBack = plaque.clone();
    plaqueBack.position.set(0, 15.2, -4.25);
    plaqueBack.rotation.y = Math.PI;
    pivot.add(tank, roof, plaque, plaqueBack);
    fallAxisGroup.add(pivot);

    const floodMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const floodRing = new THREE.Mesh(new THREE.RingGeometry(0.65, 1.0, 28), floodMat);
    floodRing.rotation.x = -Math.PI / 2;
    floodRing.position.y = 0.16;
    floodRing.visible = false;
    floodRing.castShadow = false;

    const puddleMat = new THREE.MeshBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    const puddleMesh = new THREE.Mesh(new THREE.CircleGeometry(10.5, 22), puddleMat);
    puddleMesh.rotation.x = -Math.PI / 2;
    puddleMesh.position.y = 0.08;
    puddleMesh.visible = false;
    puddleMesh.castShadow = false;

    wt.add(fallAxisGroup, floodRing, puddleMesh);
    ctx.placeOnGlobe(wt, wtSlot.lat, wtSlot.lon, 0, 0, true);
    const { collider, rapierCollider } = ctx.addStaticBoxCollider(
      wtSlot.lat,
      wtSlot.lon,
      0,
      2.75,
      4.0,
      2.75,
      'water_tower',
      20.0,
    );
    const wtPos = surfacePoint(wtSlot.lat, wtSlot.lon, 0);
    const wtMat4 = surfaceTransformMatrix(wtSlot.lat, wtSlot.lon, 0, 0);
    const wtRight = new THREE.Vector3().setFromMatrixColumn(wtMat4, 0).normalize();
    const wtFwd = new THREE.Vector3().setFromMatrixColumn(wtMat4, 2).negate().normalize();
    ctx.waterTowerRig = {
      root: wt,
      fallAxisGroup,
      pivot,
      floodRing,
      floodMat,
      puddleMesh,
      pos: wtPos,
      right: wtRight,
      forward: wtFwd,
      collider,
      rapierCollider,
      fallDir: wtFwd.clone(),
      rampCooldown: 0,
    };
  }
}

export function populateSuspensionBridge(ctx: DistrictContext): void {
  const br = new THREE.Group();
  for (const px of [-12.5, 12.5]) {
    const towerL = new THREE.Mesh(new THREE.BoxGeometry(1.6, 20, 1.8), ctx.mats.bridgeRed);
    towerL.position.set(px, 10, -3.2);
    const towerR = new THREE.Mesh(new THREE.BoxGeometry(1.6, 20, 1.8), ctx.mats.bridgeRed);
    towerR.position.set(px, 10, 3.2);
    const crossTop = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.6, 7.6), ctx.mats.bridgeRed);
    crossTop.position.set(px, 18.2, 0);
    const crossMid = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 7.6), ctx.mats.bridgeRed);
    crossMid.position.set(px, 11.4, 0);
    br.add(towerL, towerR, crossTop, crossMid);
  }
  const gantryRestY = 9.2;
  const gantryPivot = new THREE.Group();
  gantryPivot.position.set(0, gantryRestY, 0);
  const span = new THREE.Mesh(new THREE.BoxGeometry(27.0, 1.3, 6.8), ctx.mats.concrete);
  span.position.y = 0;
  span.castShadow = true;
  const bridgeTex = makeSignTexture('#14532d', '#f8fafc', 'EXIT 04: BIG OPE BRIDGE', 'KEEP RIGHT · NO BARE RIMS', '#ffffff');
  const bridgeSignMat = new THREE.MeshStandardMaterial({
    map: bridgeTex,
    emissive: 0xffffff,
    emissiveMap: bridgeTex,
    emissiveIntensity: 0.12,
    roughness: 0.72,
  });
  const hwySign = new THREE.Mesh(new THREE.BoxGeometry(8.6, 2.6, 0.3), bridgeSignMat);
  hwySign.position.set(0, 1.4, 3.55);
  const hwySignBack = hwySign.clone();
  hwySignBack.position.set(0, 1.4, -3.55);
  hwySignBack.rotation.y = Math.PI;
  gantryPivot.add(span, hwySign, hwySignBack);
  br.add(gantryPivot);
  for (const cz of [-3.1, 3.1]) {
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 25.0, 8), ctx.mats.bridgeRed);
    cable.rotation.z = Math.PI / 2;
    cable.position.set(0, 16.5, cz);
    br.add(cable);
  }
  ctx.placeOnGlobe(br, 0, -0.78, Math.PI / 2, 0, true);
  const brMat = surfaceTransformMatrix(0, -0.78, Math.PI / 2, 0);
  const brRight = new THREE.Vector3().setFromMatrixColumn(brMat, 0).normalize();
  const brFwd = new THREE.Vector3().setFromMatrixColumn(brMat, 2).negate().normalize();
  for (const [pierIdx, px] of [[-12.5], [12.5]].entries()) {
    const pierPos = surfacePoint(0, -0.78, 0).addScaledVector(brRight, px[0]).normalize().multiplyScalar(110 + 4.0);
    ctx.buildings.push({
      pos: pierPos,
      right: brRight.clone(),
      forward: brFwd.clone(),
      hx: 1.2,
      hz: 4.1,
      radius: 4.4,
      height: 9.0,
      landmarkKind: 'bridge_pier',
      landmarkId: pierIdx,
    });
  }
  ctx.bridgeGantryRig = {
    root: br,
    gantryPivot,
    restY: gantryRestY,
    pos: surfacePoint(0, -0.78, 0),
    right: brRight,
    forward: brFwd,
    rampDir: brFwd.clone(),
    tiltSign: 1,
    rampCooldown: 0,
    hazardCooldown: 0,
  };
}

export function populateSuburbanNeighborhoods(
  ctx: DistrictContext,
  spawners: RoadsidePropSpawners,
): void {
  for (let i = 0; i < 8; i++) {
    const lat = 0.42 + i * 0.12;
    const side = i % 2 === 0 ? 1 : -1;
    const lon = side * 0.22;
    ctx.trySpawnBuilding(lat, lon, 0.2, 6.8, 4.6, 6.4, 'house', 44);
    ctx.spawnPropIfRoadClear(lat, side * 0.115, 1.0, () => spawners.spawnMailbox(lat, side * 0.115, 0));
    ctx.spawnPropIfRoadClear(lat + 0.04, side * 0.115, 1.0, () => spawners.spawnMailbox(lat + 0.04, side * 0.115, 0));
    if (i % 2 === 0) ctx.spawnPropIfRoadClear(lat + 0.02, -side * 0.11, 1.0, () => spawners.spawnHydrant(lat + 0.02, -side * 0.11));
  }

  const suburbanPockets: Array<[number, number, number, number, number]> = [
    [0.50, 0.44, 0.45, 7.0, 4.6],
    [0.64, 0.44, -0.35, 6.8, 4.9],
    [0.70, -0.44, 0.28, 7.2, 4.7],
    [0.98, 0.46, 0.62, 6.6, 4.5],
    [-0.40, 0.42, -0.25, 7.0, 4.8],
    [-0.52, 0.56, 0.38, 6.8, 4.5],
    [-0.38, 0.72, -0.40, 7.1, 4.9],
    [-0.52, 0.86, 0.22, 6.7, 4.6],
  ];
  for (let i = 0; i < suburbanPockets.length; i++) {
    const [lat, lon, heading, w, h] = suburbanPockets[i];
    const placed = ctx.trySpawnBuilding(lat, lon, heading, w, h, 6.2, 'house', 40);
    if (!placed) continue;
    const mbLat = placed.lat + (placed.lat > 0 ? -0.04 : 0.04);
    const mbLon = placed.lon + (i % 2 === 0 ? -0.05 : 0.05);
    ctx.spawnPropIfRoadClear(mbLat, mbLon, 1.2, () => spawners.spawnMailbox(mbLat, mbLon, heading));
    if (i % 2 === 0) {
      const carLat = placed.lat + (placed.lat > 0 ? -0.058 : 0.058);
      ctx.spawnPropIfRoadClear(carLat, placed.lon + 0.03, 1.6, () => spawners.spawnParkedCar(carLat, placed.lon + 0.03, heading + 1.1, i + 4));
    }
    if (i % 3 === 0) {
      const hydLat = placed.lat + (placed.lat > 0 ? -0.05 : 0.05);
      ctx.spawnPropIfRoadClear(hydLat, placed.lon - 0.045, 1.2, () => spawners.spawnHydrant(hydLat, placed.lon - 0.045));
    }
    if (i === 1 || i === 5) {
      const slLat = placed.lat + (placed.lat > 0 ? -0.065 : 0.065);
      ctx.spawnPropIfRoadClear(slLat, placed.lon - 0.06, 1.2, () => spawners.spawnStreetlight(slLat, placed.lon - 0.06, heading));
    }
  }
}

export function populateHarborDistrict(
  ctx: DistrictContext,
  spawners: RoadsidePropSpawners,
): void {
  const harborBuildings: Array<[number, number, number, number, number, number, BuildingStyle]> = [
    [-0.51, -0.71, -0.45, 10.6, 5.4, 6.8, 'slate'],
    [-0.64, -0.72, -1.35, 13.0, 6.2, 7.6, 'slate'],
    [-0.79, -0.80, -2.10, 9.8, 5.0, 6.6, 'brick'],
    [-0.87, -1.04, 0.08, 11.4, 5.6, 6.8, 'commercial'],
    [-0.79, -1.27, 0.72, 10.2, 5.2, 6.6, 'slate'],
    [-0.66, -1.35, 1.52, 9.6, 4.9, 6.2, 'brick'],
  ];
  let mainCannerySlot: { lat: number; lon: number } | null = null;
  for (let i = 0; i < harborBuildings.length; i++) {
    const [lat, lon, heading, w, h, d, style] = harborBuildings[i];
    const slot = ctx.trySpawnBuilding(lat, lon, heading, w, h, d, style, 36);
    if (i === 1 && slot) mainCannerySlot = slot;
  }

  if (mainCannerySlot) {
    const codTex = makeSignTexture('#0c4a6e', '#fbbf24', 'COD & APOLOGIES', 'FRESH CATCH · REGRETS DAILY', '#f8fafc');
    const codMat = new THREE.MeshStandardMaterial({
      map: codTex,
      emissive: 0xffffff,
      emissiveMap: codTex,
      emissiveIntensity: 0.24,
      roughness: 0.60,
    });
    const codSign = new THREE.Mesh(new THREE.BoxGeometry(8.2, 2.35, 0.42), codMat);
    ctx.placeOnGlobe(codSign, mainCannerySlot.lat, mainCannerySlot.lon, -1.35, 7.6, true);
  }

  const wharfDeck = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.48, 6.2), ctx.mats.wood);
  wharfDeck.castShadow = false;
  wharfDeck.receiveShadow = true;
  ctx.placeOnGlobe(wharfDeck, -0.63, -0.80, -1.35, 0.16, true);

  const containerGeo = mergeGeometries(
    [
      new THREE.BoxGeometry(5.2, 2.45, 2.3).toNonIndexed(),
      new THREE.BoxGeometry(5.26, 2.25, 0.14).translate(0, 0, 1.13).toNonIndexed(),
      new THREE.BoxGeometry(5.26, 2.25, 0.14).translate(0, 0, -1.13).toNonIndexed(),
    ],
    false,
  );
  if (containerGeo) {
    const containerMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.68,
      metalness: 0.34,
    });
    const containerSpecs: Array<[number, number, number, number, number]> = [
      [-0.57, -0.70, -0.95, 1.22, 0x9a3412],
      [-0.57, -0.70, -0.92, 3.68, 0x0f766e],
      [-0.59, -0.66, -0.95, 1.22, 0xb45309],
      [-0.71, -0.74, -1.55, 1.22, 0x0f766e],
      [-0.71, -0.74, -1.52, 3.68, 0x7f1d1d],
      [-0.73, -0.71, -1.55, 1.22, 0x334155],
      [-0.84, -0.94, 0.18, 1.22, 0xb45309],
      [-0.84, -0.94, 0.20, 3.68, 0x1e3a5f],
      [-0.83, -1.14, -0.22, 1.22, 0x9a3412],
      [-0.74, -1.32, 1.05, 1.22, 0x0f766e],
      [-0.74, -1.32, 1.08, 3.68, 0xb45309],
      [-0.61, -1.38, 1.60, 1.22, 0x334155],
      [-0.52, -0.76, -0.45, 1.22, 0x7f1d1d],
      [-0.76, -0.86, -2.05, 1.22, 0x9a3412],
    ];
    const validContainers = containerSpecs.filter(
      ([lat, lon, heading]) =>
        !ctx.isHarborWater(lat, lon) &&
        isOrientedFootprintClearOfRoads(lat, lon, heading, 2.7, 1.25, 1.0),
    );
    if (validContainers.length > 0) {
      const contMesh = new THREE.InstancedMesh(containerGeo, containerMat, validContainers.length);
      contMesh.name = 'Instanced_ShippingContainers';
      contMesh.castShadow = false;
      contMesh.receiveShadow = true;
      contMesh.frustumCulled = false;
      for (let i = 0; i < validContainers.length; i++) {
        const [lat, lon, heading, alt, hex] = validContainers[i];
        contMesh.setMatrixAt(i, surfaceTransformMatrix(lat, lon, heading, alt));
        contMesh.setColorAt(i, new THREE.Color(hex));
      }
      contMesh.instanceMatrix.needsUpdate = true;
      if (contMesh.instanceColor) contMesh.instanceColor.needsUpdate = true;
      ctx.scene.add(contMesh);

      for (let i = 0; i < validContainers.length - 1; i++) {
        const bot = validContainers[i];
        const top = validContainers[i + 1];
        if (
          Math.abs(bot[0] - top[0]) < 1e-6 &&
          Math.abs(bot[1] - top[1]) < 1e-6 &&
          bot[3] < 2.0 &&
          top[3] > 3.0
        ) {
          const [lat, lon, heading] = bot;
          const stackIdx = ctx.containerStackRigs.length;
          const bottomRestMatrix = surfaceTransformMatrix(lat, lon, heading, bot[3]);
          const topRestMatrix = surfaceTransformMatrix(top[0], top[1], top[2], top[3]);
          const { collider, rapierCollider } = ctx.addStaticBoxCollider(
            lat,
            lon,
            heading,
            2.6,
            2.45,
            1.15,
            'container_stack',
            4.9,
            stackIdx,
          );
          const right = new THREE.Vector3().setFromMatrixColumn(bottomRestMatrix, 0).normalize();
          const forward = new THREE.Vector3().setFromMatrixColumn(bottomRestMatrix, 2).negate().normalize();
          ctx.containerStackRigs.push({
            id: stackIdx,
            mesh: contMesh,
            bottomIdx: i,
            topIdx: i + 1,
            bottomRestMatrix,
            topRestMatrix,
            lat,
            lon,
            heading,
            pos: surfacePoint(lat, lon, 0),
            right,
            forward,
            rampDir: right.clone(),
            tiltSign: 1,
            collider,
            rapierCollider,
            rampCooldown: 0,
          });
          i++;
        }
      }
    }
  }

  for (const [slLat, slLon, slHead] of [
    [-0.56, -0.75, 0.8],
    [-0.69, -0.76, 1.5],
    [-0.82, -1.04, 0.0],
    [-0.72, -1.28, -0.9],
  ] as Array<[number, number, number]>) {
    if (!isNearRoad(slLat, slLon, 1.8) && !ctx.isHarborWater(slLat, slLon)) {
      spawners.spawnStreetlight(slLat, slLon, slHead);
    }
  }
  ctx.spawnPropIfRoadClear(-0.60, -0.70, 1.0, () => spawners.spawnDumpster(-0.60, -0.70, 0.6));
  ctx.spawnPropIfRoadClear(-0.84, -1.08, 1.0, () => spawners.spawnDumpster(-0.84, -1.08, 0.2));
}

export function populateStripMallDistrict(
  ctx: DistrictContext,
  spawners: RoadsidePropSpawners,
): void {
  const stripShops: Array<[number, number, number, number, number, number, BuildingStyle, string?, string?, string?, string?]> = [
    [0.19, -2.50, 0, 11.4, 5.2, 6.8, 'commercial', 'SORRY MART', '24HR · EXCUSE US', '#7f1d1d', '#fde047'],
    [-0.19, -2.42, Math.PI, 10.6, 4.9, 6.5, 'brick', 'TACO REGRET', 'DRIVE-THRU ONLY', '#451a03', '#fb923c'],
    [0.19, -2.20, 0, 12.2, 5.5, 7.0, 'slate', 'DENT & FORGIVE AUTO', 'FREE BUMPER RUBS', '#1e3a5f', '#38bdf8'],
    [-0.19, -2.14, Math.PI, 10.0, 4.8, 6.2, 'commercial'],
    [0.19, -1.86, 0, 10.8, 5.0, 6.6, 'brick'],
    [0.19, -1.58, 0, 10.2, 5.1, 6.4, 'slate'],
  ];
  for (let i = 0; i < stripShops.length; i++) {
    const [lat, lon, heading, w, h, d, style, l1, l2, bg, border] = stripShops[i];
    const slot = ctx.trySpawnBuilding(lat, lon, heading, w, h, d, style, 36);
    if (!slot) continue;
    if (l1 && l2 && bg && border) {
      const signLat = slot.lat > 0 ? slot.lat - 0.042 : slot.lat + 0.042;
      if (!isNearRoad(signLat, slot.lon, 1.0)) {
        const tex = makeSignTexture(bg, border, l1, l2, '#f8fafc');
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          emissive: 0xffffff,
          emissiveMap: tex,
          emissiveIntensity: 0.22,
          roughness: 0.62,
        });
        const sign = new THREE.Mesh(new THREE.BoxGeometry(7.8, 2.05, 0.36), mat);
        ctx.placeOnGlobe(sign, signLat, slot.lon, slot.lat > 0 ? Math.PI : 0, 5.8, true);
      }
    }
    const sideSign = slot.lat > 0 ? 1 : -1;
    if (i % 2 === 0) ctx.spawnPropIfRoadClear(sideSign * 0.104, slot.lon + 0.028, 1.0, () => spawners.spawnStreetlight(sideSign * 0.104, slot.lon + 0.028, sideSign > 0 ? 0 : Math.PI));
    if (i % 2 === 1) ctx.spawnPropIfRoadClear(sideSign * 0.122, slot.lon - 0.04, 1.0, () => spawners.spawnDumpster(sideSign * 0.122, slot.lon - 0.04, 0.25));
    if (i === 0 || i === 2 || i === 5) ctx.spawnPropIfRoadClear(sideSign * 0.095, slot.lon - 0.025, 1.2, () => spawners.spawnParkedCar(sideSign * 0.095, slot.lon - 0.025, Math.PI / 2, i + 7));
  }
}

export function populateScenicBeltwayDistricts(
  ctx: DistrictContext,
  spawners: RoadsidePropSpawners,
): void {
  const matHay = new THREE.MeshStandardMaterial({ color: 0xd4a842, roughness: 0.96 });

  const fenceMergedGeo = mergePaintedBoxes([
    { geo: new THREE.BoxGeometry(3.4, 0.16, 0.14).translate(0, 1.05, 0), color: 0x7c5332 },
    { geo: new THREE.BoxGeometry(3.4, 0.16, 0.14).translate(0, 0.56, 0), color: 0x7c5332 },
    { geo: new THREE.BoxGeometry(0.18, 1.35, 0.18).translate(-1.55, 0.67, 0), color: 0x7c5332 },
    { geo: new THREE.BoxGeometry(0.18, 1.35, 0.18).translate(1.55, 0.67, 0), color: 0x7c5332 },
  ]);
  const spawnSplitRailFence = (u: THREE.Vector3, fwd: THREE.Vector3) => {
    const m = new THREE.Mesh(fenceMergedGeo, ctx.mats.vertexProps);
    ctx.placeScenicObj(m, u, fwd);
    ctx.props.register('bench', 1200, 'SPLIT-RAIL FENCE!', 1.45, m);
  };

  const hayGeo = new THREE.CylinderGeometry(0.75, 0.75, 1.45, 10);
  hayGeo.rotateZ(Math.PI / 2);
  hayGeo.translate(0, 0.75, 0);
  const spawnHayBale = (u: THREE.Vector3, fwd: THREE.Vector3, alt = 0) => {
    const m = new THREE.Mesh(hayGeo, matHay);
    ctx.placeScenicObj(m, u, fwd, alt);
    ctx.props.register('cone', 900, 'HAY BALE SCATTERED!', 0.95, m);
  };

  const crateStackGeo = mergePaintedBoxes([
    { geo: new THREE.BoxGeometry(1.15, 1.15, 1.15).translate(-0.55, 0.58, 0), color: 0x7c5332 },
    { geo: new THREE.BoxGeometry(1.15, 1.15, 1.15).rotateY(0.18).translate(0.65, 0.58, 0.12), color: 0x7c5332 },
    { geo: new THREE.BoxGeometry(1.15, 1.15, 1.15).rotateY(-0.22).translate(0.05, 1.72, -0.05), color: 0xf1ece1 },
  ]);
  const spawnCrateStack = (u: THREE.Vector3, fwd: THREE.Vector3) => {
    const m = new THREE.Mesh(crateStackGeo, ctx.mats.vertexProps);
    ctx.placeScenicObj(m, u, fwd);
    ctx.props.register('bench', 1100, 'CRATE STACK SMASHED!', 1.25, m);
  };

  const barnMergedGeo = mergePaintedBoxes([
    { geo: new THREE.BoxGeometry(8.6, 5.8, 10.6).translate(0, 2.9, 0), color: 0x992622 },
    { geo: new THREE.CylinderGeometry(0.1, 6.4, 3.6, 4).rotateY(Math.PI / 4).scale(1.0, 1.0, 1.22).translate(0, 7.4, 0), color: 0xa7aeb8 },
    { geo: new THREE.BoxGeometry(4.1, 3.8, 0.25).translate(0, 1.9, 5.32), color: 0xf1ece1 },
    { geo: new THREE.BoxGeometry(4.3, 0.28, 0.34).rotateZ(0.68).translate(0, 1.9, 5.35), color: 0x992622 },
    { geo: new THREE.BoxGeometry(4.3, 0.28, 0.34).rotateZ(-0.68).translate(0, 1.9, 5.35), color: 0x992622 },
  ]);
  const siloFallbackGeo = mergePaintedBoxes([
    { geo: new THREE.CylinderGeometry(2.05, 2.05, 10.2, 12).translate(0, 5.1, 0), color: 0xaab2bd },
    { geo: new THREE.SphereGeometry(2.1, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 10.1, 0), color: 0xd0d6de },
  ]);
  const chaffDomeGeo = new THREE.SphereGeometry(1, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);

  const spawnBarnCluster = (beltIdx: number, angleRad: number, side: 1 | -1) => {
    const { p, fwd, right } = ctx.sampleBeltwayFrame(beltIdx, angleRad);
    const isBarnAndSiloClear = (candU: THREE.Vector3): boolean => {
      const cl = unitToLatLon(candU);
      if (ctx.isHarborWater(cl.lat, cl.lon)) return false;
      if (!ctx.isBasisFootprintClear(candU, fwd, 4.5, 5.5, 2.2)) return false;
      const candPos = candU.clone().multiplyScalar(PLANET_RADIUS);
      const b = surfaceBasis(candPos, fwd);
      const siloU = candPos
        .clone()
        .addScaledVector(b.right, 6.2)
        .addScaledVector(b.forward, 2.2)
        .normalize();
      const sl = unitToLatLon(siloU);
      return !ctx.isHarborWater(sl.lat, sl.lon) && ctx.isBasisFootprintClear(siloU, fwd, 2.1, 2.1, 2.2);
    };
    let barnU = ctx.offsetUnit(p, right, side * 19.5);
    if (!isBarnAndSiloClear(barnU)) {
      let found: THREE.Vector3 | null = null;
      for (const extraDist of [24, 29, 34, 40]) {
        const cand = ctx.offsetUnit(p, right, side * extraDist);
        if (isBarnAndSiloClear(cand)) {
          found = cand;
          break;
        }
      }
      if (!found) return;
      barnU = found;
    }

    const barnGroup = new THREE.Group();
    const barn = new THREE.Mesh(barnMergedGeo, ctx.mats.vertexProps);
    barn.receiveShadow = true;
    barnGroup.add(barn);

    const siloRoot = new THREE.Group();
    siloRoot.position.set(6.2, 0, -2.2);
    const siloFallAxis = new THREE.Group();
    const siloPivot = new THREE.Group();
    const siloFallback = new THREE.Mesh(siloFallbackGeo, ctx.mats.vertexProps);
    siloFallback.receiveShadow = true;
    siloPivot.add(siloFallback);
    siloFallAxis.add(siloPivot);

    const chaffMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const chaffDome = new THREE.Mesh(chaffDomeGeo, chaffMat);
    chaffDome.visible = false;
    chaffDome.castShadow = false;
    siloRoot.add(siloFallAxis, chaffDome);
    barnGroup.add(siloRoot);

    ctx.placeScenicObj(barnGroup, barnU, fwd, 0, true);
    ctx.barnSlots.push({ group: barnGroup, fallback: barn, siloPivot, siloFallback });

    const bPos = barnU.clone().multiplyScalar(PLANET_RADIUS + 2.8);
    const basis = surfaceBasis(bPos, fwd);
    ctx.buildings.push({
      pos: bPos,
      right: basis.right.clone(),
      forward: basis.forward.clone(),
      hx: 4.5,
      hz: 5.5,
      radius: 7.4,
      height: 8.5,
    });

    const siloSurface = barnU
      .clone()
      .multiplyScalar(PLANET_RADIUS)
      .addScaledVector(basis.right, 6.2)
      .addScaledVector(basis.forward, 2.2)
      .normalize()
      .multiplyScalar(PLANET_RADIUS);
    const siloColliderPos = siloSurface.clone().normalize().multiplyScalar(PLANET_RADIUS + 5.5);
    const siloBasis = surfaceBasis(siloColliderPos, fwd);
    const siloRb = ctx.world.createRigidBody(
      ctx.rapier.RigidBodyDesc.fixed()
        .setTranslation(siloColliderPos.x, siloColliderPos.y, siloColliderPos.z)
        .setRotation({
          x: siloBasis.quaternion.x,
          y: siloBasis.quaternion.y,
          z: siloBasis.quaternion.z,
          w: siloBasis.quaternion.w,
        }),
    );
    const siloRapierCollider = ctx.world.createCollider(
      ctx.rapier.ColliderDesc.cuboid(1.95, 5.5, 1.95).setRestitution(0.25),
      siloRb,
    );
    const siloId = ctx.siloRigs.length;
    const siloCollider: BuildingCollider = {
      pos: siloColliderPos,
      right: siloBasis.right.clone(),
      forward: siloBasis.forward.clone(),
      hx: 1.95,
      hz: 1.95,
      radius: Math.hypot(1.95, 1.95),
      height: 11.0,
      landmarkKind: 'silo',
      landmarkId: siloId,
      demolished: false,
    };
    ctx.buildings.push(siloCollider);
    ctx.siloRigs.push({
      id: siloId,
      root: siloRoot,
      fallAxisGroup: siloFallAxis,
      pivot: siloPivot,
      fallback: siloFallback,
      chaffDome,
      chaffMat,
      pos: siloSurface,
      right: siloBasis.right.clone(),
      forward: siloBasis.forward.clone(),
      collider: siloCollider,
      rapierCollider: siloRapierCollider,
      fallDir: siloBasis.forward.clone(),
      dustCooldown: 0,
    });

    for (let f = -2; f <= 2; f++) {
      const fu = ctx.offsetUnit(p, right, side * (10.4 + Math.sin(f * 0.9) * 0.8), fwd, f * 4.4);
      const fl = unitToLatLon(fu);
      if (!isNearRoad(fl.lat, fl.lon, 2.2)) {
        spawnSplitRailFence(fu, right);
      }
    }
    for (let h = 0; h < 6; h++) {
      const hu = ctx.offsetUnit(
        p,
        right,
        side * (13.2 + (h % 3) * 2.1),
        fwd,
        -7.5 + h * 3.1 + (h % 2) * 0.9,
      );
      const hl = unitToLatLon(hu);
      if (!isNearRoad(hl.lat, hl.lon, 2.5)) {
        spawnHayBale(hu, fwd.clone().addScaledVector(right, h % 2 ? 0.4 : -0.35).normalize());
      }
    }
    for (let c = 0; c < 4; c++) {
      const cu = ctx.offsetUnit(p, right, side * (12.8 + (c % 2) * 2.8), fwd, 9.2 - c * 5.8);
      const cl = unitToLatLon(cu);
      if (!isNearRoad(cl.lat, cl.lon, 2.5)) {
        spawnCrateStack(cu, fwd);
      }
    }
  };

  spawnBarnCluster(0, 1.18, 1);
  spawnBarnCluster(1, 3.82, -1);
  spawnBarnCluster(0, 4.55, -1);

  // District 7: Ridgeway Timber Village
  const villageSpecs: Array<[number, 1 | -1, number, number, number, BuildingStyle]> = [
    [1.56, 1, 9.6, 5.4, 6.8, 'slate'],
    [1.78, 1, 8.2, 5.0, 6.2, 'house'],
    [2.00, 1, 8.8, 5.2, 6.4, 'house'],
    [1.62, -1, 10.2, 5.8, 7.0, 'slate'],
    [1.84, -1, 8.0, 4.9, 6.0, 'house'],
    [2.06, -1, 8.6, 5.1, 6.2, 'house'],
  ];
  for (let i = 0; i < villageSpecs.length; i++) {
    const [ang, side, w, h, d, style] = villageSpecs[i];
    const { p, fwd, right } = ctx.sampleBeltwayFrame(0, ang);
    const u = ctx.offsetUnit(p, right, side * 16.5);
    const { lat, lon } = unitToLatLon(u);
    const heading = Math.atan2(-fwd.x, -fwd.z) + (side > 0 ? 0.25 : -0.25);
    const slot = ctx.trySpawnBuilding(lat, lon, heading, w, h, d, style, 36);
    if (!slot) continue;

    if (i === 0) {
      const signU = ctx.offsetUnit(p, right, side * 11.2, fwd, -4.0);
      if (ctx.isUnitClearOfRoads(signU, 1.4)) {
        const lodgeTex = makeSignTexture('#292524', '#f59e0b', 'TIMBER & REMORSE', 'ALPINE CABINS · APOLOGIES', '#fef3c7');
        const lodgeMat = new THREE.MeshStandardMaterial({
          map: lodgeTex,
          emissive: 0xffffff,
          emissiveMap: lodgeTex,
          emissiveIntensity: 0.22,
          roughness: 0.65,
        });
        const lSign = new THREE.Mesh(new THREE.BoxGeometry(6.8, 1.95, 0.34), lodgeMat);
        ctx.placeScenicObj(lSign, signU, fwd.clone().negate(), 3.6, true);
      }
    }

    const propU = ctx.offsetUnit(p, right, side * 10.4, fwd, 2.2);
    const pl = unitToLatLon(propU);
    if (!isNearRoad(pl.lat, pl.lon, 1.8) && !ctx.isHarborWater(pl.lat, pl.lon)) {
      if (i % 2 === 0) spawners.spawnStreetlight(pl.lat, pl.lon, heading);
      else spawners.spawnBench(pl.lat, pl.lon, heading);
    }
    if (i % 3 === 1) {
      const cu = ctx.offsetUnit(p, right, side * 12.6, fwd, -3.5);
      if (ctx.isUnitClearOfRoads(cu, 1.2)) spawnCrateStack(cu, fwd);
    }
  }

  const spawnRoadsideStop = (
    beltIdx: number,
    angleRad: number,
    side: 1 | -1,
    style: BuildingStyle,
    l1: string,
    l2: string,
    bg: string,
    border: string,
  ) => {
    const { p, fwd, right } = ctx.sampleBeltwayFrame(beltIdx, angleRad);
    const u = ctx.offsetUnit(p, right, side * 16.5);
    const { lat, lon } = unitToLatLon(u);
    const heading = beltIdx === 0 ? 0.55 : -0.62;
    if (!ctx.trySpawnBuilding(lat, lon, heading, 11.2, 4.9, 6.6, style, 36)) return;
    const signU = ctx.offsetUnit(p, right, side * 10.6, fwd, -5.2);
    if (ctx.isUnitClearOfRoads(signU, 1.4)) {
      const signTex = makeSignTexture(bg, border, l1, l2, '#f8fafc');
      const signMat = new THREE.MeshStandardMaterial({
        map: signTex,
        emissive: 0xffffff,
        emissiveMap: signTex,
        emissiveIntensity: 0.18,
        roughness: 0.66,
      });
      const signG = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 7.6, 8), ctx.mats.metal);
      pole.position.y = 3.8;
      const panel = new THREE.Mesh(new THREE.BoxGeometry(6.8, 2.4, 0.4), signMat);
      panel.position.y = 7.4;
      panel.castShadow = false;
      signG.add(pole, panel);
      ctx.placeScenicObj(signG, signU, fwd.clone().negate(), 0, false);
      ctx.props.register('sign', 2200, 'ROADSIDE SIGN!', 1.4, signG);
    }

    for (let k = -1; k <= 1; k++) {
      const pu = ctx.offsetUnit(p, right, side * 10.8, fwd, k * 4.5 + 1.5);
      const pl = unitToLatLon(pu);
      if (!isNearRoad(pl.lat, pl.lon, 1.8)) {
        if (k === 0) spawners.spawnDumpster(pl.lat, pl.lon, 0.4);
        else spawners.spawnMarketStall(pl.lat, pl.lon, 0.4);
      }
    }
    const carU = ctx.offsetUnit(p, right, side * 11.2, fwd, 6.8);
    const cl = unitToLatLon(carU);
    if (!isNearRoad(cl.lat, cl.lon, 2.0)) {
      spawners.spawnParkedCar(cl.lat, cl.lon, Math.atan2(fwd.x, fwd.z), beltIdx * 3 + 2);
    }
  };

  spawnRoadsideStop(0, 2.42, -1, 'commercial', 'THE APOLOGY INN', 'VACANCY · NO SEMI PARKING', '#1e293b', '#f43f5e');
  spawnRoadsideStop(1, 5.08, 1, 'slate', 'BUMPER STEAK & PIE', 'OPEN 24HR · WE FORGIVE', '#451a03', '#fbbf24');

  const scenicBillboards: Array<[number, number, 1 | -1, string, string, string, string]> = [
    [0, 0.72, 1, '#7f1d1d', '#fde047', 'YIELD TO GIANT SKULLS', 'COUNTY ORDINANCE #404'],
    [0, 4.18, -1, '#1e3a8a', '#93c5fd', 'NO U-TURNS ON SMALL EARTH', 'JUST KEEP DRIVING'],
    [1, 1.55, 1, '#3f6212', '#facc15', 'PARDON OUR POTHOLE', "IT'S A FEATURE NOW"],
    [1, 4.35, -1, '#581c87', '#f9a8d4', 'FREE HUGS AT COUNTY JAIL', 'BRING HUBCAPS'],
  ];
  for (const [bIdx, ang, side, bg, border, l1, l2] of scenicBillboards) {
    const { p, fwd, right } = ctx.sampleBeltwayFrame(bIdx, ang);
    const bu = ctx.offsetUnit(p, right, side * 11.2);
    const { lat, lon } = unitToLatLon(bu);
    const heading = Math.atan2(-fwd.x, -fwd.z) + (side > 0 ? 0.35 : -0.35);
    if (!isNearRoad(lat, lon, 2.0)) {
      spawners.spawnBillboard(lat, lon, heading, bg, border, l1, l2);
    }
  }
}

export function populateLighthouse(ctx: DistrictContext): void {
  const lhCandidates: Array<[number, number, number]> = [
    [-0.44, -0.84, 0.3],
    [-0.42, -1.24, -0.4],
    [-0.80, -0.88, 1.1],
  ];
  for (const [lhLat, lhLon, lhHead] of lhCandidates) {
    const lhSlot = ctx.findClearPlacement(lhLat, lhLon, lhHead, 2.8, 2.8, 2.2, 24, true);
    if (lhSlot) {
      const anchor = new THREE.Group();
      const fallAxisGroup = new THREE.Group();
      const pivot = new THREE.Group();
      const lhFallbackGeo = mergePaintedBoxes([
        { geo: new THREE.CylinderGeometry(2.3, 2.9, 5.2, 12).translate(0, 2.6, 0), color: 0xf4f1e8 },
        { geo: new THREE.CylinderGeometry(1.9, 2.3, 4.2, 12).translate(0, 7.3, 0), color: 0xb91c1c },
        { geo: new THREE.CylinderGeometry(1.55, 1.9, 4.0, 12).translate(0, 11.4, 0), color: 0xf4f1e8 },
        { geo: new THREE.CylinderGeometry(2.15, 2.15, 0.45, 12).translate(0, 13.5, 0), color: 0x334155 },
        { geo: new THREE.CylinderGeometry(1.25, 1.25, 1.85, 10).translate(0, 14.6, 0), color: 0xfef08a },
        { geo: new THREE.ConeGeometry(1.55, 1.8, 10).translate(0, 16.4, 0), color: 0xb91c1c },
      ]);
      const fallback = new THREE.Mesh(lhFallbackGeo, ctx.mats.vertexProps);
      fallback.castShadow = false;
      fallback.receiveShadow = true;
      pivot.add(fallback);
      fallAxisGroup.add(pivot);

      const flashMat = new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flashRing = new THREE.Mesh(new THREE.RingGeometry(0.6, 1.0, 28), flashMat);
      flashRing.rotation.x = -Math.PI / 2;
      flashRing.position.y = 0.25;
      flashRing.visible = false;
      flashRing.castShadow = false;

      anchor.add(fallAxisGroup, flashRing);
      ctx.placeOnGlobe(anchor, lhSlot.lat, lhSlot.lon, lhHead, 0, true);
      const { collider, rapierCollider } = ctx.addStaticBoxCollider(
        lhSlot.lat,
        lhSlot.lon,
        lhHead,
        2.8,
        5.0,
        2.8,
        'lighthouse',
        16.0,
      );
      const lhMat4 = surfaceTransformMatrix(lhSlot.lat, lhSlot.lon, lhHead, 0);
      const lhRight = new THREE.Vector3().setFromMatrixColumn(lhMat4, 0).normalize();
      const lhFwd = new THREE.Vector3().setFromMatrixColumn(lhMat4, 2).negate().normalize();
      ctx.lighthouseRig = {
        root: anchor,
        fallAxisGroup,
        pivot,
        fallback,
        flashRing,
        flashMat,
        pos: surfacePoint(lhSlot.lat, lhSlot.lon, 0),
        right: lhRight,
        forward: lhFwd,
        collider,
        rapierCollider,
        fallDir: lhFwd.clone(),
        rampCooldown: 0,
      };
      break;
    }
  }
}
