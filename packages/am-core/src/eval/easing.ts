/**
 * Easing parser & evaluators matching Alight Motion's `EasingUtilsKt` and all
 * 8+ native `Easing` classes (re/notes/03-keyframes.md).
 */

import { simplexNoise2D } from '../math/simplexNoise.js';

export type EasingFn = (t: number) => number;

const AM_PI_F = 3.14159;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function mix(a: number, b: number, t: number): number {
  return a * (1.0 - t) + b * t;
}

/**
 * Standard GLSL smoothstep matching `Gb.F.cC(edge0, edge1, x)`.
 */
function smoothstep(edge0: number, edge1: number, x: number): number {
  const denom = edge1 - edge0;
  if (denom <= 0) {
    return x < edge1 ? 0.0 : 1.0;
  }
  const u = clamp((x - edge0) / denom, 0.0, 1.0);
  return u * u * (3.0 - 2.0 * u);
}

function bezierA(a1: number, a2: number): number {
  return 1.0 - 3.0 * a2 + 3.0 * a1;
}

function bezierB(a1: number, a2: number): number {
  return 3.0 * a2 - 6.0 * a1;
}

function bezierC(a1: number): number {
  return 3.0 * a1;
}

function calcBezier(s: number, a1: number, a2: number): number {
  return ((bezierA(a1, a2) * s + bezierB(a1, a2)) * s + bezierC(a1)) * s;
}

function getBezierSlope(s: number, a1: number, a2: number): number {
  return 3.0 * bezierA(a1, a2) * s * s + 2.0 * bezierB(a1, a2) * s + bezierC(a1);
}

function getTForX(t: number, p1x: number, p2x: number): number {
  // Exact AM internal X clamping from CubicBezierEasing.getTForX
  const x1 = Math.min(p1x, 0.95);
  const x2 = Math.max(p2x, 0.05);
  const mult = t < 0.05 || t > 0.95 ? 3 : 1;
  const maxIter = mult * 8;

  let prevSlope = 1000.0;
  let s = t;
  for (let i = 0; i <= maxIter; i++) {
    const slope = getBezierSlope(s, x1, x2);
    if (slope === 0.0) {
      break;
    }
    if (i > 2 && Math.abs(slope - prevSlope) < 0.01 / mult) {
      break;
    }
    s -= (calcBezier(s, x1, x2) - t) / slope;
    prevSlope = slope;
  }

  // Bisection fallback if Newton-Raphson failed to converge for t in [0, 1]
  if (t >= 0.0 && t <= 1.0) {
    if (!Number.isFinite(s) || s < -1e-4 || s > 1.0 + 1e-4 || Math.abs(calcBezier(s, x1, x2) - t) > 1e-4) {
      let lo = 0.0;
      let hi = 1.0;
      s = t;
      for (let i = 0; i < 40; i++) {
        const mid = 0.5 * (lo + hi);
        const val = calcBezier(mid, x1, x2);
        if (Math.abs(val - t) < 1e-7) {
          s = mid;
          break;
        }
        if (val < t) {
          lo = mid;
        } else {
          hi = mid;
        }
        s = mid;
      }
    }
  }

  return s;
}

/**
 * Solves a 1D cubic Bezier easing curve `(0,0) -> (x1,y1) -> (x2,y2) -> (1,1)`.
 * Faithfully matches `CubicBezierEasing.interpolate`, supporting overshoot (`y < 0` or `y > 1`)
 * and negative-`t` secant extrapolation.
 */
export function solveCubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  t: number,
): number {
  if (x1 === y1 && x2 === y2) {
    return t;
  }
  if (t >= 0.0) {
    return calcBezier(getTForX(t, x1, x2), y1, y2);
  }
  // Exact AM secant extrapolation for t < 0
  const y01 = calcBezier(getTForX(0.01, x1, x2), y1, y2);
  const y00 = calcBezier(getTForX(0.0, x1, x2), y1, y2);
  return t * ((y01 - y00) / 0.01);
}

function makeElasticEasing(
  stepLength: number,
  _attack: number,
  decay: number,
  magnitude: number,
): EasingFn {
  const L = Math.max(stepLength, 0.01);
  const exp = decay * decay * 15.0 + 1.0;

  const basicElasticEase = (u: number): number => {
    const cosVal = Math.cos((AM_PI_F * u) / L);
    const base = 1.0 - Math.max(u, 0.005);
    const damped = base <= 0.0 ? 0.0 : Math.abs(Math.pow(base, exp));
    return cosVal * damped;
  };

  return (t: number): number => {
    if (t >= stepLength) {
      return 1.0 - basicElasticEase(t) * magnitude;
    }
    const a =
      ((1.0 - Math.cos((AM_PI_F * t) / L)) / 2.0) *
      (1.0 - basicElasticEase(stepLength) * magnitude);
    const b = 1.0 - basicElasticEase(t) * magnitude;
    return mix(a, b, Math.pow(t / L, 3.0));
  };
}

