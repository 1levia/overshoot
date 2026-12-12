/**
 * Quaternion math matching Alight Motion's `Quaternion.java` and `QuaternionKt.java`
 * (re/notes/10-color.md).
 */

import type { Quaternion, Vec3 } from '../types.js';

const EPSILON_F = 1.1920929e-7;

export const IDENTITY_QUATERNION: Readonly<Quaternion> = { x: 0, y: 0, z: 0, w: 1 };

/**
 * Parses an AM XML quaternion string in exact `x,y,z,w` order (`QuaternionKt.toQuaternionOrNull`).
 * Returns `null` if there are not exactly 3 commas or if any component is not a finite number.
 */
export function parseQuaternion(str: string): Quaternion | null {
  const c1 = str.indexOf(',');
  if (c1 < 0) return null;
  const c2 = str.indexOf(',', c1 + 1);
  if (c2 < 0) return null;
  const c3 = str.indexOf(',', c2 + 1);
  if (c3 < 0) return null;
  const c4 = str.indexOf(',', c3 + 1);
  if (c4 >= 0) return null;

  const s0 = str.slice(0, c1).trim();
  const s1 = str.slice(c1 + 1, c2).trim();
  const s2 = str.slice(c2 + 1, c3).trim();
  const s3 = str.slice(c3 + 1).trim();
  if (!s0 || !s1 || !s2 || !s3) return null;

  const x = Number(s0);
  const y = Number(s1);
  const z = Number(s2);
  const w = Number(s3);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(w)) {
    return null;
  }

  return { x, y, z, w };
}

/**
 * Shortest-arc spherical linear interpolation matching `QuaternionKt.slerp`.
 * Flips `b` when `dot(a, b) < 0` and falls back to linear interpolation when
 * `dot > 1 - 1.1920929e-7`.
 */
export function slerpQuaternion(a: Quaternion, b: Quaternion, t: number): Quaternion {
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;

  let dot = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (dot < 0.0) {
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
    dot = -dot;
  }

  if (dot > 1.0 - EPSILON_F) {
    const omt = 1.0 - t;
    return {
      x: a.x * omt + bx * t,
      y: a.y * omt + by * t,
      z: a.z * omt + bz * t,
      w: a.w * omt + bw * t,
    };
  }

  const clampedDot = Math.min(dot, 1.0);
  const theta = Math.acos(clampedDot);
  const sinTheta = Math.sin(theta);
  const s0 = Math.sin((1.0 - t) * theta) / sinTheta;
  const s1 = Math.sin(t * theta) / sinTheta;

  return {
    x: a.x * s0 + bx * s1,
    y: a.y * s0 + by * s1,
    z: a.z * s0 + bz * s1,
    w: a.w * s0 + bw * s1,
  };
}

/**
 * Conjugate inverse matching `QuaternionKt.inverse` (assumes unit quaternion).
 */
export function quaternionInverse(q: Quaternion): Quaternion {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

/**
 * Converts a unit quaternion to a column-major 3x3 OpenGL matrix (`QuaternionKt.toMat3`).
 */
export function quaternionToMat3(q: Quaternion): Float32Array {
  const xx = q.x * q.x;
  const yy = q.y * q.y;
  const zz = q.z * q.z;
  const xz = q.x * q.z;
  const xy = q.x * q.y;
  const yz = q.y * q.z;
  const wx = q.w * q.x;
  const wy = q.w * q.y;
  const wz = q.w * q.z;

  return new Float32Array([
    1.0 - 2.0 * (yy + zz),
    2.0 * (xy + wz),
    2.0 * (xz - wy),
    2.0 * (xy - wz),
    1.0 - 2.0 * (zz + xx),
    2.0 * (yz + wx),
    2.0 * (xz + wy),
    2.0 * (yz - wx),
    1.0 - 2.0 * (xx + yy),
  ]);
}

/**
 * Converts a unit quaternion to a column-major 4x4 OpenGL matrix (`QuaternionKt.toMat4`).
 */
export function quaternionToMat4(q: Quaternion): Float32Array {
  const xx = q.x * q.x;
  const yy = q.y * q.y;
  const zz = q.z * q.z;
  const xz = q.x * q.z;
  const xy = q.x * q.y;
  const yz = q.y * q.z;
  const wx = q.w * q.x;
  const wy = q.w * q.y;
  const wz = q.w * q.z;

  return new Float32Array([
    1.0 - 2.0 * (yy + zz),
    2.0 * (xy + wz),
    2.0 * (xz - wy),
    0.0,
    2.0 * (xy - wz),
    1.0 - 2.0 * (zz + xx),
    2.0 * (yz + wx),
    0.0,
    2.0 * (xz + wy),
    2.0 * (yz - wx),
    1.0 - 2.0 * (xx + yy),
    0.0,
    0.0,
    0.0,
    0.0,
    1.0,
  ]);
}

/**
 * Rotates a 3D vector by a unit quaternion matching `QuaternionKt.rotate` / `Quaternion.times(Vector3D)`.
 */
export function rotateVec3ByQuaternion(v: Vec3, q: Quaternion): Vec3 {
  const cx = q.y * v.z - v.y * q.z;
  const cy = q.z * v.x - v.z * q.x;
  const cz = q.x * v.y - v.x * q.y;

  const ccx = q.y * cz - cy * q.z;
  const ccy = q.z * cx - cz * q.x;
  const ccz = q.x * cy - cx * q.y;

  return {
    x: v.x + 2.0 * (cx * q.w + ccx),
    y: v.y + 2.0 * (cy * q.w + ccy),
    z: v.z + 2.0 * (cz * q.w + ccz),
  };
}
