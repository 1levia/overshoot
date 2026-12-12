/**
 * Row-major 3x3 2D affine matrix math matching Android `android.graphics.Matrix`
 * and Alight Motion's `Transform.java` / `GeometryKt.java` (re/notes/04-transform.md).
 */

import type { AmEvaluatedTransform, Matrix3x3, Vec2 } from '../types.js';

const DEG_TO_RAD = 0.01745329252;

export function identityMatrix3x3(): Matrix3x3 {
  return [1, 0, 0, 0, 1, 0, 0, 0, 1];
}

export function multiplyMatrix3x3(a: Matrix3x3, b: Matrix3x3): Matrix3x3 {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],

    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],

    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

export function invertMatrix3x3(m: Matrix3x3): Matrix3x3 | null {
  const m00 = m[0], m01 = m[1], m02 = m[2];
  const m10 = m[3], m11 = m[4], m12 = m[5];
  const m20 = m[6], m21 = m[7], m22 = m[8];

  const c00 = m11 * m22 - m12 * m21;
  const c01 = -(m10 * m22 - m12 * m20);
  const c02 = m10 * m21 - m11 * m20;

  const c10 = -(m01 * m22 - m02 * m21);
  const c11 = m00 * m22 - m02 * m20;
  const c12 = -(m00 * m21 - m01 * m20);

  const c20 = m01 * m12 - m02 * m11;
  const c21 = -(m00 * m12 - m02 * m10);
  const c22 = m00 * m11 - m01 * m10;

  const det = m00 * c00 + m01 * c01 + m02 * c02;
  if (!Number.isFinite(det) || Math.abs(det) <= 1e-18) {
    return null;
  }

  const invDet = 1.0 / det;
  return [
    c00 * invDet, c10 * invDet, c20 * invDet,
    c01 * invDet, c11 * invDet, c21 * invDet,
    c02 * invDet, c12 * invDet, c22 * invDet,
  ];
}

export function mapPoint(m: Matrix3x3, p: Vec2): Vec2 {
  const x = m[0] * p.x + m[1] * p.y + m[2];
  const y = m[3] * p.x + m[4] * p.y + m[5];
  const w = m[6] * p.x + m[7] * p.y + m[8];
  if (w !== 1 && w !== 0) {
    return { x: x / w, y: y / w };
  }
  return { x, y };
}

/**
 * 2D rotation clockwise in Y-down screen space matching `GeometryKt.rot` / `GeometryKt.rot2D`.
 */
export function rot2D(v: Vec2, degrees: number): Vec2 {
  const rad = degrees * DEG_TO_RAD;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: v.x * c - v.y * s,
    y: v.x * s + v.y * c,
  };
}

function makeTranslate(tx: number, ty: number): Matrix3x3 {
  return [1, 0, tx, 0, 1, ty, 0, 0, 1];
}

function makeScale(sx: number, sy: number): Matrix3x3 {
  return [sx, 0, 0, 0, sy, 0, 0, 0, 1];
}

function makeRotate(degrees: number): Matrix3x3 {
  const rad = degrees * DEG_TO_RAD;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

function makeSkew(kx: number, ky: number): Matrix3x3 {
  return [1, kx, 0, ky, 1, 0, 0, 0, 1];
}

/**
 * Builds the 2D affine matrix in exact Alight Motion `Transform.getMatrix()` order:
 * `T(loc) * T(piv) * R(rot) * S(sx, sy) * Skew(skx, sky) * T(-piv) * R(orient) * S(size, size)`
 */
export function transformToMatrix(t: AmEvaluatedTransform): Matrix3x3 {
  let m = makeTranslate(t.location.x, t.location.y);
  m = multiplyMatrix3x3(m, makeTranslate(t.pivot.x, t.pivot.y));
  m = multiplyMatrix3x3(m, makeRotate(t.rotation));
  m = multiplyMatrix3x3(m, makeScale(t.scale.x, t.scale.y));
  m = multiplyMatrix3x3(m, makeSkew(t.skew.x, t.skew.y));
  m = multiplyMatrix3x3(m, makeTranslate(-t.pivot.x, -t.pivot.y));
  m = multiplyMatrix3x3(m, makeRotate(t.orientation));
  m = multiplyMatrix3x3(m, makeScale(t.size, t.size));
  return m;
}

/**
 * Matches `Transform.getMatrixReverseRotation()` — identical to `transformToMatrix`
 * except `preSkew(skew.y, skew.x)` swaps the skew axes (re/notes/04-transform.md).
 */
export function transformToReverseRotationMatrix(t: AmEvaluatedTransform): Matrix3x3 {
  let m = makeTranslate(t.location.x, t.location.y);
  m = multiplyMatrix3x3(m, makeTranslate(t.pivot.x, t.pivot.y));
  m = multiplyMatrix3x3(m, makeRotate(t.rotation));
  m = multiplyMatrix3x3(m, makeScale(t.scale.x, t.scale.y));
  m = multiplyMatrix3x3(m, makeSkew(t.skew.y, t.skew.x));
  m = multiplyMatrix3x3(m, makeTranslate(-t.pivot.x, -t.pivot.y));
  m = multiplyMatrix3x3(m, makeRotate(t.orientation));
  m = multiplyMatrix3x3(m, makeScale(t.size, t.size));
  return m;
}

/**
 * Matches `Transform.getOptiMatrix(scaleX, scaleY, offX, offY)` used by dynamic precompose:
 * `parentTransform * S(scaleX, scaleY) * T(offX, offY) * transformToReverseRotationMatrix(t)`.
 */
export function transformToOptiMatrix(
  t: AmEvaluatedTransform,
  scaleX: number,
  scaleY: number,
  offX: number,
  offY: number,
  parentTransform?: Matrix3x3,
): Matrix3x3 {
  let m = makeScale(scaleX, scaleY);
  m = multiplyMatrix3x3(m, makeTranslate(offX, offY));
  m = multiplyMatrix3x3(m, transformToReverseRotationMatrix(t));
  if (parentTransform) {
    // GeometryKt.times(matrix, parentTransform) calls matrix.postConcat(parentTransform) => parentTransform * matrix
    m = multiplyMatrix3x3(parentTransform, m);
  }
  return m;
}

/**
 * Packs a row-major `Matrix3x3` into a 9-float `Float32Array` in row-major order.
 */
export function matrixToGlslMat3RowMajor(m: Matrix3x3): Float32Array {
  return new Float32Array(m);
}

/**
 * Packs a row-major `Matrix3x3` into a column-major 9-float `Float32Array`
 * suitable for WebGL2 `gl.uniformMatrix3fv(loc, false, data)`.
 */
export function matrixToGlslMat3ColMajor(m: Matrix3x3): Float32Array {
  return new Float32Array([
    m[0], m[3], m[6],
    m[1], m[4], m[7],
    m[2], m[5], m[8],
  ]);
}
