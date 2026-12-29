import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { versionedAssetUrl } from '../../core/BuildVersion';
import { PLANET_RADIUS, surfaceBasis, surfacePoint, surfaceTransformMatrix } from '../PlanetMath';
import { isNearRoad } from '../RoadNetwork';
import {
  buildFluffyCloudGeometry,
  extractSubMeshes,
  makeSignTexture,
  mergePaintedBoxes,
  unitToLatLon,
  type DistrictContext,
} from './shared';

export function populateRoundaboutMonuments(ctx: DistrictContext): void {
  const fountainGeo = mergePaintedBoxes([
    { geo: new THREE.CylinderGeometry(2.75, 2.95, 0.9, 14).translate(0, 0.45, 0), color: 0x989fa8 },
    { geo: new THREE.CylinderGeometry(2.35, 2.35, 0.25, 14).translate(0, 0.85, 0), color: 0x26b7c9 },
    { geo: new THREE.CylinderGeometry(0.95, 0.55, 1.6, 10).translate(0, 1.6, 0), color: 0x989fa8 },
  ]);
  const obeliskGeo = mergePaintedBoxes([
    { geo: new THREE.CylinderGeometry(2.1, 2.6, 1.1, 8).translate(0, 0.55, 0), color: 0x989fa8 },
    { geo: new THREE.CylinderGeometry(0.52, 1.05, 4.4, 8).translate(0, 3.2, 0), color: 0xf1ece1 },
    { geo: new THREE.TorusGeometry(1.15, 0.22, 8, 16).translate(0, 5.4, 0), color: 0xa93226 },
  ]);

  ctx.roundaboutCenters.forEach((rbUnit, idx) => {
    const g = new THREE.Group();
    if (idx % 2 === 0) {
      const f = new THREE.Mesh(fountainGeo, ctx.mats.vertexProps);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), ctx.mats.glowWhite);
      cap.position.y = 2.8;
      g.add(f, cap);
    } else {
      g.add(new THREE.Mesh(obeliskGeo, ctx.mats.vertexProps));
    }
    const rbPos = rbUnit.clone().multiplyScalar(PLANET_RADIUS);
    const basis = surfaceBasis(rbPos, new THREE.Vector3(0, 1, 0));
    g.position.copy(rbPos);
    g.quaternion.copy(basis.quaternion);
    ctx.scene.add(g);
    ctx.scenicGroups.push({ obj: g, pos: rbPos.clone() });
    const cPos = rbUnit.clone().multiplyScalar(PLANET_RADIUS + 2.0);
    ctx.buildings.push({
      pos: cPos,
      right: basis.right.clone(),
      forward: basis.forward.clone(),
      hx: 2.3,
      hz: 2.3,
      radius: 3.3,
      height: 14.0,
    });
  });
}

export function populateCloudRing(ctx: DistrictContext): THREE.Group {
  const cloudRing = new THREE.Group();
  cloudRing.name = 'CloudRing';
  const cloudGeo = buildFluffyCloudGeometry();
  const cloudMat = new THREE.MeshStandardMaterial({
    color: 0xe8b89a,
    roughness: 0.94,
    metalness: 0.0,
    emissive: 0x6b5c78,
    emissiveIntensity: 0.24,
    flatShading: true,
  });
  const cloudCount = 16;
  const cloudMesh = new THREE.InstancedMesh(cloudGeo, cloudMat, cloudCount);
  cloudMesh.castShadow = false;
  cloudMesh.receiveShadow = false;
  cloudMesh.frustumCulled = false;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < cloudCount; i++) {
    const lon = (i / cloudCount) * Math.PI * 2 + (i % 3) * 0.08;
    const lat = Math.sin(i * 2.17) * 0.62;
    const radius = 156 + (i % 4) * 4.0;
    const cosL = Math.cos(lat);
    dummy.position.set(radius * cosL * Math.cos(lon), radius * Math.sin(lat), radius * cosL * Math.sin(lon));
    const upDir = dummy.position.clone().normalize();
    const tangent = new THREE.Vector3(-Math.sin(lon), 0, Math.cos(lon));
    const cb = surfaceBasis(dummy.position, tangent);
    dummy.quaternion.copy(cb.quaternion);
    dummy.rotateOnWorldAxis(upDir, i * 0.7);
    const sc = 0.85 + (i % 3) * 0.28;
    dummy.scale.set(sc * 1.15, sc * 0.9, sc);
    dummy.updateMatrix();
    cloudMesh.setMatrixAt(i, dummy.matrix);
  }
  cloudMesh.instanceMatrix.needsUpdate = true;
  cloudRing.add(cloudMesh);
  ctx.scene.add(cloudRing);
  return cloudRing;
}

