/**
 * Native repeat effect expansion & easing engine ported from Alight Motion's
 * `RepeatEasingKt.java` and `SceneElementRenderingKt.renderWithRepeat`
 * (re/notes/05-render-pipeline.md).
 */

import type {
  AmEffect,
  AmEvaluatedTransform,
  AmLayer,
  AmProperty,
  AmPropertyValue,
  AmRepeatCopy,
  SolidColor,
  Vec2,
} from '../types.js';
import { simplexNoise3D } from '../math/simplexNoise.js';
import { solveCubicBezier } from './easing.js';
import { evaluateProperty, fractionalTime } from './keyable.js';

export const REPEAT_EFFECT_IDS = [
  'com.alightcreative.effects.repeat',
  'com.alightcreative.effects.repeat.line',
  'com.alightcreative.effects.repeat.grid',
  'com.alightcreative.effects.repeat.radial',
  'com.alightcreative.effects.repeat.scatter',
  'com.alightcreative.effects.repeat.path',
  'com.alightcreative.effects.repeat.echokf',
] as const;

export type RepeatEffectId = (typeof REPEAT_EFFECT_IDS)[number];

export interface RepeatEasingParams {
  start?: number;
  end?: number;
  phase?: number;
  /** 0 = RAMP, 1 = SQUARE, 2 = SMOOTH, 3 = TRIANGLE */
  shape?: number;
  seed?: number;
  randomOrder?: boolean;
  invert?: boolean;
  easeIn?: number;
  easeOut?: number;
  overlap?: number;
}

export type RepeatPropEvaluator = (prop: AmProperty, t: number) => AmPropertyValue;

export interface RepeatPathSample {
  x: number;
  y: number;
  tanX: number;
  tanY: number;
}

export interface RepeatExpandOptions {
  /** Scene framerate in frames per hundred seconds (default `6000` = 60 fps) */
  fphs?: number;
  /** Optional normalized `[0..1)` path sampler for `com.alightcreative.effects.repeat.path` */
  pathSampler?: (distNorm: number) => RepeatPathSample;
}

const WHITE: SolidColor = { r: 1, g: 1, b: 1, a: 1 };
const ZERO_VEC2: Vec2 = { x: 0, y: 0 };

const TFX_SHAPE_RAMP = 0;
const TFX_SHAPE_SQUARE = 1;
const TFX_SHAPE_SMOOTH = 2;
const TFX_SHAPE_TRIANGLE = 3;

const RAD_TO_DEG_AM = 57.2958;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function mix(a: number, b: number, t: number): number {
  return a * (1.0 - t) + b * t;
}

function mixColor(a: SolidColor, b: SolidColor, t: number): SolidColor {
  return {
    r: mix(a.r, b.r, t),
    g: mix(a.g, b.g, t),
    b: mix(a.b, b.b, t),
    a: mix(a.a, b.a, t),
  };
}

function cloneTransform(t: AmEvaluatedTransform): AmEvaluatedTransform {
  return {
    location: { x: t.location.x, y: t.location.y, z: t.location.z },
    pivot: { x: t.pivot.x, y: t.pivot.y },
    rotation: t.rotation,
    scale: { x: t.scale.x, y: t.scale.y },
    skew: { x: t.skew.x, y: t.skew.y },
    opacity: t.opacity,
    size: t.size,
    orientation: t.orientation,
    ...(t.quat ? { quat: { ...t.quat } } : {}),
  };
}

/**
 * Exact 48-bit `java.util.Random` LCG matching Kotlin `CollectionsKt.shuffled(list, Random(seed))`.
 */
class JavaRandom {
  private static readonly MULTIPLIER = 0x5deece66dn;
  private static readonly ADDEND = 0xbn;
  private static readonly MASK = (1n << 48n) - 1n;

  private seed: bigint;

  constructor(initialSeed: bigint) {
    this.seed = (initialSeed ^ JavaRandom.MULTIPLIER) & JavaRandom.MASK;
  }

  private next(bits: number): number {
    this.seed = (this.seed * JavaRandom.MULTIPLIER + JavaRandom.ADDEND) & JavaRandom.MASK;
    return Number(this.seed >> BigInt(48 - bits));
  }

