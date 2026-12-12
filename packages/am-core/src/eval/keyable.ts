/**
 * Keyframe evaluation, 120 Hz HZ/RPM frequency accumulation, `Smoothing.Auto`,
 * transform evaluation, and relative->absolute `KeyableCBKnot` path evaluation
 * (re/notes/03-keyframes.md, 07-shapes.md).
 */

import type {
  AmCBKnot,
  AmEvaluatedContour,
  AmEvaluatedTransform,
  AmGradientValue,
  AmKeyable,
  AmKeyableCBKnot,
  AmKeyframe,
  AmLayer,
  AmPathContour,
  AmProperty,
  AmPropertyType,
  AmPropertyValue,
  AmSceneMeta,
  AmTransform,
  Quaternion,
  SolidColor,
  Vec2,
  Vec3,
  Vec4,
} from '../types.js';
import { slerpQuaternion } from '../math/quaternion.js';
import { evaluateEasing } from './easing.js';

export interface KeyableEvalOptions {
  /** Disambiguates `Quaternion` vs `Vec4` and controls type-specific interpolation */
  valueType?: AmPropertyType;
  /** Optional 120 Hz frequency accumulation mode for scalar `HZ` / `RPM` parameters */
  accumMode?: 'hz' | 'rpm';
  /** Layer duration in seconds (required when `accumMode` is set) */
  durationSec?: number;
}

/**
 * Computes fractional layer time `t = (timeMs - startTime) / (endTime - startTime)`
 * matching `SceneElementKt.fractionalTime`.
 */
export function fractionalTime(
  layer: Pick<AmLayer, 'startTime' | 'endTime'>,
  timeMs: number,
): number {
  const duration = layer.endTime - layer.startTime;
  if (duration === 0) return 0;
  return (timeMs - layer.startTime) / duration;
}

/**
 * Inverse of `fractionalTime` matching `KeyableKt.sceneTimeFromLocalTime`.
 */
export function sceneTimeFromLocalTime(
  layer: Pick<AmLayer, 'startTime' | 'endTime'>,
  t: number,
): number {
  return Math.trunc(layer.startTime + (layer.endTime - layer.startTime) * t);
}

/**
 * Scans an UNSORTED keyframe array (without mutating it) for the keyframe with
 * `kf.t <= t` minimizing `t - kf.t`. Preserves out-of-range `t < 0` and `t > 1`.
 * Exact port of `KeyableKt.closestBeforeTime`.
 */
export function closestBeforeTime<T>(
  keyframes: readonly AmKeyframe<T>[],
  t: number,
): AmKeyframe<T> | null {
  let best: AmKeyframe<T> | null = null;
  for (let i = 0; i < keyframes.length; i++) {
    const kf = keyframes[i]!;
    if (kf.t <= t && (best === null || t - kf.t < t - best.t)) {
      best = kf;
    }
  }
  return best;
}

/**
 * Scans an UNSORTED keyframe array (without mutating it) for the keyframe with
 * `kf.t >= t` minimizing `|t - kf.t|`. Preserves out-of-range `t < 0` and `t > 1`.
 * Exact port of `KeyableKt.closestAfterTime`.
 */
export function closestAfterTime<T>(
  keyframes: readonly AmKeyframe<T>[],
  t: number,
): AmKeyframe<T> | null {
  let best: AmKeyframe<T> | null = null;
  let bestDist = Infinity;
  for (let i = 0; i < keyframes.length; i++) {
    const kf = keyframes[i]!;
    if (kf.t >= t) {
      const dist = Math.abs(t - kf.t);
      if (best === null || dist < bestDist) {
        best = kf;
        bestDist = dist;
      }
    }
  }
  return best;
}

function isSolidColor(v: unknown): v is SolidColor {
  return (
    typeof v === 'object' &&
    v !== null &&
    'r' in v &&
    'g' in v &&
    'b' in v &&
    'a' in v
  );
}

function isGradient(v: unknown): v is AmGradientValue {
  return (
    typeof v === 'object' &&
    v !== null &&
    'startColor' in v &&
    'endColor' in v &&
    'startPoint' in v &&
    'endPoint' in v
  );
}

function isVec4Like(v: unknown): v is Vec4 {
  return (
    typeof v === 'object' &&
    v !== null &&
    'x' in v &&
    'y' in v &&
    'z' in v &&
    'w' in v
  );
}

function isVec3Like(v: unknown): v is Vec3 {
  return (
    typeof v === 'object' &&
    v !== null &&
    'x' in v &&
    'y' in v &&
    'z' in v &&
    !('w' in v)
  );
}