export function populateRepairBaysAndRamps(ctx: DistrictContext): void {
  const baySpecs: Array<[number, number, number, string, string]> = [
    [0.082, 2.95, Math.PI / 2, 'TREAD LIGHTLY TIRE SWAP', 'DRIVE THRU · +20% RIG'],
    [-0.082, -0.35, -Math.PI / 2, 'WHEEL BE SORRY AUTO SPA', 'FRESH RUBBER · FREE!'],
  ];
  for (const [lat, lon, heading, l1, l2] of baySpecs) {
    const g = new THREE.Group();
    const padMat = new THREE.MeshBasicMaterial({
      color: 0x2dd4bf,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const pad = new THREE.Mesh(new THREE.PlaneGeometry(6.6, 8.6), padMat);
    pad.rotation.x = -Math.PI / 2;
    pad.position.y = 0.08;
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0x2dd4bf,
      emissive: 0x14b8a6,
      emissiveIntensity: 3.2,
    });
    const archTop = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.8, 1.2), beaconMat);
    archTop.position.y = 5.4;
    const postL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 5.4, 0.45), ctx.mats.metal);
    postL.position.set(-3.2, 2.7, 0);
    const postR = postL.clone();
    postR.position.set(3.2, 2.7, 0);
    const bTex = makeSignTexture('#042f2e', '#5eead4', l1, l2, '#f0fdfa');
    const bMat = new THREE.MeshStandardMaterial({
      map: bTex,
      emissive: 0xffffff,
      emissiveMap: bTex,
      emissiveIntensity: 0.22,
      roughness: 0.6,
    });
    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(6.6, 2.0, 0.3), bMat);
    signBoard.position.y = 6.9;
    const signBoardBack = signBoard.clone();
    signBoardBack.rotation.y = Math.PI;
    g.add(pad, archTop, postL, postR, signBoard, signBoardBack);
    ctx.placeOnGlobe(g, lat, lon, heading, 0, true);
    ctx.repairBays.push({ pos: surfacePoint(lat, lon, 0), cooldown: 0, beaconMat });
  }

  const rampTex = (() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx2 = c.getContext('2d')!;
    ctx2.fillStyle = '#facc15';
    ctx2.fillRect(0, 0, 256, 256);
    ctx2.fillStyle = '#18181b';
    for (let y = -256; y < 512; y += 64) {
      ctx2.beginPath();
      ctx2.moveTo(0, y);
      ctx2.lineTo(256, y - 48);
      ctx2.lineTo(256, y - 18);
      ctx2.lineTo(0, y + 30);
      ctx2.closePath();
      ctx2.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const rampMat = new THREE.MeshStandardMaterial({ map: rampTex, roughness: 0.52, metalness: 0.32 });
  const rampGeo = new THREE.BoxGeometry(4.6, 0.36, 7.2);
  const rampBackGeo = mergePaintedBoxes([
    { geo: new THREE.BoxGeometry(4.6, 1.55, 0.45).translate(0, 0.78, -3.35), color: 0x1e242d },
    { geo: new THREE.BoxGeometry(4.66, 0.28, 0.5).translate(0, 1.62, -3.35), color: 0xd91e26 },
  ]);
  for (const [lat, lon, heading] of [
    [-0.032, -0.58, -Math.PI / 2],
    [0.032, 1.92, -Math.PI / 2],
  ] as Array<[number, number, number]>) {
    const rampMesh = new THREE.Mesh(rampGeo, rampMat);
    rampMesh.rotation.x = 0.25;
    rampMesh.position.y = 0.85;
    rampMesh.castShadow = false;
    const backMesh = new THREE.Mesh(rampBackGeo, ctx.mats.vertexProps);
    backMesh.castShadow = false;
    const g = new THREE.Group();
    g.add(rampMesh, backMesh);
    ctx.placeOnGlobe(g, lat, lon, heading, 0, true);
    const m = surfaceTransformMatrix(lat, lon, heading, 0);
    const right = new THREE.Vector3().setFromMatrixColumn(m, 0).normalize();
    const fwd = new THREE.Vector3().setFromMatrixColumn(m, 2).negate().normalize();
    ctx.ramps.push({ pos: surfacePoint(lat, lon, 0), forward: fwd, right, cooldown: 0 });
  }
}

export function populateRoadsideRocksAndShrubs(
  ctx: DistrictContext,
): Array<{ matrix: THREE.Matrix4 }> {
  const rockParts = [
    new THREE.DodecahedronGeometry(1.15, 0).scale(1.25, 0.72, 1.05).translate(-0.55, 0.38, 0.15),
    new THREE.DodecahedronGeometry(0.85, 0).scale(1.1, 0.85, 0.9).translate(0.72, 0.32, -0.25),
    new THREE.DodecahedronGeometry(0.62, 0).scale(1.15, 0.62, 1.1).translate(0.10, 0.20, 0.78),
  ];
  const rockClusterGeo = mergeGeometries(rockParts, false);
  for (const g of rockParts) g.dispose();

  const shrubParts = [
    new THREE.IcosahedronGeometry(0.92, 0).scale(1.25, 0.76, 1.1).translate(-0.48, 0.48, 0.12),
    new THREE.IcosahedronGeometry(0.74, 0).scale(1.1, 0.82, 1.05).translate(0.62, 0.42, -0.20),
    new THREE.IcosahedronGeometry(0.58, 0).scale(1.2, 0.65, 1.15).translate(0.08, 0.32, 0.68),
  ];
  const shrubClusterGeo = mergeGeometries(shrubParts, false);
  for (const g of shrubParts) g.dispose();

  const rockMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.04,
    flatShading: true,
  });
  const shrubMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.0,
    flatShading: true,
  });

  const rockTransforms: THREE.Matrix4[] = [];
  const shrubTransforms: THREE.Matrix4[] = [];
  const rockColors = [0x4b5563, 0x575e66, 0x3f4a52, 0x62605a];
  const shrubColors = [0x1f402d, 0x2a5438, 0x366039, 0x5a4a2a];
  const dummyCluster = new THREE.Object3D();

  for (let i = 0; i < 68; i++) {
    const bIdx = i % 2;
    const ang = (i / 68) * Math.PI * 2 + 0.09;
    const side: 1 | -1 = i % 2 === 0 ? 1 : -1;
    const { p, fwd, right } = ctx.sampleBeltwayFrame(bIdx, ang);
    const distOff = 10.6 + (i % 4) * 3.4;
    const u = ctx.offsetUnit(p, right, side * distOff);
    const { lat, lon } = unitToLatLon(u);
    if (isNearRoad(lat, lon, 2.8) || ctx.isNearRoundabout(lat, lon, 2.4) || ctx.isHarborWater(lat, lon)) continue;

    const cPos = u.clone().multiplyScalar(PLANET_RADIUS - 0.14);
    let tooCloseToBuilding = false;
    for (const b of ctx.buildingArchitect.colliders) {
      if (b.pos.distanceToSquared(cPos) < (b.radius + 2.8) * (b.radius + 2.8)) {
        tooCloseToBuilding = true;
        break;
      }
    }
    if (tooCloseToBuilding) continue;

    const basis = surfaceBasis(cPos, fwd);
    dummyCluster.position.copy(cPos);
    dummyCluster.quaternion.copy(basis.quaternion);
    dummyCluster.rotateY((i * 2.13) % (Math.PI * 2));
    const sc = 0.72 + (i % 5) * 0.18;
    dummyCluster.scale.set(sc, sc * (0.82 + (i % 3) * 0.16), sc);
    dummyCluster.updateMatrix();

    if (i % 2 === 0 && rockTransforms.length < 30) {
      rockTransforms.push(dummyCluster.matrix.clone());
    } else if (shrubTransforms.length < 28) {
      shrubTransforms.push(dummyCluster.matrix.clone());
    }
  }

  if (rockClusterGeo && rockTransforms.length > 0) {
    const rockMesh = new THREE.InstancedMesh(rockClusterGeo, rockMat, rockTransforms.length);
    rockMesh.name = 'Instanced_RoadsideRocks';
    rockMesh.castShadow = false;
    rockMesh.receiveShadow = true;
    rockMesh.frustumCulled = false;
    for (let i = 0; i < rockTransforms.length; i++) {
      rockMesh.setMatrixAt(i, rockTransforms[i]);
      rockMesh.setColorAt(i, new THREE.Color(rockColors[i % rockColors.length]));
    }
    rockMesh.instanceMatrix.needsUpdate = true;
    if (rockMesh.instanceColor) rockMesh.instanceColor.needsUpdate = true;
    ctx.scene.add(rockMesh);
    ctx.reflectHiddenMeshes.push(rockMesh);
  }

  if (shrubClusterGeo && shrubTransforms.length > 0) {
    const shrubMesh = new THREE.InstancedMesh(shrubClusterGeo, shrubMat, shrubTransforms.length);
    shrubMesh.name = 'Instanced_RoadsideShrubs';
    shrubMesh.castShadow = false;
    shrubMesh.receiveShadow = true;
    shrubMesh.frustumCulled = false;
    for (let i = 0; i < shrubTransforms.length; i++) {
      shrubMesh.setMatrixAt(i, shrubTransforms[i]);
      shrubMesh.setColorAt(i, new THREE.Color(shrubColors[i % shrubColors.length]));
    }
    shrubMesh.instanceMatrix.needsUpdate = true;
    if (shrubMesh.instanceColor) shrubMesh.instanceColor.needsUpdate = true;
    ctx.scene.add(shrubMesh);
    ctx.reflectHiddenMeshes.push(shrubMesh);
  }

  const boulderPlacements: Array<{ matrix: THREE.Matrix4 }> = [];
  const tmpDummy = new THREE.Object3D();
  for (let i = 0; i < 18; i++) {
    const bIdx = i % 2;
    const ang = (i / 18) * Math.PI * 2 + 0.19;
    const side: 1 | -1 = i % 2 === 0 ? 1 : -1;
    const { p, fwd, right } = ctx.sampleBeltwayFrame(bIdx, ang);
    const u = ctx.offsetUnit(p, right, side * (11.5 + (i % 3) * 3.2));
    const { lat, lon } = unitToLatLon(u);
    if (isNearRoad(lat, lon, 3.6) || ctx.isNearRoundabout(lat, lon, 2.5)) continue;
    const bPos = u.clone().multiplyScalar(PLANET_RADIUS - 0.12);
    const basis = surfaceBasis(bPos, fwd);
    tmpDummy.position.copy(bPos);
    tmpDummy.quaternion.copy(basis.quaternion);
    tmpDummy.rotateY((i * 1.9) % (Math.PI * 2));
    const sc = 0.72 + (i % 4) * 0.28;
    tmpDummy.scale.set(sc, sc * (0.85 + (i % 3) * 0.18), sc * 0.94);
    tmpDummy.updateMatrix();
    boulderPlacements.push({ matrix: tmpDummy.matrix.clone() });
  }
  return boulderPlacements;
}

