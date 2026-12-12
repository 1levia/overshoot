/**
 * Exact frame-number and time utilities matching Alight Motion's `TimeKt`,
 * `SceneElementKt`, `KeyableKt`, `SceneRenderingKt`, and `RenderEnvironmentTimeQuant`.
 *
 * Scene framerates are represented in `fphs` (frames per hundred seconds),
 * e.g., 60 fps -> 6000, 30 fps -> 3000, 29.97 fps -> 2997.
 */

function normalizeZero(n: number): number {
  return n === 0 ? 0 : n;
}

/**
 * Convert scene time in milliseconds to a frame number using truncation toward zero.
 * Matches `TimeKt.frameNumberFromTime`: `(int)((timeMs * fphs) / 100000L)`.
 */
export function frameNumberFromTime(timeMs: number, fphs: number): number {
  return normalizeZero(Math.trunc((timeMs * fphs) / 100000));
}

/**
 * Convert a layer start time in milliseconds to the nearest frame number
 * using round-half-away-from-zero.
 * Matches `TimeKt.frameNumberFromStartTime`.
 */
export function frameNumberFromStartTime(timeMs: number, fphs: number): number {
  const num = timeMs < 0 ? timeMs * fphs - 50000 : timeMs * fphs + 50000;
  return normalizeZero(Math.trunc(num / 100000));
}

/**
 * Convert a frame number to its canonical representative timestamp in milliseconds
 * (midpoint half-up rounding).
 * Matches `TimeKt.timeFromFrameNumber`: `(int)((frame * 100000L + 50000L) / max(1, fphs))`.
 */
export function timeFromFrameNumber(frame: number, fphs: number): number {
  return normalizeZero(Math.trunc((frame * 100000 + 50000) / Math.max(1, fphs)));
}

/**
 * Inclusive start timestamp (ms) of the given frame interval.
 * Matches `TimeKt.frameStartTimeFromFrameNumber`: `(int)((frame * 100000L) / max(1, fphs))`.
 */
export function frameStartTimeFromFrameNumber(frame: number, fphs: number): number {
  return normalizeZero(Math.trunc((frame * 100000) / Math.max(1, fphs)));
}

/**
 * Inclusive end timestamp (ms) of the given frame interval.
 * Matches `TimeKt.frameEndTimeFromFrameNumber`: `(int)(((frame + 1) * 100000L) / max(1, fphs)) - 1`.
 */
export function frameEndTimeFromFrameNumber(frame: number, fphs: number): number {
  return normalizeZero(Math.trunc(((frame + 1) * 100000) / Math.max(1, fphs)) - 1);
}

/**
 * Snap a timestamp in milliseconds to the canonical timestamp of its enclosing frame.
 * Matches `TimeKt.roundToFrame`: `timeFromFrameNumber(frameNumberFromTime(timeMs, fphs), fphs)`.
 */
export function roundToFrame(timeMs: number, fphs: number): number {
  return timeFromFrameNumber(frameNumberFromTime(timeMs, fphs), fphs);
}

/**
 * Quantize normalized layer time `t` for `com.alightcreative.effects.timequant` (Posterize Time).
 * Matches `RenderEnvironmentTimeQuant.getTime`:
 *   `stepDuration = 1 / stepsPerSecond`
 *   `tSec = t * durationSec`
 *   `return (tSec + 0.5 * stepDuration - (tSec % stepDuration)) / durationSec`
 */
export function quantizeTime(t: number, durationSec: number, stepsPerSecond: number): number {
  if (
    !Number.isFinite(durationSec) ||
    durationSec === 0 ||
    !Number.isFinite(stepsPerSecond) ||
    stepsPerSecond <= 0
  ) {
    return t;
  }
  const stepDuration = 1 / stepsPerSecond;
  const tSec = t * durationSec;
  return (tSec + 0.5 * stepDuration - (tSec % stepDuration)) / durationSec;
}

/**
 * Normalize scene time (ms) into a layer's fractional local time `t` (`[0..1]` over `[startTime, endTime]`).
 * Returns `0` safely if `endTime === startTime`.
 * Matches `SceneElementKt.fractionalTime`.
 */
export function fractionalTime(startTime: number, endTime: number, sceneTimeMs: number): number {
  const duration = endTime - startTime;
  if (duration === 0) {
    return 0;
  }
  return (sceneTimeMs - startTime) / duration;
}

/**
 * Convert a layer's fractional local time `t` back to scene time in milliseconds (truncated to integer ms).
 * Matches `KeyableKt.sceneTimeFromLocalTime` / `SceneElementKt.sceneTime`.
 */
export function sceneTimeFromLocalTime(startTime: number, endTime: number, t: number): number {
  return normalizeZero(Math.trunc(startTime + (endTime - startTime) * t));
}

/**
 * Check whether a layer spanning `[startTime, endTime)` is active at `timeMs`.
 * Verified against Alight Motion `SceneRenderingKt` (`timeMs >= startTime && timeMs < endTime`).
 */
export function isLayerActiveAtTime(startTime: number, endTime: number, timeMs: number): boolean {
  return timeMs >= startTime && timeMs < endTime;
}
