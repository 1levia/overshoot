/**
 * Layer parenting chain (`LayerParentingKt`), 2.5D camera baking (`CameraElementKt`),
 * and Z-sorting (`SceneRenderingKt.sortByZ`) (re/notes/04-transform.md, 05-render-pipeline.md).
 */

import type {
  AmBakedCameraResult,
  AmCameraProperties,
  AmEffect,
  AmEvaluatedTransform,
  AmKeyable,
  AmLayer,
  AmProject,
  AmPropertyValue,
  AmSceneMeta,
  AmSyntheticEffect,
  AmTransform,
  SolidColor,
  Vec2,
  Vec3,
} from '../types.js';
import { rot2D } from '../math/matrix2d.js';
import {
  evaluateKeyable,
  evaluateProperty,
  evaluateTransform,
  fractionalTime,
} from './keyable.js';

const AM_CAMERA_PI = 3.1415927;
const AM_TWO_PI = 6.2831855;

function constKeyable<T>(value: T): AmKeyable<T> {
  return { value, keyframes: [], keyed: false };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function mix(a: number, b: number, t: number): number {
  return a * (1.0 - t) + b * t;
}

function findActiveEffect(layer: AmLayer, id: string): AmEffect | undefined {
  return layer.effects.find((eff) => !eff.hidden && eff.id === id);
}

function getEffectNumber(
  effect: AmEffect,
  name: string,
  t: number,
  fallback: number,
): number {
  const prop = effect.properties[name];
  if (!prop) return fallback;
  const val = evaluateProperty(prop, t);
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function estimateLayerBoundsSize(layer: AmLayer, t: number): { width: number; height: number } {
  const sizeProp = layer.shapeProperties?.size;
  if (sizeProp) {
    const v = evaluateProperty(sizeProp, t);
    if (typeof v === 'object' && v !== null && 'x' in v && 'y' in v) {
      return { width: Math.abs(v.x) * 2, height: Math.abs(v.y) * 2 };
    }
    if (typeof v === 'number' && Number.isFinite(v)) {
      return { width: Math.abs(v) * 2, height: Math.abs(v) * 2 };
    }
  }
  return { width: 100, height: 100 };
}

/**
 * Computes perspective focal zoom distance matching `CameraElementKt.calcCameraZoom`.
 */
export function calcCameraZoom(
  scene: Pick<AmSceneMeta, 'width' | 'height'>,
  fovDeg: number,
): number {
  return (
    Math.max(scene.width, scene.height) /
    Math.tan(((fovDeg / 2.0) * AM_CAMERA_PI) / 180.0) /
    2.0
  );
}

/**
 * Creates the default camera element matching `CameraElementKt.makeDefaultCamera`.
 */
export function makeDefaultCamera(scene: AmSceneMeta): AmLayer {
  const defaultFov = 60.0;
  const zoom = calcCameraZoom(scene, defaultFov);

  const cameraProps: AmCameraProperties = {
    type: 'perspective',
    fov: constKeyable(defaultFov),
    focusBlurEnabled: false,
    focusDistance: constKeyable(500.0),
    focusDepthOfField: constKeyable(100.0),
    focusBlurStrength: constKeyable(0.5),
    fogEnabled: false,
    fogColor: constKeyable<SolidColor>({ r: 1, g: 1, b: 1, a: 1 }),
    fogNearZ: constKeyable(0.0),
    fogFarZ: constKeyable(500.0),
  };

  const transform: AmTransform = {
    location: constKeyable<Vec3>({
      x: scene.width / 2.0,
      y: scene.height / 2.0,
      z: -zoom,
    }),
    hasExplicitLocation: true,
    pivot: constKeyable<Vec2>({ x: 0, y: 0 }),
    rotation: constKeyable(0),
    scale: constKeyable<Vec2>({ x: 1, y: 1 }),
    skew: constKeyable<Vec2>({ x: 0, y: 0 }),
    opacity: constKeyable(1),
    size: constKeyable(1),
    orientation: constKeyable(0),
  };

  return {
    tag: 'camera',
    id: '0',
    label: 'Camera',
    startTime: 0,
    endTime: scene.totalTime,
    transform,
    effects: [],
    effectIds: [],
    edgeDecorations: [],
    shapeProperties: {},
    camera: cameraProps,
  };
}

/**
 * Selects the active camera layer at `timeMs` matching `CameraElementKt.getActiveCameraAtTime`:
 * picks the last non-hidden camera covering `[startTime, endTime]`, falling back to the
 * first non-hidden camera in the scene, or `makeDefaultCamera(project.scene)` if none exist.
 */
export function getActiveCameraAtTime(project: AmProject, timeMs: number): AmLayer {
  let active: AmLayer | null = null;
  for (const layer of project.layers) {
    if (layer.tag !== 'camera' || layer.hidden) continue;
    if (active === null || (timeMs >= layer.startTime && timeMs <= layer.endTime)) {
      active = layer;
    }
  }
  return active ?? makeDefaultCamera(project.scene);
}

function applyParentingInternal(
  layer: AmLayer,
  project: AmProject,
  timeMs: number,
  seenIds: Set<string>,
  evalTransformOverride?: (l: AmLayer, tMs: number) => AmEvaluatedTransform,
): AmEvaluatedTransform {
  const evalBase = (l: AmLayer, tMs: number): AmEvaluatedTransform =>
    evalTransformOverride
      ? evalTransformOverride(l, tMs)
      : evaluateTransform(l.transform, fractionalTime(l, tMs), project.scene);

  const child = evalBase(layer, timeMs);

  if (
    !layer.parent ||
    layer.parent === '0' ||
    layer.parent === layer.id ||
    seenIds.has(layer.id) ||
    seenIds.has(layer.parent)
  ) {
    return child;
  }

  // Parenting bypass when `movealongpath3` is active on child
  if (
    findActiveEffect(layer, 'com.alightcreative.effect.movealongpath3') ||
    findActiveEffect(layer, 'com.alightcreative.effects.movealongpath3')
  ) {
    return child;
  }

  const parentLayer = project.layers.find((l) => l.id === layer.parent);
  if (!parentLayer) {
    return child;
  }

  const nextSeen = new Set(seenIds);
  nextSeen.add(layer.id);
  const parent = applyParentingInternal(
    parentLayer,
    project,
    timeMs,
    nextSeen,
    evalTransformOverride,
  );

  // Check for `com.alightcreative.effects.parenthelper`
  const childT = fractionalTime(layer, timeMs);
  const helper = findActiveEffect(layer, 'com.alightcreative.effects.parenthelper');

  let scaleWeight = 1.0;
  let rotateWeight = 1.0;
  let autoRotate = 0;
  let radiusAdjust = 0.0;

  if (helper) {
    autoRotate = Math.trunc(getEffectNumber(helper, 'autoRotate', childT, 0));
    radiusAdjust = getEffectNumber(helper, 'radiusAdjust', childT, 0.0);
    const scaleMode = Math.trunc(getEffectNumber(helper, 'scaleMode', childT, 0));
    const rotateMode = Math.trunc(getEffectNumber(helper, 'rotateMode', childT, 0));

    if (scaleMode === 0) {
      scaleWeight = 1.0;
    } else if (scaleMode === 1) {
      scaleWeight = 0.0;
    } else if (scaleMode === 2) {
      scaleWeight = getEffectNumber(helper, 'scaleWeight', childT, 1.0);
    }

    if (rotateMode === 0) {
      rotateWeight = 1.0;
    } else if (rotateMode === 1) {
      rotateWeight = 0.0;
    } else if (rotateMode === 2) {
      rotateWeight = getEffectNumber(helper, 'rotateWeight', childT, 1.0);
    }
  }

  // Exact parenting math from LayerParentingKt.java line 430
  const localOffset: Vec2 = {
    x: (child.location.x + child.pivot.x - parent.pivot.x) * parent.scale.x,
    y: (child.location.y + child.pivot.y - parent.pivot.y) * parent.scale.y,
  };
  const rotated = rot2D(localOffset, parent.rotation);
  const newLoc: Vec3 = {
    x: parent.location.x + rotated.x - child.pivot.x + parent.pivot.x,
    y: parent.location.y + rotated.y - child.pivot.y + parent.pivot.y,
    z: parent.location.z + child.location.z,
  };

  const newScale: Vec2 =
    layer.tag === 'camera'
      ? { x: child.scale.x, y: child.scale.y }
      : {
          x: mix(1.0, parent.scale.x, scaleWeight) * child.scale.x,
          y: mix(1.0, parent.scale.y, scaleWeight) * child.scale.y,
        };

  let newRotation = parent.rotation * rotateWeight + child.rotation;

  if (autoRotate !== 0) {
    const bounds = estimateLayerBoundsSize(layer, childT);
    const circumference =
      (Math.min(bounds.width * newScale.x, bounds.height * newScale.y) / 2.0 +
        radiusAdjust * Math.min(newScale.x, newScale.y)) *
      AM_TWO_PI;
    if (Math.abs(circumference) > 1e-6) {
      const axisPos =
        autoRotate === 1 ? newLoc.x : autoRotate === 2 ? newLoc.y : 0.0;
      newRotation += (axisPos / circumference) * 360.0;
    }
  }

  return {
    ...child,
    location: newLoc,
    scale: newScale,
    rotation: newRotation,
  };
}

/**
 * Resolves the recursive layer parenting chain with cycle detection, `movealongpath3`
 * bypass, and `com.alightcreative.effects.parenthelper` weight/autoRotate support.
 */
export function applyLayerParenting(
  layer: AmLayer,
  project: AmProject,
  timeMs: number,
  evalTransformOverride?: (l: AmLayer, tMs: number) => AmEvaluatedTransform,
): AmEvaluatedTransform {
  return applyParentingInternal(
    layer,
    project,
    timeMs,
    new Set<string>(),
    evalTransformOverride,
  );
}

/**
 * Bakes the active 2.5D camera into a layer's evaluated transform, applying near-plane
 * culling (`dz <= 0`), perspective/orthographic scaling, and synthetic DoF blur, fog,
 * and camera `motionblur4` propagation (`CameraElementKt.bakeCameraInternal`).
 */
export function bakeCamera(
  transform: AmEvaluatedTransform,
  layer: AmLayer,
  project: AmProject,
  timeMs: number,
  activeCameraOverride?: AmLayer,
  evalTransformOverride?: (l: AmLayer, tMs: number) => AmEvaluatedTransform,
): AmBakedCameraResult {
  const activeCamera = activeCameraOverride ?? getActiveCameraAtTime(project, timeMs);

  if (layer.tag === 'camera') {
    const isSelf = layer.id === activeCamera.id;
    return {
      hidden: isSelf,
      dz: 0,
      cameraScale: 1,
      transform,
      syntheticEffects: [],
    };
  }

  const camT = fractionalTime(activeCamera, timeMs);
  const camTf = applyLayerParenting(
    activeCamera,
    project,
    timeMs,
    evalTransformOverride,
  );

  const sceneCenter: Vec2 = {
    x: project.scene.width / 2.0,
    y: project.scene.height / 2.0,
  };
  const camOffset: Vec2 = {
    x: camTf.location.x - sceneCenter.x,
    y: camTf.location.y - sceneCenter.y,
  };

  const dz = transform.location.z - camTf.location.z;
  if (dz <= 0.0) {
    return {
      hidden: true,
      dz,
      cameraScale: 0,
      transform,
      syntheticEffects: [],
    };
  }

  const camProps = activeCamera.camera;
  const camType = camProps?.type ?? 'perspective';
  const fov = camProps ? evaluateKeyable(camProps.fov, camT) : 60.0;
  const cameraScale =
    camType === 'perspective'
      ? calcCameraZoom(project.scene, fov) / dz
      : 1.0;

  // Exact 2D projection from CameraElementKt.bakeCameraInternal (line 173)
  const relXY: Vec2 = {
    x: transform.location.x + transform.pivot.x - sceneCenter.x - camOffset.x,
    y: transform.location.y + transform.pivot.y - sceneCenter.y - camOffset.y,
  };
  const rotXY = rot2D(relXY, -camTf.rotation);

  const bakedTransform: AmEvaluatedTransform = {
    ...transform,
    location: {
      x: rotXY.x * cameraScale + sceneCenter.x - transform.pivot.x,
      y: rotXY.y * cameraScale + sceneCenter.y - transform.pivot.y,
      z: transform.location.z,
    },
    scale: {
      x: transform.scale.x * cameraScale,
      y: transform.scale.y * cameraScale,
    },
    rotation: transform.rotation - camTf.rotation,
  };

  const syntheticEffects: AmSyntheticEffect[] = [];

  // 1. Focus Blur / Depth of Field (`com.alightcreative.effects.gaussianblur`)
  if (camProps?.focusBlurEnabled) {
    const dof = evaluateKeyable(camProps.focusDepthOfField, camT);
    const focusDist = evaluateKeyable(camProps.focusDistance, camT);
    const strength = evaluateKeyable(camProps.focusBlurStrength, camT);
    const denom = dz + dof / 2.0;
    const blur =
      denom > 0
        ? (Math.max(Math.abs(focusDist - dz) - dof, 0.0) * strength) / denom
        : 0.0;
    if (blur > 0.0) {
      syntheticEffects.push({
        id: 'com.alightcreative.effects.gaussianblur',
        params: { strength: blur },
      });
    }
  }

  // 2. Camera Fog (`com.alightcreative.solidcolor`)
  if (camProps?.fogEnabled) {
    const nearZ = evaluateKeyable(camProps.fogNearZ, camT);
    const farZ = evaluateKeyable(camProps.fogFarZ, camT);
    const fogColor = evaluateKeyable(camProps.fogColor, camT);
    const span = farZ - nearZ;
    const fogFactor =
      span === 0.0 ? (dz >= farZ ? 1.0 : 0.0) : clamp((dz - nearZ) / span, 0.0, 1.0);
    const fogAlpha = fogColor.a * fogFactor;
    if (fogAlpha > 0.0) {
      syntheticEffects.push({
        id: 'com.alightcreative.solidcolor',
        params: {
          color: { r: fogColor.r, g: fogColor.g, b: fogColor.b, a: 1.0 },
          alpha: fogAlpha,
          blendMode: 0,
        },
      });
    }
  }

  // 3. Camera Motion Blur propagation (`com.alightcreative.effects.motionblur4`)
  const layerMotionBlur = findActiveEffect(layer, 'com.alightcreative.effects.motionblur4');
  const camMotionBlur = findActiveEffect(activeCamera, 'com.alightcreative.effects.motionblur4');
  if (camMotionBlur && !layerMotionBlur) {
    const params: Record<string, AmPropertyValue> = {};
    for (const [key, prop] of Object.entries(camMotionBlur.properties)) {
      params[key] = evaluateProperty(prop, camT);
    }
    syntheticEffects.push({
      id: 'com.alightcreative.effects.motionblur4',
      params,
    });
  }

  return {
    hidden: false,
    dz,
    cameraScale,
    transform: bakedTransform,
    syntheticEffects,
  };
}

/**
 * Convenience helper running `applyLayerParenting` followed by `bakeCamera`,
 * matching `CameraElementKt.applyCameraAndParenting`.
 */
export function applyCameraAndParenting(
  layer: AmLayer,
  project: AmProject,
  timeMs: number,
  evalTransformOverride?: (l: AmLayer, tMs: number) => AmEvaluatedTransform,
): AmBakedCameraResult {
  const parented = applyLayerParenting(layer, project, timeMs, evalTransformOverride);
  return bakeCamera(parented, layer, project, timeMs, undefined, evalTransformOverride);
}

/**
 * Stable Z-sort matching `SceneRenderingKt.sortByZ`:
 * - Ascending by `-z` (larger `z` = farther from camera = rendered earlier/underneath).
 * - Equal `z` preserves original XML bottom-to-top order.
 * - If the final element has `blending === 'mask' || blending === 'exclude'`,
 *   it remains pinned at the end after sorting.
 */
export function sortLayersByZ<T extends { layer: AmLayer; z: number }>(
  layers: readonly T[],
): T[] {
  if (layers.length <= 1) {
    return [...layers];
  }

  const last = layers[layers.length - 1]!;
  const pinLast = last.layer.blending === 'mask' || last.layer.blending === 'exclude';
  const toSort = pinLast ? layers.slice(0, layers.length - 1) : [...layers];

  const indexed = toSort.map((item, idx) => ({ item, idx }));
  indexed.sort((a, b) => {
    const cmp = -a.item.z - -b.item.z;
    if (cmp !== 0) return cmp;
    return a.idx - b.idx;
  });

  const result = indexed.map((entry) => entry.item);
  if (pinLast) {
    result.push(last);
  }
  return result;
}
