/**
 * Nested scene / precompose retiming (`NestedSceneElementKt.retimeNestedScene`) and
 * `speedMap` trapezoidal/quadratic speed-ramp math (`SpeedComputationKt`, `TimeMappingKt`)
 * (re/notes/09-media.md).
 */

import type { AmKeyable, AmLayer, AmRetimedSceneResult } from '../types.js';
import {
  closestAfterTime,
  closestBeforeTime,
  evaluateKeyable,
} from './keyable.js';

const MIN_SPEED = 0.001;
const MAX_SUPERSAMPLED_FPHS = 192000;

function frameNumberFromTime(ms: number, fphs: number): number {
  return Math.trunc((ms * fphs) / 100000);
}

function timeFromFrameNumber(frame: number, fphs: number): number {
  return Math.trunc((frame * 100000 + 50000) / Math.max(1, fphs));
}

function frameStartTimeFromFrameNumber(frame: number, fphs: number): number {
  return Math.trunc((frame * 100000) / Math.max(1, fphs));
}

function roundToFrame(ms: number, fphs: number): number {
  return timeFromFrameNumber(frameNumberFromTime(ms, fphs), fphs);
}

function roundToFrameStartTime(ms: number, fphs: number): number {
  return frameStartTimeFromFrameNumber(frameNumberFromTime(ms, fphs), fphs);
}

/**
 * Exact port of `Iz.fL.wgr(int)` (next power of two >= n).
 */
function nextPowerOfTwo(n: number): number {
  if (n <= 1) return 1;
  let v = (n | 0) - 1;
  v |= v >> 1;
  v |= v >> 2;
  v |= v >> 4;
  v |= v >> 8;
  v |= v >> 16;
  return v + 1;
}

/**
 * Computes the nested scene target frame, time, supersampled `fphs`, and visibility
 * for all 6 Alight Motion retiming modes (`off`, `stretch`, `freeze`, `blank`, `loop`,
 * `loop-stretch`), faithfully matching `NestedSceneElementKt.retimeNestedScene`.
 */
export function retimeNestedScene(
  layer: AmLayer,
  hostTimeMs: number,
  hostFphs: number,
): AmRetimedSceneResult {
  const nestedProject = layer.nestedScene;
  if (!nestedProject) {
    return { frame: 0, timeMs: 0, fphs: hostFphs, visible: false };
  }

  const nested = nestedProject.scene;
  const elementDuration = layer.endTime - layer.startTime;
  const localTime =
    hostTimeMs -
    layer.startTime -
    (roundToFrame(hostTimeMs, hostFphs) - roundToFrameStartTime(hostTimeMs, hostFphs));
  const nestedTotalTime = nested.totalTime;

  const elementDurationFrames =
    frameNumberFromTime(layer.endTime, hostFphs) -
    frameNumberFromTime(layer.startTime, hostFphs);
  const nestedDurationFrames =
    frameNumberFromTime(layer.startTime + nestedTotalTime, hostFphs) -
    frameNumberFromTime(layer.startTime, hostFphs);
  const matchesOriginalDuration = nestedDurationFrames === elementDurationFrames;

  const speedFactor = layer.nestedSceneSpeedFactor ?? 1.0;
  const safeNestedTotal = Math.max(nestedTotalTime, 1);
  const durationFramerateFactor = nextPowerOfTwo(
    Math.round(Math.ceil(Math.max(elementDuration / safeNestedTotal, 1.0))),
  );
  const speedFramerateFactor = Math.max(
    speedFactor < 0.99999 ? Math.round(1.0 / Math.max(speedFactor, 1e-6)) : 1,
    1,
  );
  const fphs = Math.min(
    hostFphs * durationFramerateFactor * speedFramerateFactor * 16,
    MAX_SUPERSAMPLED_FPHS,
  );

  const method = (nested.retime ?? 'freeze').toLowerCase();

  // Mode 1: OFF — direct linear time + inTime clamped to nestedDuration - 1
  if (method === 'off') {
    if (nestedTotalTime <= 0) {
      return { frame: 0, timeMs: 0, fphs, visible: false };
    }
    const inTime = layer.inTime ?? 0;
    const rawTarget = Math.round((hostTimeMs - layer.startTime) * speedFactor + inTime);
    const clampedTarget = Math.min(rawTarget, nestedTotalTime - 1);
    const frame = frameNumberFromTime(clampedTarget, fphs);
    return {
      frame,
      timeMs: clampedTarget,
      fphs,
      visible: true,
    };
  }

  if (nestedTotalTime <= 0) {
    return { frame: 0, timeMs: 0, fphs, visible: false };
  }

  const nestedFphs =
    nested.fphs && nested.fphs > 0
      ? nested.fphs
      : Math.round((nested.fps || 30) * 100);
  const nestedMaxFrac =
    roundToFrame(nestedTotalTime - 1, nestedFphs) / nestedTotalTime;

  const inMarkMs = Math.max(0, nested.retimeInMark ?? 0);
  const rawOutMark = nested.retimeOutMark ?? 0;
  const outMarkMs =
    rawOutMark === 0 || rawOutMark < inMarkMs
      ? nestedTotalTime
      : Math.min(nestedTotalTime, rawOutMark);

  let reTimingInMark: number;
  let reTimingOutMark: number;
  if (inMarkMs > outMarkMs || (inMarkMs === 0 && outMarkMs === 0)) {
    reTimingOutMark = nestedMaxFrac;
    reTimingInMark = 0.0;
  } else {
    reTimingOutMark = Math.min(outMarkMs / nestedTotalTime, nestedMaxFrac);
    reTimingInMark = inMarkMs / nestedTotalTime;
  }

  const midFracSpan = reTimingOutMark - reTimingInMark;
  const nestedMidDuration = midFracSpan * nestedTotalTime;

  let startMargin = (reTimingInMark * nestedTotalTime) / speedFactor;
  let endMargin = (nestedTotalTime - reTimingOutMark * nestedTotalTime) / speedFactor;

  // Exact AM quirk from NestedSceneElementKt.java lines 140-143
  if (elementDuration - startMargin - endMargin < 0.0) {
    const ratio = startMargin / (startMargin + endMargin);
    startMargin = elementDuration * ratio;
    endMargin = elementDuration * ratio;
  }

  const localStart = startMargin;
  const localEnd = elementDuration - endMargin;
  const localMidDuration = Math.max(localEnd - localStart, 0.5);

  let nestedFrac: number;

  if (matchesOriginalDuration || method === 'blank') {
    const frac = localTime / nestedTotalTime;
    nestedFrac = frac > 1.0 ? -1.0 : frac;
  } else if (localTime <= localStart) {
    nestedFrac = localStart === 0.0 ? 0.0 : (localTime / localStart) * reTimingInMark;
  } else if (localTime >= localEnd && endMargin > 0.0) {
    nestedFrac =
      ((localTime - localEnd) / endMargin) * (1.0 - reTimingOutMark) + reTimingOutMark;
  } else {
    const midElapsed = localTime - localStart;
    switch (method) {
      case 'stretch':
        nestedFrac = reTimingInMark + (midElapsed / localMidDuration) * midFracSpan;
        break;
      case 'freeze':
        nestedFrac = Math.min(
          reTimingInMark + (midElapsed * speedFactor) / nestedTotalTime,
          reTimingOutMark,
        );
        break;
      case 'loop':
        nestedFrac =
          nestedMidDuration > 0
            ? reTimingInMark +
              (((midElapsed * speedFactor) % nestedMidDuration) / nestedTotalTime)
            : reTimingInMark;
        break;
      case 'loop-stretch': {
        const loops = Math.max(
          Math.round((localMidDuration / (nestedMidDuration + 1.0)) * speedFactor),
          1,
        );
        const loopDur = localMidDuration / loops;
        nestedFrac =
          reTimingInMark +
          ((((midElapsed % loopDur) / loopDur) * nestedMidDuration) / nestedTotalTime);
        break;
      }
      default:
        // Fallback to freeze for unknown values
        nestedFrac = Math.min(
          reTimingInMark + (midElapsed * speedFactor) / nestedTotalTime,
          reTimingOutMark,
        );
        break;
    }
  }

  if (nestedFrac < 0.0) {
    const resultTime = nestedTotalTime + 1000000;
    return {
      frame: frameNumberFromTime(resultTime, fphs),
      timeMs: resultTime,
      fphs,
      visible: false,
    };
  }

  const resultTime = Math.round(Math.min(nestedFrac, nestedMaxFrac) * nestedTotalTime);
  return {
    frame: frameNumberFromTime(resultTime, fphs),
    timeMs: resultTime,
    fphs,
    visible: true,
  };
}