function isVec2Like(v: unknown): v is Vec2 {
  return (
    typeof v === 'object' &&
    v !== null &&
    'x' in v &&
    'y' in v &&
    !('z' in v) &&
    !('w' in v)
  );
}

function lerpNumber(a: number, b: number, alpha: number): number {
  return a * (1.0 - alpha) + b * alpha;
}

function lerpSolidColor(a: SolidColor, b: SolidColor, alpha: number): SolidColor {
  return {
    r: lerpNumber(a.r, b.r, alpha),
    g: lerpNumber(a.g, b.g, alpha),
    b: lerpNumber(a.b, b.b, alpha),
    a: lerpNumber(a.a, b.a, alpha),
  };
}

function interpolateValue<T>(
  a: T,
  b: T,
  alpha: number,
  valueType?: AmPropertyType,
): T {
  if (typeof a === 'number' && typeof b === 'number') {
    return lerpNumber(a, b, alpha) as T;
  }

  if (isSolidColor(a) && isSolidColor(b)) {
    return lerpSolidColor(a, b, alpha) as T;
  }

  if (isVec4Like(a) && isVec4Like(b)) {
    if (valueType === 'quat') {
      return slerpQuaternion(a as Quaternion, b as Quaternion, alpha) as T;
    }
    return {
      x: lerpNumber(a.x, b.x, alpha),
      y: lerpNumber(a.y, b.y, alpha),
      z: lerpNumber(a.z, b.z, alpha),
      w: lerpNumber(a.w, b.w, alpha),
    } as T;
  }

  if (isVec3Like(a) && isVec3Like(b)) {
    return {
      x: lerpNumber(a.x, b.x, alpha),
      y: lerpNumber(a.y, b.y, alpha),
      z: lerpNumber(a.z, b.z, alpha),
    } as T;
  }

  if (isVec2Like(a) && isVec2Like(b)) {
    return {
      x: lerpNumber(a.x, b.x, alpha),
      y: lerpNumber(a.y, b.y, alpha),
    } as T;
  }

  if (isGradient(a) && isGradient(b)) {
    const stops =
      a.stops && b.stops && a.stops.length === b.stops.length
        ? a.stops.map((sa, idx) => {
            const sb = b.stops![idx]!;
            return {
              offset: lerpNumber(sa.offset, sb.offset, alpha),
              color: lerpSolidColor(sa.color, sb.color, alpha),
            };
          })
        : a.stops;
    return {
      type: a.type,
      startColor: lerpSolidColor(a.startColor, b.startColor, alpha),
      endColor: lerpSolidColor(a.endColor, b.endColor, alpha),
      startPoint: {
        x: lerpNumber(a.startPoint.x, b.startPoint.x, alpha),
        y: lerpNumber(a.startPoint.y, b.startPoint.y, alpha),
      },
      endPoint: {
        x: lerpNumber(a.endPoint.x, b.endPoint.x, alpha),
        y: lerpNumber(a.endPoint.y, b.endPoint.y, alpha),
      },
      stops,
    } as T;
  }

  // Non-interpolable types (boolean, string, etc.)
  return alpha < 1.0 ? a : b;
}

function hermiteScalar(p1: number, m1: number, p2: number, m2: number, s: number): number {
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;
  return h00 * p1 + h10 * m1 + h01 * p2 + h11 * m2;
}

function computeScalarVelocity(
  sorted: readonly AmKeyframe<number>[],
  index: number,
): number {
  const n = sorted.length;
  if (n < 2) return 0;
  if (index === 0) {
    const dt = sorted[1]!.t - sorted[0]!.t;
    return dt === 0 ? 0 : (sorted[1]!.value - sorted[0]!.value) / dt;
  }
  if (index === n - 1) {
    const dt = sorted[n - 1]!.t - sorted[n - 2]!.t;
    return dt === 0 ? 0 : (sorted[n - 1]!.value - sorted[n - 2]!.value) / dt;
  }
  const dt = sorted[index + 1]!.t - sorted[index - 1]!.t;
  return dt === 0 ? 0 : (sorted[index + 1]!.value - sorted[index - 1]!.value) / dt;
}