function makeElasticStepEasing(stepLength: number, magnitude: number): EasingFn {
  const sub = makeElasticEasing(
    0.5 - 0.45 * magnitude,
    1.0,
    1.0 - 0.5 * magnitude,
    (1.0 - magnitude) * 0.5 + 0.5,
  );
  return (t: number): number => {
    if (stepLength <= 0 || t < stepLength) {
      return 0.0;
    }
    const rem = t % stepLength;
    return (t - rem) + stepLength * (sub(rem / stepLength) - 1.0);
  };
}

function makeBounceEasing(firstStepLength: number, bounciness: number): EasingFn {
  return (t: number): number => {
    if (firstStepLength === 0.0) {
      return 1.0;
    }
    let w = firstStepLength;
    const x = t + w / 2.0;
    let pos = 0.0;
    let amp = 1.0;
    const limit = 1.0 + firstStepLength / 2.0;

    for (let iter = 0; iter < 512; iter++) {
      const next = pos + w;
      if (x <= next) {
        if (pos + w / 3.0 > limit || (w < 0.1 && next > limit)) {
          return 1.0;
        }
        const u = Math.abs(((x - pos) / w - 0.5) * 2.0);
        return u * u * amp + (1.0 - amp);
      }
      w *= bounciness;
      amp *= bounciness;
      if (amp < 0.005 || w <= 1e-6) {
        return 1.0;
      }
      pos = next;
    }
    return 1.0;
  };
}

function makeCyclicEasing(
  stepLength: number,
  sharpness: number,
  skew: number,
  decay: number,
  _reserved: number,
): EasingFn {
  const L = Math.max(stepLength, 0.001);

  const pctInStep = (u: number): number => (u % L) / L;

  const cosInterp = (u: number): number =>
    1.0 - (Math.cos((u / L) * AM_PI_F * 2.0) + 1.0) / 2.0;

  const sawInterp = (u: number): number =>
    1.0 - Math.abs(pctInStep(u) - 0.5) * 2.0;

  const skewInterp = (u: number): number => {
    const pct = pctInStep(u);
    let f3 = 0.5;
    if (pct < skew && skew > 0) {
      f3 = (0.5 * pct) / skew;
    } else if (pct > skew && skew < 1) {
      f3 = 0.5 + ((pct - skew) / (1.0 - skew)) / 2.0;
    }
    return (u - pct * stepLength) + stepLength * f3;
  };

  return (t: number): number => {
    const tSkewed = skewInterp(t);
    let val = mix(cosInterp(tSkewed), sawInterp(tSkewed), sharpness);
    const base = t - (t % L);
    if (base + stepLength / 4.0 > 1.0) {
      val = 0.0;
    } else if (
      base + stepLength / 2.0 < 1.0 &&
      base + (stepLength * 3.0) / 4.0 > 1.0 &&
      pctInStep(t) > skew
    ) {
      val = 1.0;
    }
    return val * (1.0 - t * decay) + t * decay;
  };
}

function makeRandomEasing(
  frequency: number,
  magnitude: number,
  seed: number,
  attenuation: number,
  warp: number,
  tilt: number,
): EasingFn {
  const amp = 1.0 - Math.abs(1.0 - magnitude);
  const attScale = Math.abs(attenuation - 0.5) * 2.0;
  const warpScale = Math.abs(warp - 0.5) * 2.0;
  const warpExp = warpScale * 5.0 + 1.0;

  return (t: number): number => {
    const env = 1.0 - Math.pow(Math.abs(t * 2.0 - 1.0), 3.0);
    const n1 = simplexNoise2D(frequency * 30.0 * t, seed * 10.0);
    const n2 = simplexNoise2D(frequency * 60.0 * t, seed * 10.0 + 23453.234534);
    const noise = env * n1 * amp + env * n2 * amp * 0.5;

    let att = 1.0;
    if (attenuation > 0.5) {
      att = mix(1.0, 1.0 - t, attScale);
    } else if (attenuation < 0.5) {
      att = mix(1.0, t, attScale);
    }

    let tw = t;
    if (warp < 0.5) {
      tw = t <= 0 ? 0 : Math.pow(t, warpExp);
    } else if (warp > 0.5) {
      const omt = 1.0 - t;
      tw = 1.0 - (omt <= 0 ? 0 : Math.pow(omt, warpExp));
    }

    return mix(tw, 1.0 - tw, tilt) + noise * att * att;
  };
}

function makeStepEasing(stepLength: number, smoothing: number): EasingFn {
  return (t: number): number => {
    if (stepLength <= 0) {
      return t >= 1.0 ? 1.0 : 0.0;
    }
    const rem = t % stepLength;
    return (t - rem) + smoothstep(stepLength - smoothing * stepLength, stepLength, rem) * stepLength;
  };
}

function parseNum(parts: string[], idx: number, fallback: number): number {
  if (idx >= parts.length) return fallback;
  const n = Number(parts[idx]);
  return Number.isFinite(n) ? n : fallback;
}

const LINEAR_FN: EasingFn = (t: number) => t;
const EASING_CACHE = new Map<string, EasingFn>();
const MAX_CACHE_SIZE = 512;