/**
 * Computes item duration between two speed-ramp source-time keyframes using the
 * trapezoidal rule (`TimeMappingKt.itemDurationBetween`, re/notes/09-media.md):
 * `Δt_item = 2 * (t1 - t0) / (v0 + v1)` with speeds clamped to `>= 0.001`.
 */
export function itemDurationBetween(
  t0: number,
  v0: number,
  t1: number,
  v1: number,
): number {
  const s0 = Math.max(v0, MIN_SPEED);
  const s1 = Math.max(v1, MIN_SPEED);
  return (2.0 * (t1 - t0)) / (s0 + s1);
}

/**
 * Evaluates a `speedMap` at `sourceTimeMs` matching `SpeedComputationKt.speedValueAtTime`:
 * - For `LinearEasing` segments, computes exact constant-acceleration quadratic velocity.
 * - For `CubicBezierEasing` segments, evaluates the keyable curve directly.
 * - Throws for any other easing type, matching Alight Motion.
 */
export function evaluateSpeedMap(
  speedMap: AmKeyable<number>,
  sourceTimeMs: number,
): number {
  if (!speedMap.keyed || speedMap.keyframes.length === 0) {
    return Math.max(speedMap.value, MIN_SPEED);
  }

  const before = closestBeforeTime(speedMap.keyframes, sourceTimeMs);
  const after = closestAfterTime(speedMap.keyframes, sourceTimeMs);

  if (before === null) {
    return Math.max(after ? after.value : speedMap.value, MIN_SPEED);
  }
  if (after === null) {
    return Math.max(before.value, MIN_SPEED);
  }

  const v0 = Math.max(before.value, MIN_SPEED);
  const v1 = Math.max(after.value, MIN_SPEED);

  if (before === after || before.t === after.t || v0 === v1) {
    return v0;
  }

  const rawEasing = (after.easing ?? 'linear').trim();
  const normalizedEasing = rawEasing.startsWith('local ')
    ? rawEasing.slice(6).trim()
    : rawEasing;

  if (normalizedEasing === '' || normalizedEasing === 'linear') {
    const dt = after.t - before.t;
    const dv = v1 - v0;
    const vSum = v0 + v1;
    const accel = dv / (dt / (vSum / 2.0));
    const halfAccel = accel / 2.0;
    const disc = Math.max(0.0, v0 * v0 - 4.0 * halfAccel * (before.t - sourceTimeMs));
    return v0 + accel * ((Math.sqrt(disc) - v0) / (2.0 * halfAccel));
  }

  if (normalizedEasing.startsWith('cubicBezier')) {
    return Math.max(evaluateKeyable(speedMap, sourceTimeMs), MIN_SPEED);
  }

  throw new Error(
    `Speed keyframes cannot have easing different than Linear or CubicBezierEasing (got "${rawEasing}").`,
  );
}