function evaluateAutoSmoothed<T>(
  keyframes: readonly AmKeyframe<T>[],
  t: number,
): T | null {
  if (keyframes.length < 3) {
    return null;
  }
  const sample = keyframes[0]!.value;
  const isNum = typeof sample === 'number';
  const isV2 = isVec2Like(sample);
  const isV3 = isVec3Like(sample);
  if (!isNum && !isV2 && !isV3) {
    return null;
  }

  const sorted = [...keyframes].sort((a, b) => a.t - b.t);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  if (t <= first.t) return first.value;
  if (t >= last.t) return last.value;

  let idx = 0;
  for (let i = 0; i < sorted.length - 1; i++) {
    if (t >= sorted[i]!.t && t <= sorted[i + 1]!.t) {
      idx = i;
      break;
    }
  }

  const k1 = sorted[idx]!;
  const k2 = sorted[idx + 1]!;
  const dt = k2.t - k1.t;
  if (dt === 0) return k1.value;

  const u = (t - k1.t) / dt;
  const alpha = evaluateEasing(k2.easing, u);

  if (isNum) {
    const numSorted = sorted as unknown as AmKeyframe<number>[];
    const m1 = computeScalarVelocity(numSorted, idx) * dt;
    const m2 = computeScalarVelocity(numSorted, idx + 1) * dt;
    return hermiteScalar(
      k1.value as number,
      m1,
      k2.value as number,
      m2,
      alpha,
    ) as T;
  }

  if (isV2) {
    const v2Sorted = sorted as unknown as AmKeyframe<Vec2>[];
    const xs = v2Sorted.map((kf) => ({ t: kf.t, value: kf.value.x }));
    const ys = v2Sorted.map((kf) => ({ t: kf.t, value: kf.value.y }));
    const x = hermiteScalar(
      xs[idx]!.value,
      computeScalarVelocity(xs, idx) * dt,
      xs[idx + 1]!.value,
      computeScalarVelocity(xs, idx + 1) * dt,
      alpha,
    );
    const y = hermiteScalar(
      ys[idx]!.value,
      computeScalarVelocity(ys, idx) * dt,
      ys[idx + 1]!.value,
      computeScalarVelocity(ys, idx + 1) * dt,
      alpha,
    );
    return { x, y } as T;
  }

  const v3Sorted = sorted as unknown as AmKeyframe<Vec3>[];
  const xs = v3Sorted.map((kf) => ({ t: kf.t, value: kf.value.x }));
  const ys = v3Sorted.map((kf) => ({ t: kf.t, value: kf.value.y }));
  const zs = v3Sorted.map((kf) => ({ t: kf.t, value: kf.value.z }));
  const x = hermiteScalar(
    xs[idx]!.value,
    computeScalarVelocity(xs, idx) * dt,
    xs[idx + 1]!.value,
    computeScalarVelocity(xs, idx + 1) * dt,
    alpha,
  );
  const y = hermiteScalar(
    ys[idx]!.value,
    computeScalarVelocity(ys, idx) * dt,
    ys[idx + 1]!.value,
    computeScalarVelocity(ys, idx + 1) * dt,
    alpha,
  );
  const z = hermiteScalar(
    zs[idx]!.value,
    computeScalarVelocity(zs, idx) * dt,
    zs[idx + 1]!.value,
    computeScalarVelocity(zs, idx + 1) * dt,
    alpha,
  );
  return { x, y, z } as T;
}

/**
 * Evaluates a keyable property at normalized layer time `t` (may be `< 0` or `> 1`).
 * End keyframe (`after`) owns the segment easing (`after.easing`).
 */
export function evaluateKeyable<T>(
  keyable: AmKeyable<T>,
  t: number,
  options?: KeyableEvalOptions,
): T {
  if (
    options?.accumMode &&
    options.durationSec !== undefined &&
    typeof keyable.value === 'number'
  ) {
    return evaluateKeyableAccum(
      keyable as unknown as AmKeyable<number>,
      t,
      options.durationSec,
      options.accumMode,
    ) as T;
  }

  if (!keyable.keyed || keyable.keyframes.length === 0) {
    return keyable.value;
  }

  if (keyable.smoothing && keyable.smoothing.toLowerCase() === 'auto') {
    const smoothed = evaluateAutoSmoothed(keyable.keyframes, t);
    if (smoothed !== null) {
      return smoothed;
    }
  }

  const before = closestBeforeTime(keyable.keyframes, t);
  const after = closestAfterTime(keyable.keyframes, t);

  if (before === null) {
    return after !== null ? after.value : keyable.value;
  }
  if (after === null) {
    return before.value;
  }
  if (before === after || after.t - before.t === 0) {
    return before.value;
  }

  const u = (t - before.t) / (after.t - before.t);
  const alpha = evaluateEasing(after.easing, u);
  return interpolateValue(before.value, after.value, alpha, options?.valueType);
}

/**
 * Discrete 120 Hz frequency accumulation for `SliderType.HZ` and `SliderType.RPM`
 * parameters, faithfully matching `UserParameterKt.valueAtTimeAccum` (re/notes/03-keyframes.md).
 */