/**
 * Parses an Alight Motion serialized easing string (`EasingUtilsKt.easingFromSerializedString`)
 * into a reusable `(t: number) => number` function.
 */
export function parseEasing(spec: string | undefined): EasingFn {
  if (!spec) {
    return LINEAR_FN;
  }
  const trimmed = spec.trim();
  if (!trimmed || trimmed === 'linear') {
    return LINEAR_FN;
  }

  const cached = EASING_CACHE.get(trimmed);
  if (cached) {
    return cached;
  }

  const fn = parseEasingUncached(trimmed);
  if (EASING_CACHE.size >= MAX_CACHE_SIZE) {
    EASING_CACHE.clear();
  }
  EASING_CACHE.set(trimmed, fn);
  return fn;
}

function parseEasingUncached(trimmed: string): EasingFn {
  const parts = trimmed.split(/\s+/);
  const kind = parts[0]!;

  switch (kind) {
    case 'linear':
      return LINEAR_FN;

    case 'local': {
      const rest = parts.slice(1).join(' ');
      return parseEasing(rest);
    }

    case 'reverse': {
      const rest = parts.slice(1).join(' ');
      const inner = parseEasing(rest);
      return (t: number) => 1.0 - inner(1.0 - t);
    }

    case 'cubicBezier': {
      const x1 = parseNum(parts, 1, 0.0);
      const y1 = parseNum(parts, 2, 0.0);
      const x2 = parseNum(parts, 3, 1.0);
      const y2 = parseNum(parts, 4, 1.0);
      return (t: number) => solveCubicBezier(x1, y1, x2, y2, t);
    }

    case 'elastic': {
      const stepLength = parseNum(parts, 1, 0.25);
      const attack = parseNum(parts, 2, 1.0);
      const decay = parseNum(parts, 3, 0.5);
      const magnitude = parseNum(parts, 4, 1.0);
      return makeElasticEasing(stepLength, attack, decay, magnitude);
    }

    case 'elasticStep': {
      const stepLength = parseNum(parts, 1, 0.2);
      const magnitude = parseNum(parts, 2, 0.5);
      return makeElasticStepEasing(stepLength, magnitude);
    }

    case 'bounce': {
      const firstStepLength = parseNum(parts, 1, 0.3);
      const bounciness = parseNum(parts, 2, 0.8);
      return makeBounceEasing(firstStepLength, bounciness);
    }

    case 'cyclic': {
      const stepLength = parseNum(parts, 1, 0.2857143);
      const sharpness = parseNum(parts, 2, 0.0);
      const skew = parseNum(parts, 3, 0.5);
      const decay = parseNum(parts, 4, 0.0);
      const reserved = parseNum(parts, 5, 0.0);
      return makeCyclicEasing(stepLength, sharpness, skew, decay, reserved);
    }

    case 'random': {
      const frequency = parseNum(parts, 1, 0.5);
      const magnitude = parseNum(parts, 2, 0.5);
      const seed = parseNum(parts, 3, 0.5);
      const hasExtended = parts.length >= 7;
      const attenuation = hasExtended ? parseNum(parts, 4, 0.5) : 0.5;
      const warp = hasExtended ? parseNum(parts, 5, 0.5) : 0.5;
      const tilt = hasExtended ? parseNum(parts, 6, 0.0) : 0.0;
      return makeRandomEasing(frequency, magnitude, seed, attenuation, warp, tilt);
    }

    case 'step': {
      const stepLength = parseNum(parts, 1, 0.25);
      const smoothing = parseNum(parts, 2, 0.0);
      return makeStepEasing(stepLength, smoothing);
    }

    // Optional convenience / legacy easing aliases
    case 'overshoot': {
      const tension = parseNum(parts, 1, 2.0);
      return (t: number) => {
        const u = t - 1.0;
        return u * u * ((tension + 1.0) * u + tension) + 1.0;
      };
    }

    case 'back': {
      const s = parseNum(parts, 1, 1.70158);
      return (t: number) => {
        const u = t - 1.0;
        return 1.0 + u * u * ((s + 1.0) * u + s);
      };
    }

    case 'pow': {
      const exp = parseNum(parts, 1, 2.0);
      return (t: number) => (t <= 0 ? 0 : Math.pow(t, exp));
    }

    case 'quad':
      return (t: number) => t * t;

    case 'cubic':
      return (t: number) => t * t * t;

    case 'easeIn':
      return (t: number) => solveCubicBezier(0.42, 0.0, 1.0, 1.0, t);

    case 'easeOut':
      return (t: number) => solveCubicBezier(0.0, 0.0, 0.58, 1.0, t);

    case 'easeInOut':
      return (t: number) => solveCubicBezier(0.42, 0.0, 0.58, 1.0, t);

    default:
      return LINEAR_FN;
  }
}

/**
 * Evaluates a serialized Alight Motion easing string at normalized progress `t`.
 */
export function evaluateEasing(spec: string | undefined, t: number): number {
  return parseEasing(spec)(t);
}