  nextInt(bound: number): number {
    if (bound <= 0) {
      throw new RangeError('bound must be positive');
    }
    if ((bound & -bound) === bound) {
      // Exact Java power-of-two fast path: (int)((bound * (long)next(31)) >> 31)
      return Number((BigInt(bound) * BigInt(this.next(31))) >> 31n);
    }
    while (true) {
      const bits = this.next(31);
      const val = bits % bound;
      if (bits - val + (bound - 1) >= 0) {
        return val;
      }
    }
  }
}

function shuffleWithJavaRandom(arr: number[], seedFloat: number): number[] {
  // Exact Java expression: (long) (15234322 + (35432882176L * fFloatValue4))
  // In Kotlin/JVM, `Long * Float` promotes to Float, added to Int (as Float), then cast to Long.
  const prodF = Math.fround(35432882176 * Math.fround(seedFloat));
  const sumF = Math.fround(15234322 + prodF);
  const seedLong = BigInt(Math.trunc(sumF));
  const rng = new JavaRandom(seedLong);

  const out = [...arr];
  // java.util.Collections.shuffle(list, rnd): Fisher-Yates descending
  for (let i = out.length; i > 1; i--) {
    const j = rng.nextInt(i);
    const tmp = out[i - 1]!;
    out[i - 1] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

/**
 * Returns `true` if `id` is one of Alight Motion's 7 native repeat effects
 * (`SceneElementRenderingKt.getNeedsSpecialCaseRender`).
 */
export function isRepeatEffectId(id: string): boolean {
  return id.startsWith('com.alightcreative.effects.repeat');
}

/**
 * Computes `[startColor, endColor]` range for repeat copy color interpolation
 * (`RepeatEasingKt.computeRepeatBlend`).
 */
export function computeRepeatBlend(
  blend: number,
  baseColor: SolidColor,
  blendColor: SolidColor,
): [SolidColor, SolidColor] {
  if (blend <= 0.0) {
    return [baseColor, baseColor];
  }
  if (blend <= 1.0) {
    return [baseColor, mixColor(baseColor, blendColor, blend)];
  }
  return [mixColor(baseColor, blendColor, blend - 1.0), blendColor];
}

/**
 * Evaluates eased per-copy progress across `0 .. count - 1` matching
 * `RepeatEasingKt.repeatWithEasing` (re/notes/05-render-pipeline.md).
 */
export function repeatWithEasing(
  count: number,
  params: RepeatEasingParams,
  cb: (index: number, baseProgress: number, interpProgress: number) => void,
): void {
  const n = Math.max(0, Math.trunc(count));
  if (n === 0) return;

  const start = params.start ?? 0.0;
  const end = params.end ?? 1.0;
  const phase = params.phase ?? 0.0;
  const shape = params.shape ?? TFX_SHAPE_RAMP;
  const seed = params.seed ?? 0.0;
  const randomOrder = params.randomOrder ?? false;
  const invert = params.invert ?? false;
  const easeIn = params.easeIn ?? 0.0;
  const easeOut = params.easeOut ?? 0.0;
  const overlap = (params.overlap ?? 0.0) + 1.0;

  const totalSpan = 2.0 * overlap + n - 1.0;
  const step = 1.0 / totalSpan;

  let indices: number[] = Array.from({ length: n }, (_, idx) => idx);
  if (randomOrder) {
    indices = shuffleWithJavaRandom(indices, seed);
  }

  for (let i = 0; i < n; i++) {
    const pos = (indices[i]! + overlap) / totalSpan + phase;
    const width = step * overlap;
    const center = pos + width / 2.0;

    let val: number;
    if (shape === TFX_SHAPE_SQUARE) {
      const a = clamp((pos - start) / width, 0.0, 1.0);
      const b = clamp((end - pos) / width, 0.0, 1.0);
      val = start < end ? Math.min(a, b) : 1.0 - Math.max(a, b);
    } else if (shape === TFX_SHAPE_SMOOTH) {
      if (center >= start && center <= end && end !== start) {
        const u = (center - start) / (end - start) - 0.5;
        val = Math.pow(2.71828, -Math.pow(u * 2.0 * Math.PI, 2.0) / 2.0);
      } else {
        val = 0.0;
      }
    } else if (shape === TFX_SHAPE_TRIANGLE) {
      if (center >= start && center <= end && end !== start) {
        const u = (center - start) / (end - start);
        val = u < 0.5 ? u * 2.0 : (1.0 - u) * 2.0;
      } else {
        val = 0.0;
      }
    } else if (shape === TFX_SHAPE_RAMP) {
      const denom = clamp(end - start, 0.0, 1.0);
      val = denom === 0.0 ? (center >= start ? 1.0 : 0.0) : (center - start) / denom;
    } else {
      val = 0.0;
    }

    const baseProgress = n <= 1 ? 0.0 : i / (n - 1.0);

    if (easeIn !== 0.0 || easeOut !== 0.0) {
      val = solveCubicBezier(
        Math.max(easeIn / 2.0, 0.0),
        Math.max(-easeIn / 2.0, 0.0),
        1.0 - Math.max(0.0, easeOut / 2.0),
        1.0 - Math.max(0.0, -easeOut / 2.0),
        val,
      );
    }

    if (invert) {
      val = 1.0 - val;
    }

    cb(i, baseProgress, clamp(val, 0.0, 1.0));
  }
}

function getPropFloat(
  effect: AmEffect,
  name: string,
  t: number,
  evalProp: RepeatPropEvaluator,
  fallback: number,
): number {
  const prop = effect.properties[name];
  if (!prop) return fallback;
  const val = evalProp(prop, t);
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function getPropBool(
  effect: AmEffect,
  name: string,
  t: number,
  evalProp: RepeatPropEvaluator,
  fallback: boolean,
): boolean {
  const prop = effect.properties[name];
  if (!prop) return fallback;
  const val = evalProp(prop, t);
  return typeof val === 'boolean' ? val : fallback;
}

function getPropVec2(
  effect: AmEffect,
  name: string,
  t: number,
  evalProp: RepeatPropEvaluator,
  fallback: Vec2,
): Vec2 {
  const prop = effect.properties[name];
  if (!prop) return fallback;
  const val = evalProp(prop, t);
  if (typeof val === 'object' && val !== null && 'x' in val && 'y' in val) {
    return { x: val.x, y: val.y };
  }
  return fallback;
}

function getPropColor(
  effect: AmEffect,
  name: string,
  t: number,
  evalProp: RepeatPropEvaluator,
  fallback: SolidColor,
): SolidColor {
  const prop = effect.properties[name];
  if (!prop) return fallback;
  const val = evalProp(prop, t);
  if (
    typeof val === 'object' &&
    val !== null &&
    'r' in val &&
    'g' in val &&
    'b' in val &&
    'a' in val
  ) {
    return { r: val.r, g: val.g, b: val.b, a: val.a };
  }
  return fallback;
}

function extractEasingParams(
  effect: AmEffect,
  t: number,
  evalProp: RepeatPropEvaluator,
): RepeatEasingParams {
  return {
    start: getPropFloat(effect, 'start', t, evalProp, 0.0),
    end: getPropFloat(effect, 'end', t, evalProp, 1.0),
    phase: getPropFloat(effect, 'phase', t, evalProp, 0.0),
    shape: Math.trunc(getPropFloat(effect, 'shape', t, evalProp, 0)),
    seed: getPropFloat(effect, 'seed', t, evalProp, 0.0),
    randomOrder: getPropBool(effect, 'randomOrder', t, evalProp, false),
    invert: getPropBool(effect, 'invert', t, evalProp, false),
    easeIn: getPropFloat(effect, 'easeIn', t, evalProp, 0.0),
    easeOut: getPropFloat(effect, 'easeOut', t, evalProp, 0.0),
    overlap: getPropFloat(effect, 'overlap', t, evalProp, 0.0),
  };
}

function expandSingleRepeat(
  effect: AmEffect,
  parentCopy: AmRepeatCopy,
  t: number,
  evalProp: RepeatPropEvaluator,
  options?: RepeatExpandOptions,
): AmRepeatCopy[] {
  const out: AmRepeatCopy[] = [];
  const baseFill = parentCopy.fillColor ?? WHITE;
  const easingParams = extractEasingParams(effect, t, evalProp);

  switch (effect.id) {
    case 'com.alightcreative.effects.repeat.scatter': {
      const count = Math.round(getPropFloat(effect, 'count', t, evalProp, 1.0));
      const radius = getPropFloat(effect, 'radius', t, evalProp, 0.0);
      const evolution = getPropFloat(effect, 'evolution', t, evalProp, 0.0);
      const scatterSeed = getPropFloat(effect, 'scatterSeed', t, evalProp, 0.0);
      const angle = getPropFloat(effect, 'angle', t, evalProp, 0.0);
      const scaleParam = getPropFloat(effect, 'scale', t, evalProp, 1.0);
      const alphaParam = getPropFloat(effect, 'alpha', t, evalProp, 1.0);
      const blend = getPropFloat(effect, 'blend', t, evalProp, 0.0);
      const colorAltCopies = getPropBool(effect, 'colorAltCopies', t, evalProp, false);
      const fillParam = getPropColor(effect, 'fillColor', t, evalProp, WHITE);
      const offset = getPropVec2(effect, 'offset', t, evalProp, ZERO_VEC2);
      const [startColor, endColor] = computeRepeatBlend(blend, baseFill, fillParam);

      repeatWithEasing(count, easingParams, (i, baseProgress, interpProgress) => {
        const tf = cloneTransform(parentCopy.transform);
        // Exact constants from SceneElementRenderingKt.renderWithRepeat$lambda$36
        const dx =
          simplexNoise3D(
            evolution,
            0.31 + 24791.93781 * scatterSeed,
            231571.93341 * i,
          ) * radius;
        const dy =
          simplexNoise3D(
            evolution,
            0.25 + 30452.37729 * scatterSeed,
            733243.74533 * i,
          ) * radius;

        tf.location.x += dx + offset.x * interpProgress;
        tf.location.y += dy + offset.y * interpProgress;
        const sMix = mix(1.0, scaleParam, interpProgress);
        tf.scale.x *= sMix;
        tf.scale.y *= sMix;
        tf.rotation += angle * interpProgress;
        tf.opacity *= mix(1.0, alphaParam, interpProgress);

        const copyColor =
          colorAltCopies && i % 2 === 1
            ? baseFill
            : mixColor(startColor, endColor, interpProgress);

        out.push({
          index: i,
          baseProgress,
          interpProgress,
          timeOffsetMs: parentCopy.timeOffsetMs,
          transform: tf,
          fillColor: copyColor,
        });
      });
      return out;
    }

    case 'com.alightcreative.effects.repeat.line': {
      const count = Math.round(getPropFloat(effect, 'count', t, evalProp, 1.0));
      const position = getPropVec2(effect, 'position', t, evalProp, ZERO_VEC2);
      const angle = getPropFloat(effect, 'angle', t, evalProp, 0.0);
      const scaleParam = getPropFloat(effect, 'scale', t, evalProp, 1.0);
      const alphaParam = getPropFloat(effect, 'alpha', t, evalProp, 1.0);
      const blend = getPropFloat(effect, 'blend', t, evalProp, 0.0);
      const colorAltCopies = getPropBool(effect, 'colorAltCopies', t, evalProp, false);
      const fillParam = getPropColor(effect, 'fillColor', t, evalProp, WHITE);
      const offset = getPropVec2(effect, 'offset', t, evalProp, ZERO_VEC2);
      const [startColor, endColor] = computeRepeatBlend(blend, baseFill, fillParam);

      repeatWithEasing(count, easingParams, (i, baseProgress, interpProgress) => {
        const tf = cloneTransform(parentCopy.transform);
        tf.location.x += position.x * baseProgress + offset.x * interpProgress;
        tf.location.y += position.y * baseProgress + offset.y * interpProgress;
        const sMix = mix(1.0, scaleParam, interpProgress);
        tf.scale.x *= sMix;
        tf.scale.y *= sMix;
        tf.rotation += angle * interpProgress;
        tf.opacity *= mix(1.0, alphaParam, interpProgress);

        const copyColor =
          colorAltCopies && i % 2 === 1
            ? baseFill
            : mixColor(startColor, endColor, interpProgress);

        out.push({
          index: i,
          baseProgress,
          interpProgress,
          timeOffsetMs: parentCopy.timeOffsetMs,
          transform: tf,
          fillColor: copyColor,
        });
      });
      return out;
    }

    case 'com.alightcreative.effects.repeat.grid': {
      const gridSize = Math.max(0, Math.round(getPropFloat(effect, 'count', t, evalProp, 1.0)));
      const position = getPropVec2(effect, 'position', t, evalProp, ZERO_VEC2);
      const stagger = getPropFloat(effect, 'stagger', t, evalProp, 0.0);
      const angle = getPropFloat(effect, 'angle', t, evalProp, 0.0);
      const scaleParam = getPropFloat(effect, 'scale', t, evalProp, 1.0);
      const alphaParam = getPropFloat(effect, 'alpha', t, evalProp, 1.0);
      const blend = getPropFloat(effect, 'blend', t, evalProp, 0.0);
      const colorAltCopies = getPropBool(effect, 'colorAltCopies', t, evalProp, false);
      const fillParam = getPropColor(effect, 'fillColor', t, evalProp, WHITE);
      const offset = getPropVec2(effect, 'offset', t, evalProp, ZERO_VEC2);
      const [startColor, endColor] = computeRepeatBlend(blend, baseFill, fillParam);

      repeatWithEasing(gridSize * gridSize, easingParams, (i, baseProgress, interpProgress) => {
        const row = Math.floor(i / gridSize);
        const col = i - row * gridSize;
        const tf = cloneTransform(parentCopy.transform);
        tf.location.x +=
          position.x * (col / gridSize) + (row % 2) * stagger + offset.x * interpProgress;
        tf.location.y += position.y * (row / gridSize) + offset.y * interpProgress;
        const sMix = mix(1.0, scaleParam, interpProgress);
        tf.scale.x *= sMix;
        tf.scale.y *= sMix;
        tf.rotation += angle * interpProgress;
        tf.opacity *= mix(1.0, alphaParam, interpProgress);

        const copyColor =
          colorAltCopies && i % 2 === 1
            ? baseFill
            : mixColor(startColor, endColor, interpProgress);

        out.push({
          index: i,
          baseProgress,
          interpProgress,
          timeOffsetMs: parentCopy.timeOffsetMs,
          transform: tf,
          fillColor: copyColor,
        });
      });
      return out;
    }

    case 'com.alightcreative.effects.repeat.radial': {
      const count = Math.max(0, Math.round(getPropFloat(effect, 'count', t, evalProp, 1.0)));
      const radius = getPropFloat(effect, 'radius', t, evalProp, 0.0);
      const baseScale = getPropFloat(effect, 'baseScale', t, evalProp, 1.0);
      const startAngle = getPropFloat(effect, 'startAngle', t, evalProp, 0.0);
      const sweep = getPropFloat(effect, 'sweep', t, evalProp, 0.0);
      const angle = getPropFloat(effect, 'angle', t, evalProp, 0.0);
      const orientationParam = getPropFloat(effect, 'orientation', t, evalProp, 0.0);
      const scaleParam = getPropFloat(effect, 'scale', t, evalProp, 1.0);
      const alphaParam = getPropFloat(effect, 'alpha', t, evalProp, 1.0);
      const blend = getPropFloat(effect, 'blend', t, evalProp, 0.0);
      const colorAltCopies = getPropBool(effect, 'colorAltCopies', t, evalProp, false);
      const fillParam = getPropColor(effect, 'fillColor', t, evalProp, WHITE);
      const offset = getPropVec2(effect, 'offset', t, evalProp, ZERO_VEC2);
      const [startColor, endColor] = computeRepeatBlend(blend, baseFill, fillParam);

      repeatWithEasing(count, easingParams, (i, baseProgress, interpProgress) => {
        const tf = cloneTransform(parentCopy.transform);
        // Exact order from SceneElementRenderingKt.renderWithRepeat$lambda$39
        tf.pivot.y -= radius;
        tf.orientation += orientationParam + angle * interpProgress;
        tf.size *= baseScale;
        tf.location.x += offset.x * interpProgress;
        tf.location.y += offset.y * interpProgress + radius;
        const sMix = mix(1.0, scaleParam, interpProgress);
        tf.scale.x *= sMix;
        tf.scale.y *= sMix;
        tf.rotation +=
          startAngle - sweep / 2.0 + (sweep - sweep / Math.max(count, 1)) * baseProgress;
        tf.opacity *= mix(1.0, alphaParam, interpProgress);

        const copyColor =
          colorAltCopies && i % 2 === 1
            ? baseFill
            : mixColor(startColor, endColor, interpProgress);

        out.push({
          index: i,
          baseProgress,
          interpProgress,
          timeOffsetMs: parentCopy.timeOffsetMs,
          transform: tf,
          fillColor: copyColor,
        });
      });
      return out;
    }

    case 'com.alightcreative.effects.repeat.path': {
      const count = Math.round(getPropFloat(effect, 'count', t, evalProp, 1.0));
      const startPos = getPropFloat(effect, 'startPos', t, evalProp, 0.0);
      const pathPhase = getPropFloat(effect, 'pathPhase', t, evalProp, 0.0);
      const endPos = getPropFloat(effect, 'endPos', t, evalProp, 1.0);
      const angle = getPropFloat(effect, 'angle', t, evalProp, 0.0);
      const scaleParam = getPropFloat(effect, 'scale', t, evalProp, 1.0);
      const alphaParam = getPropFloat(effect, 'alpha', t, evalProp, 1.0);
      const blend = getPropFloat(effect, 'blend', t, evalProp, 0.0);
      const colorAltCopies = getPropBool(effect, 'colorAltCopies', t, evalProp, false);
      const tangent = getPropBool(effect, 'tangent', t, evalProp, false);
      const fillParam = getPropColor(effect, 'fillColor', t, evalProp, WHITE);
      const offset = getPropVec2(effect, 'offset', t, evalProp, ZERO_VEC2);
      const [startColor, endColor] = computeRepeatBlend(blend, baseFill, fillParam);
      const pathSampler = options?.pathSampler;

      repeatWithEasing(count, easingParams, (i, baseProgress, interpProgress) => {
        const tf = cloneTransform(parentCopy.transform);
        let tangentAngle = 0.0;
        if (pathSampler) {
          const distNorm =
            (startPos + (endPos - startPos) * baseProgress + (pathPhase + 1000.0)) % 1.0;
          const sample = pathSampler(distNorm < 0 ? distNorm + 1.0 : distNorm);
          tf.location.x = sample.x + offset.x * interpProgress;
          tf.location.y = sample.y + offset.y * interpProgress;
          if (tangent) {
            tangentAngle = -Math.atan2(sample.tanX, sample.tanY) * RAD_TO_DEG_AM;
          }
        } else {
          tf.location.x += offset.x * interpProgress;
          tf.location.y += offset.y * interpProgress;
        }
        const sMix = mix(1.0, scaleParam, interpProgress);
        tf.scale.x *= sMix;
        tf.scale.y *= sMix;
        tf.rotation += tangentAngle + angle * interpProgress;
        tf.opacity *= mix(1.0, alphaParam, interpProgress);

        const copyColor =
          colorAltCopies && i % 2 === 1
            ? baseFill
            : mixColor(startColor, endColor, interpProgress);

        out.push({
          index: i,
          baseProgress,
          interpProgress,
          timeOffsetMs: parentCopy.timeOffsetMs,
          transform: tf,
          fillColor: copyColor,
        });
      });
      return out;
    }

    case 'com.alightcreative.effects.repeat.echokf': {
      const count = Math.max(0, Math.round(getPropFloat(effect, 'count', t, evalProp, 1.0)));
      const seconds = getPropFloat(effect, 'seconds', t, evalProp, 0.5);
      const alphaParam = getPropFloat(effect, 'alpha', t, evalProp, 1.0);
      const mode = Math.trunc(getPropFloat(effect, 'mode', t, evalProp, 1));

      if (mode === 0) {
        out.push({
          index: 0,
          baseProgress: 1.0,
          interpProgress: 1.0,
          timeOffsetMs: parentCopy.timeOffsetMs,
          transform: cloneTransform(parentCopy.transform),
          fillColor: parentCopy.fillColor,
        });
      }

      for (let i = 0; i < count; i++) {
        const frac = (mode === 0 ? count - 1 - i : i) / Math.max(count, 1);
        const copyAlpha = mix(alphaParam, 1.0, frac);
        if (copyAlpha <= 0.0) continue;
        const lagMs = -Math.trunc((1.0 - frac) * seconds * 1000.0);
        const tf = cloneTransform(parentCopy.transform);
        if (copyAlpha < 1.0) {
          tf.opacity *= copyAlpha;
        }
        out.push({
          index: mode === 0 ? i + 1 : i,
          baseProgress: frac,
          interpProgress: frac,
          timeOffsetMs: parentCopy.timeOffsetMs + lagMs,
          transform: tf,
          fillColor: parentCopy.fillColor,
        });
      }

      if (mode === 1) {
        out.push({
          index: count,
          baseProgress: 1.0,
          interpProgress: 1.0,
          timeOffsetMs: parentCopy.timeOffsetMs,
          transform: cloneTransform(parentCopy.transform),
          fillColor: parentCopy.fillColor,
        });
      }
      return out;
    }

    case 'com.alightcreative.effects.repeat': {
      const count = Math.max(0, Math.round(getPropFloat(effect, 'count', t, evalProp, 1.0)));
      const timeStep = getPropFloat(effect, 'time', t, evalProp, 0.0);
      const angleStep = getPropFloat(effect, 'angle', t, evalProp, 0.0);
      const scaleStep = getPropFloat(effect, 'scale', t, evalProp, 1.0);
      const offsetStep = getPropVec2(effect, 'offset', t, evalProp, ZERO_VEC2);
      const alphaStep = getPropFloat(effect, 'alpha', t, evalProp, 1.0);
      const fphs = options?.fphs ?? 6000;

      let curOffsetX = 0.0;
      let curOffsetY = 0.0;
      let curScale = 1.0;
      let curAngle = 0.0;
      let curAlpha = 1.0;
      let curTime = 0.0;

      for (let i = 0; i < count; i++) {
        if (curAlpha > 0.0) {
          const tf = cloneTransform(parentCopy.transform);
          tf.location.x += curOffsetX;
          tf.location.y += curOffsetY;
          tf.scale.x *= curScale;
          tf.scale.y *= curScale;
          tf.rotation += curAngle;
          tf.opacity *= curAlpha;

          const lagMs = curTime < 1e-5 ? 0 : -Math.round((curTime * 100000.0) / Math.max(1, fphs));
          const progress = count <= 1 ? 0.0 : i / (count - 1.0);
          out.push({
            index: i,
            baseProgress: progress,
            interpProgress: progress,
            timeOffsetMs: parentCopy.timeOffsetMs + lagMs,
            transform: tf,
            fillColor: parentCopy.fillColor,
          });
        }
        curOffsetX += offsetStep.x;
        curOffsetY += offsetStep.y;
        curScale *= scaleStep;
        curAngle += angleStep;
        curAlpha -= 1.0 - alphaStep;
        curTime += timeStep;
      }
      return out;
    }

    default:
      return [parentCopy];
  }
}

/**
 * Recursively expands all active (non-hidden) repeat effects on `layer` into concrete
 * copy descriptors matching `SceneElementRenderingKt.renderWithRepeat`.
 */
export function expandRepeatEffects(
  layer: AmLayer,
  baseTransform: AmEvaluatedTransform,
  baseFillColor: SolidColor | undefined,
  timeMs: number,
  evalProp: RepeatPropEvaluator = (prop, t) => evaluateProperty(prop, t),
  options?: RepeatExpandOptions,
): AmRepeatCopy[] {
  const repeatEffects = layer.effects.filter(
    (eff) => !eff.hidden && isRepeatEffectId(eff.id),
  );

  const rootCopy: AmRepeatCopy = {
    index: 0,
    baseProgress: 0,
    interpProgress: 0,
    timeOffsetMs: 0,
    transform: cloneTransform(baseTransform),
    fillColor: baseFillColor,
  };

  if (repeatEffects.length === 0) {
    return [rootCopy];
  }

  const t = fractionalTime(layer, timeMs);
  let copies: AmRepeatCopy[] = [rootCopy];
  for (const effect of repeatEffects) {
    const nextCopies: AmRepeatCopy[] = [];
    for (const copy of copies) {
      const copyT =
        copy.timeOffsetMs === 0 ? t : fractionalTime(layer, timeMs + copy.timeOffsetMs);
      nextCopies.push(...expandSingleRepeat(effect, copy, copyT, evalProp, options));
    }
    copies = nextCopies;
  }

  return copies;
}