export function evaluateKeyableAccum(
  keyable: AmKeyable<number>,
  t: number,
  durationSec: number,
  mode: 'hz' | 'rpm',
): number {
  const elapsed = durationSec * t;
  const nonKeyedFactor = mode === 'rpm' ? 6.0 : 1.0;

  if (!keyable.keyed || keyable.keyframes.length === 0) {
    const v0 = keyable.keyframes.length > 0 ? keyable.keyframes[0]!.value : keyable.value;
    return v0 * elapsed * nonKeyedFactor;
  }

  const divisor = mode === 'rpm' ? 20.0 : 120.0;
  const totalSteps = Math.round(durationSec * 120);
  const curSteps = Math.round(elapsed * 120);
  if (curSteps < 0 || totalSteps <= 0) {
    return 0.0;
  }

  let acc = 0.0;
  for (let i = 0; i <= curSteps; i++) {
    acc += evaluateKeyable(keyable, i / totalSteps) / divisor;
  }
  return acc;
}

/**
 * Evaluates an `AmProperty` at fractional time `t`, automatically applying
 * quaternion slerp for `type === 'quat'` and optional `HZ`/`RPM` accumulation.
 */
export function evaluateProperty(
  prop: AmProperty,
  t: number,
  options?: KeyableEvalOptions,
): AmPropertyValue {
  const keyable: AmKeyable<AmPropertyValue> = {
    value: prop.value,
    keyframes: prop.keyframes,
    keyed: prop.keyed,
    smoothing: prop.smoothing,
    animators: prop.animators,
  };
  return evaluateKeyable(keyable, t, {
    ...options,
    valueType: options?.valueType ?? prop.type,
  });
}

/**
 * Evaluates an `AmTransform` at fractional layer time `t`.
 * Per `re/notes/02-project-xml.md` and `TransformKt.keyableTransformFromXml`,
 * an omitted `<location>` tag defaults to `(0, 0, 0)` (AM serializes centered
 * layers with an explicit `<location>` tag and only omits it at origin).
 */
export function evaluateTransform(
  tr: AmTransform,
  t: number,
  _scene?: AmSceneMeta,
): AmEvaluatedTransform {
  const location = evaluateKeyable(tr.location, t);
  const pivot = evaluateKeyable(tr.pivot, t);
  const rotation = evaluateKeyable(tr.rotation, t);
  const scale = evaluateKeyable(tr.scale, t);
  const skew = evaluateKeyable(tr.skew, t);
  const opacity = evaluateKeyable(tr.opacity, t);
  const size = evaluateKeyable(tr.size, t);
  const orientation = evaluateKeyable(tr.orientation, t);
  const quat = tr.quat
    ? evaluateKeyable(tr.quat, t, { valueType: 'quat' })
    : undefined;

  return {
    location: { x: location.x, y: location.y, z: location.z },
    pivot: { x: pivot.x, y: pivot.y },
    rotation,
    scale: { x: scale.x, y: scale.y },
    skew: { x: skew.x, y: skew.y },
    opacity,
    size,
    orientation,
    ...(quat !== undefined ? { quat } : {}),
  };
}

/**
 * Evaluates a `KeyableCBKnot` at time `t`, converting RELATIVE `curveIn` / `curveOut`
 * handle offsets to ABSOLUTE coordinates by adding `p(t)` (`CubicBSplineKt.valueAtTime`,
 * re/notes/07-shapes.md).
 */
export function evaluateKeyableKnot(knot: AmKeyableCBKnot, t: number): AmCBKnot {
  const p = evaluateKeyable(knot.p, t);
  const result: AmCBKnot = { p: { x: p.x, y: p.y } };
  if (knot.curveIn !== undefined) {
    const relIn = evaluateKeyable(knot.curveIn, t);
    result.curveIn = { x: p.x + relIn.x, y: p.y + relIn.y };
  }
  if (knot.curveOut !== undefined) {
    const relOut = evaluateKeyable(knot.curveOut, t);
    result.curveOut = { x: p.x + relOut.x, y: p.y + relOut.y };
  }
  return result;
}

/**
 * Evaluates all contours of a keyable custom shape path at time `t`.
 */
export function evaluatePathContours(
  contours: readonly AmPathContour[],
  t: number,
): AmEvaluatedContour[] {
  return contours.map((contour) => ({
    closed: contour.closed,
    exclude: contour.exclude,
    knots: contour.knots.map((knot) => evaluateKeyableKnot(knot, t)),
  }));
}
