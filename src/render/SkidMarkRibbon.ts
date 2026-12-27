import * as THREE from 'three';
import { PLANET_RADIUS, surfaceBasis } from '../world/PlanetMath';

/**
 * Ring buffer of 280 pre-allocated InstancedMesh skid-mark quads stamped tangent
 * onto Small Earth: dark rubber during drifts, glowing orange steel scorch on bare rims!
 */
export class SkidMarkRibbon {
  readonly mesh: THREE.InstancedMesh;
  private readonly maxCount = 280;
  private cursor = 0;
  private readonly dummy = new THREE.Object3D();
  private readonly zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly colRubber = new THREE.Color(0x111317);
  private readonly colScorch = new THREE.Color(0xff5a00);
  private readonly _pos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    const geo = new THREE.PlaneGeometry(0.42, 1.35);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.maxCount);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.clear();
    scene.add(this.mesh);
  }

  stamp(worldPos: THREE.Vector3, forward: THREE.Vector3, isScorch: boolean): void {
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxCount;
    this._pos.copy(worldPos).normalize().multiplyScalar(PLANET_RADIUS + 0.048);
    const basis = surfaceBasis(this._pos, forward);
    this.dummy.position.copy(this._pos);
    this.dummy.quaternion.copy(basis.quaternion);
    this.dummy.scale.set(1, 1, 1);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(idx, this.dummy.matrix);
    this.mesh.setColorAt(idx, isScorch ? this.colScorch : this.colRubber);
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear(): void {
    this.cursor = 0;
    for (let i = 0; i < this.maxCount; i++) {
      this.mesh.setMatrixAt(i, this.zeroMatrix);
      this.mesh.setColorAt(i, this.colRubber);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}
