import * as THREE from 'three';

export const PLANET_RADIUS = 110.0;
export const PLANET_GRAVITY = 28.0;

export interface SurfaceBasis {
  up: THREE.Vector3;
  forward: THREE.Vector3;
  right: THREE.Vector3;
  quaternion: THREE.Quaternion;
}

const _mat4 = new THREE.Matrix4();

/** Convert spherical latitude (radians, -pi/2..pi/2) & longitude (-pi..pi) into a 3D point on Small Earth. */
export function surfacePoint(lat: number, lon: number, altitude = 0): THREE.Vector3 {
  const r = PLANET_RADIUS + altitude;
  const cosLat = Math.cos(lat);
  return new THREE.Vector3(
    r * cosLat * Math.cos(lon),
    r * Math.sin(lat),
    r * cosLat * Math.sin(lon),
  );
}

/**
 * Parallel-transport a forward direction onto a new surface normal without Euler singularities.
 * Guarantees a finite unit vector strictly orthogonal to `up`.
 */
export function parallelTransportForward(
  prevForward: THREE.Vector3,
  up: THREE.Vector3,
): THREE.Vector3 {
  const projected = prevForward.clone().addScaledVector(up, -prevForward.dot(up));
  if (projected.lengthSq() < 1e-8) {
    // Fallback axis guaranteed not collinear with `up`
    const ref = Math.abs(up.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    projected.crossVectors(ref, up);
  }
  return projected.normalize();
}

/**
 * Construct an orthonormal tangent basis where +Y = outward surface normal,
 * -Z = forward (Three.js glTF convention), and +X = right.
 */
export function surfaceBasis(position: THREE.Vector3, forwardHint: THREE.Vector3): SurfaceBasis {
  const up = position.lengthSq() > 1e-8 ? position.clone().normalize() : new THREE.Vector3(0, 1, 0);
  const forward = parallelTransportForward(forwardHint, up);
  const right = new THREE.Vector3().crossVectors(forward, up).normalize();
  // Basis matrix columns: (+X = right, +Y = up, +Z = -forward)
  const back = forward.clone().negate();
  _mat4.makeBasis(right, up, back);
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(_mat4);
  return { up, forward, right, quaternion };
}

/** Build a Three.js Matrix4 placing an object at (lat, lon, alt) facing a heading angle (radians) around local up. */
export function surfaceTransformMatrix(
  lat: number,
  lon: number,
  headingRad = 0,
  altitude = 0,
  scale: THREE.Vector3 | number = 1,
): THREE.Matrix4 {
  const pos = surfacePoint(lat, lon, altitude);
  const up = pos.clone().normalize();
  const northHint = new THREE.Vector3(0, 1, 0);
  const baseFwd = parallelTransportForward(northHint, up);
  const rotatedFwd = baseFwd.applyAxisAngle(up, headingRad).normalize();
  const basis = surfaceBasis(pos, rotatedFwd);
  const s = typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : scale;
  return new THREE.Matrix4().compose(pos, basis.quaternion, s);
}

/** Exact great-circle distance along the R=110m sphere surface in meters. */
export function greatCircleDistance(a: THREE.Vector3, b: THREE.Vector3): number {
  const lenA = a.length();
  const lenB = b.length();
  if (lenA < 1e-6 || lenB < 1e-6) return 0;
  const cosAngle = THREE.MathUtils.clamp(a.dot(b) / (lenA * lenB), -1, 1);
  return Math.acos(cosAngle) * PLANET_RADIUS;
}

/**
 * Signed tangent steering scalar in [-1, 1]: positive steers right, negative steers left
 * along the shortest great-circle direction from `pos` toward `targetPos`.
 */
export function tangentSteer(
  pos: THREE.Vector3,
  forward: THREE.Vector3,
  targetPos: THREE.Vector3,
): number {
  const up = pos.clone().normalize();
  const toTarget = targetPos.clone().sub(pos);
  const tangentDir = toTarget.addScaledVector(up, -toTarget.dot(up));
  if (tangentDir.lengthSq() < 1e-6) return 0;
  tangentDir.normalize();

  const fwd = parallelTransportForward(forward, up);
  const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
  const rightDot = tangentDir.dot(right);
  const fwdDot = tangentDir.dot(fwd);
  // If target is behind, commit strongly to whichever side turns faster
  if (fwdDot < -0.2) {
    return rightDot >= 0 ? 1 : -1;
  }
  return THREE.MathUtils.clamp(rightDot * 1.45, -1, 1);
}

/**
 * Project a 3D world point onto the player's local 2D circular radar in [-1, 1].
 * +y is straight ahead of the player, +x is right of the player.
 */
export function localRadarCoords(
  playerPos: THREE.Vector3,
  playerForward: THREE.Vector3,
  targetPos: THREE.Vector3,
  radarRange: number,
): { x: number; y: number } | null {
  const dist = greatCircleDistance(playerPos, targetPos);
  if (dist > radarRange) return null;
  const up = playerPos.clone().normalize();
  const fwd = parallelTransportForward(playerForward, up);
  const right = new THREE.Vector3().crossVectors(fwd, up).normalize();

  const delta = targetPos.clone().sub(playerPos);
  const tangent = delta.addScaledVector(up, -delta.dot(up));
  if (tangent.lengthSq() < 1e-6) return { x: 0, y: 0 };
  tangent.normalize();

  const normDist = dist / radarRange;
  return {
    x: tangent.dot(right) * normDist,
    y: tangent.dot(fwd) * normDist,
  };
}