export function createWorldPropsLoader(
  ctx: DistrictContext,
  boulderPlacements: Array<{ matrix: THREE.Matrix4 }>,
): { loadWorldProps: () => Promise<void>; syncInstancedProps: () => void } {
  const syncInstancedProps = (): void => {
    for (const b of ctx.instancedBindings) {
      let dirty = false;
      for (let i = 0; i < b.proxies.length; i++) {
        const proxy = b.proxies[i];
        const vis = proxy.visible ? 1 : 0;
        const base = i * 3;
        const px = proxy.position.x;
        const py = proxy.position.y;
        const pz = proxy.position.z;
        if (
          b.prevVis[i] === vis &&
          (vis === 0 || (b.prevPos[base] === px && b.prevPos[base + 1] === py && b.prevPos[base + 2] === pz))
        ) {
          continue;
        }
        b.prevVis[i] = vis;
        b.prevPos[base] = px;
        b.prevPos[base + 1] = py;
        b.prevPos[base + 2] = pz;
        dirty = true;
        if (vis === 0) {
          b.mesh.setMatrixAt(i, ctx.zeroScaleMat);
        } else {
          proxy.updateMatrix();
          ctx.tmpInstMat.multiplyMatrices(proxy.matrix, b.subLocalMatrix);
          b.mesh.setMatrixAt(i, ctx.tmpInstMat);
        }
      }
      if (dirty) {
        b.mesh.instanceMatrix.needsUpdate = true;
      }
    }
  };

  const loadWorldProps = async (): Promise<void> => {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(versionedAssetUrl('/assets/models/world_props.glb'));
      const byName = new Map<string, THREE.Object3D>();
      for (const child of gltf.scene.children) {
        byName.set(child.name, child);
      }

      const instancedNames: Array<[keyof typeof ctx.instancedSlots, string, boolean]> = [
        ['streetlight', 'PropStreetlamp', false],
        ['hydrant', 'PropHydrant', false],
        ['mailbox', 'PropMailbox', false],
        ['dumpster', 'PropDumpster', true],
      ];
      for (const [slotKey, nodeName, receiveSh] of instancedNames) {
        const node = byName.get(nodeName);
        const slots = ctx.instancedSlots[slotKey];
        if (!node || slots.length === 0) continue;
        const subs = extractSubMeshes(node);
        if (subs.length === 0) continue;
        const proxies = slots.map((s) => s.proxy);
        for (const s of slots) s.fallback.visible = false;
        for (const sub of subs) {
          const isStreetlampBulb =
            slotKey === 'streetlight' &&
            (/(bulb|glow|lens|glass|globe|fixture|emissive)/i.test(sub.name) ||
              ((sub.mat as THREE.MeshStandardMaterial).isMeshStandardMaterial &&
                ((sub.mat as THREE.MeshStandardMaterial).emissive?.r > 0.08 ||
                  (sub.mat as THREE.MeshStandardMaterial).emissive?.g > 0.08)));
          const im = new THREE.InstancedMesh(
            sub.geo,
            isStreetlampBulb ? ctx.mats.streetlampGlow : sub.mat,
            proxies.length,
          );
          im.name = `Instanced_${sub.name}`;
          im.castShadow = false;
          im.receiveShadow = isStreetlampBulb ? false : receiveSh;
          im.frustumCulled = false;
          ctx.scene.add(im);
          if (slotKey === 'hydrant' || slotKey === 'mailbox' || slotKey === 'dumpster') {
            ctx.reflectHiddenMeshes.push(im);
          }
          const prevVis = new Uint8Array(proxies.length);
          prevVis.fill(255);
          ctx.instancedBindings.push({
            mesh: im,
            proxies,
            subLocalMatrix: sub.localMat,
            prevVis,
            prevPos: new Float32Array(proxies.length * 3),
          });
        }
      }
      syncInstancedProps();

      const boulderNode = byName.get('PropBoulder');
      if (boulderNode && boulderPlacements.length > 0) {
        const subs = extractSubMeshes(boulderNode);
        if (subs.length > 0) {
          const sub = subs[0];
          const im = new THREE.InstancedMesh(sub.geo, sub.mat, boulderPlacements.length);
          im.name = 'Instanced_PropBoulder';
          im.castShadow = false;
          im.receiveShadow = true;
          im.frustumCulled = false;
          for (let i = 0; i < boulderPlacements.length; i++) {
            ctx.tmpInstMat.multiplyMatrices(boulderPlacements[i].matrix, sub.localMat);
            im.setMatrixAt(i, ctx.tmpInstMat);
          }
          im.instanceMatrix.needsUpdate = true;
          ctx.scene.add(im);
          ctx.reflectHiddenMeshes.push(im);
        }
      }

      const pumpNode = byName.get('PropGasPump');
      if (pumpNode) {
        const subs = extractSubMeshes(pumpNode);
        for (const slot of ctx.gasPumpSlots) {
          slot.fallback.visible = false;
          const holder = new THREE.Group();
          for (const sub of subs) {
            const m = new THREE.Mesh(sub.geo, sub.mat);
            m.applyMatrix4(sub.localMat);
            m.castShadow = false;
            m.receiveShadow = true;
            holder.add(m);
          }
          slot.proxy.add(holder);
        }
      }

      const canopyNode = byName.get('PropGasCanopy');
      if (canopyNode && ctx.canopyAnchorGroup) {
        if (ctx.canopyFallback) ctx.canopyFallback.visible = false;
        const subs = extractSubMeshes(canopyNode);
        const root = new THREE.Group();
        const restRoofY = 4.6;
        const roofPivot = new THREE.Group();
        roofPivot.position.set(0, restRoofY, 0);
        for (const sub of subs) {
          const m = new THREE.Mesh(sub.geo, sub.mat);
          m.applyMatrix4(sub.localMat);
          const isRoofPart = sub.name.includes('Roof') || sub.name.includes('Lights');
          if (isRoofPart) {
            m.position.y -= restRoofY;
            m.castShadow = sub.name.includes('Roof');
            m.receiveShadow = true;
            roofPivot.add(m);
          } else {
            m.castShadow = false;
            m.receiveShadow = true;
            root.add(m);
          }
        }
        root.add(roofPivot);
        ctx.canopyAnchorGroup.add(root);
        ctx.canopyRig = {
          root,
          roofPivot,
          restRoofY,
          pumpPositions: ctx.stationCanopyPumps,
          pos: ctx.canopyPos,
          right: ctx.canopyRight,
          forward: ctx.canopyForward,
          rampCooldown: 0,
        };
      }

      const barnNode = byName.get('PropBarn');
      const siloNode = byName.get('PropSilo');
      if (barnNode) {
        const barnSubs = extractSubMeshes(barnNode);
        const siloSubs = siloNode ? extractSubMeshes(siloNode) : [];
        for (const slot of ctx.barnSlots) {
          slot.fallback.visible = false;
          for (const sub of barnSubs) {
            const m = new THREE.Mesh(sub.geo, sub.mat);
            m.applyMatrix4(sub.localMat);
            m.castShadow = sub.name.includes('Timber');
            m.receiveShadow = true;
            slot.group.add(m);
          }
          if (siloSubs.length > 0) {
            slot.siloFallback.visible = false;
            for (const sub of siloSubs) {
              const m = new THREE.Mesh(sub.geo, sub.mat);
              m.applyMatrix4(sub.localMat);
              m.castShadow = false;
              m.receiveShadow = true;
              slot.siloPivot.add(m);
            }
          }
        }
      }

      const lhNode = byName.get('PropLighthouse');
      if (lhNode && ctx.lighthouseRig) {
        ctx.lighthouseRig.fallback.visible = false;
        const subs = extractSubMeshes(lhNode);
        for (const sub of subs) {
          let mat = sub.mat;
          if (sub.name.includes('Beacon') && (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
            ctx.lighthouseBeaconMat = (mat as THREE.MeshStandardMaterial).clone();
            mat = ctx.lighthouseBeaconMat;
          }
          const m = new THREE.Mesh(sub.geo, mat);
          m.applyMatrix4(sub.localMat);
          m.castShadow = sub.name.includes('Tower');
          m.receiveShadow = true;
          ctx.lighthouseRig.pivot.add(m);
        }
      }
    } catch (err) {
      console.warn('DistrictSpawner: world_props.glb unavailable, keeping procedural props', err);
    }
  };

  return { loadWorldProps, syncInstancedProps };
}
