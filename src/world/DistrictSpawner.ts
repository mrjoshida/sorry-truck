import type * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { PropPhysicsPool } from './PropPhysicsPool';
import { TreeForest } from './TreeForest';
import type { SharedVehicleKit } from '../entities/CivilianTraffic';
import {
  createDistrictContext,
  type BillboardRig,
  type BridgeGantryRig,
  type CanopyRig,
  type ContainerStackRig,
  type LighthouseRig,
  type RepairBay,
  type SiloRig,
  type StaticBuildingCollider,
  type StuntRamp,
  type UtilityPoleController,
  type UtilityPoleSnapEvent,
  type WaterTowerRig,
  type WorldUpdateHandle,
} from './districts/shared';
import {
  createRoadsidePropSpawners,
  populateConstructionZone,
  populateParkedCarsAndGlobalRing,
  populateUtilityPoles,
} from './districts/roadsideProps';
import {
  populateDowntownAndWaterTower,
  populateGasStationAndBillboards,
  populateHarborDistrict,
  populateLighthouse,
  populateScenicBeltwayDistricts,
  populateStripMallDistrict,
  populateSuburbanNeighborhoods,
  populateSuspensionBridge,
} from './districts/landmarks';
import {
  createWorldPropsLoader,
  populateCloudRing,
  populateRepairBaysAndRamps,
  populateRoadsideRocksAndShrubs,
  populateRoundaboutMonuments,
} from './districts/skyAndScenery';

export type {
  StaticBuildingCollider,
  RepairBay,
  StuntRamp,
  CanopyRig,
  WaterTowerRig,
  BridgeGantryRig,
  LighthouseRig,
  SiloRig,
  BillboardRig,
  ContainerStackRig,
  UtilityPoleSnapEvent,
  UtilityPoleController,
  WorldUpdateHandle,
};

/**
 * Populates Small Earth (R=110m) with a full, lived-in world:
 * detailed destructible BuildingArchitect facades, 3-species TreeForest, 24HR Roadside Diner,
 * Water Tower, Red Suspension Bridge, Highway Billboards, Bus Stops, Flashing Construction Zones,
 * scenic non-grid farm/barn clusters, motel stops, roundabout monuments, orbiting low-poly clouds,
 * upgraded detailed parked cars, and ~260 destructible props.
 */
export function populateSmallEarth(
  scene: THREE.Scene,
  world: RAPIER.World,
  rapier: typeof RAPIER,
  props: PropPhysicsPool,
  sharedVehicleKit?: SharedVehicleKit,
): WorldUpdateHandle {
  const ctx = createDistrictContext(scene, world, rapier, props, sharedVehicleKit);
  const propSpawners = createRoadsidePropSpawners(ctx);

  // Preserve exact original placement and PRNG call order across districts
  populateGasStationAndBillboards(ctx, propSpawners);
  populateDowntownAndWaterTower(ctx, propSpawners);
  populateSuspensionBridge(ctx);
  populateConstructionZone(ctx);
  const treeForest = new TreeForest(scene, 0.62);
  populateSuburbanNeighborhoods(ctx, propSpawners);
  populateHarborDistrict(ctx, propSpawners);
  populateStripMallDistrict(ctx, propSpawners);
  populateParkedCarsAndGlobalRing(ctx, propSpawners);
  populateScenicBeltwayDistricts(ctx, propSpawners);
  populateRoundaboutMonuments(ctx);
  const cloudRing = populateCloudRing(ctx);
  populateRepairBaysAndRamps(ctx);
  populateLighthouse(ctx);
  const utilityPoles = populateUtilityPoles(ctx);
  const boulderPlacements = populateRoadsideRocksAndShrubs(ctx);

  void ctx.stats.buildingsPlaced;
  void ctx.stats.buildingsNudged;
  void ctx.stats.buildingsRemoved;

  const allBuildings: StaticBuildingCollider[] = [...ctx.buildingArchitect.colliders, ...ctx.buildings];
  const { loadWorldProps, syncInstancedProps } = createWorldPropsLoader(ctx, boulderPlacements);

  return {
    buildings: allBuildings,
    repairBays: ctx.repairBays,
    ramps: ctx.ramps,
    streetlampPositions: ctx.streetlampPositions,
    buildingArchitect: ctx.buildingArchitect,
    treeForest,
    utilityPoles,
    loadWorldProps,
    getCanopyRig: () => ctx.canopyRig,
    getWaterTowerRig: () => ctx.waterTowerRig,
    getBridgeGantryRig: () => ctx.bridgeGantryRig,
    getLighthouseRig: () => ctx.lighthouseRig,
    getSiloRigs: () => ctx.siloRigs,
    getBillboardRigs: () => ctx.billboardRigs,
    getContainerStackRigs: () => ctx.containerStackRigs,
    updateAnimatedProps: (timeSec: number) => {
      cloudRing.rotation.y = timeSec * 0.014;
      cloudRing.rotation.z = 0.20 + Math.sin(timeSec * 0.07) * 0.025;
      const pulse = Math.sin(timeSec * 8.5) > 0 ? 6.5 : 0.4;
      for (const bm of ctx.flashingBeacons) {
        bm.emissiveIntensity = pulse;
      }
      const bayPulse = 2.0 + 1.4 * Math.sin(timeSec * 5.0);
      for (const bay of ctx.repairBays) {
        bay.beaconMat.emissiveIntensity = bay.cooldown > 0 ? 0.15 : bayPulse;
        bay.beaconMat.color.setHex(bay.cooldown > 0 ? 0x475569 : 0x2dd4bf);
      }
      if (ctx.lighthouseBeaconMat) {
        ctx.lighthouseBeaconMat.emissiveIntensity = 1.6 + 2.4 * (0.5 + 0.5 * Math.sin(timeSec * 2.6));
      }
    },
    updateVisibility: (truckPos: THREE.Vector3) => {
      const limSq = 92 * 92;
      for (const s of ctx.scenicGroups) {
        s.obj.visible = s.pos.distanceToSquared(truckPos) < limSq;
      }
      syncInstancedProps();
    },
    setReflectorPass: (inReflector: boolean) => {
      const vis = !inReflector;
      for (const obj of ctx.reflectHiddenMeshes) {
        obj.visible = vis;
      }
    },
    setGraphicsQuality: (quality: 'classic' | 'ultra') => {
      cloudRing.visible = quality !== 'ultra';
    },
  };
}
