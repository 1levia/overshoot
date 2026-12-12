import { describe, expect, it } from 'vitest';
import type {
  AmCameraProperties,
  AmEffect,
  AmEvaluatedTransform,
  AmKeyable,
  AmKeyableCBKnot,
  AmLayer,
  AmPathContour,
  AmProject,
  AmProperty,
  AmPropertyType,
  AmPropertyValue,
  AmSceneMeta,
  AmTransform,
  Quaternion,
  SolidColor,
  Vec2,
  Vec3,
} from '../types.js';
import {
  SIMPLEX_PERM,
  SIMPLEX_PERM_MOD_12,
  simplexNoise2D,
  simplexNoise3D,
  simplexNoise4D,
} from '../math/simplexNoise.js';
import {
  IDENTITY_QUATERNION,
  parseQuaternion,
  quaternionInverse,
  quaternionToMat3,
  quaternionToMat4,
  rotateVec3ByQuaternion,
  slerpQuaternion,
} from '../math/quaternion.js';
import {
  identityMatrix3x3,
  invertMatrix3x3,
  mapPoint,
  matrixToGlslMat3ColMajor,
  matrixToGlslMat3RowMajor,
  multiplyMatrix3x3,
  rot2D,
  transformToMatrix,
  transformToOptiMatrix,
  transformToReverseRotationMatrix,
} from '../math/matrix2d.js';
import { evaluateEasing, parseEasing, solveCubicBezier } from './easing.js';
import {
  closestAfterTime,
  closestBeforeTime,
  evaluateKeyable,
  evaluateKeyableAccum,
  evaluateKeyableKnot,
  evaluatePathContours,
  evaluateProperty,
  evaluateTransform,
  fractionalTime,
  sceneTimeFromLocalTime,
} from './keyable.js';
import {
  applyCameraAndParenting,
  applyLayerParenting,
  bakeCamera,
  calcCameraZoom,
  getActiveCameraAtTime,
  makeDefaultCamera,
  sortLayersByZ,
} from './camera.js';
import {
  REPEAT_EFFECT_IDS,
  computeRepeatBlend,
  expandRepeatEffects,
  isRepeatEffectId,
  repeatWithEasing,
} from './repeat.js';
import {
  evaluateSpeedMap,
  itemDurationBetween,
  retimeNestedScene,
} from './retime.js';

// ---------------------------------------------------------------------------
// Test Helpers
// ---------------------------------------------------------------------------

function constKey<T>(value: T): AmKeyable<T> {
  return { value, keyframes: [], keyed: false };
}

function makeProp(
  name: string,
  type: AmPropertyType,
  value: AmPropertyValue,
  keyframes: AmProperty['keyframes'] = [],
): AmProperty {
  return {
    name,
    type,
    rawType: type,
    value,
    keyframes,
    keyed: keyframes.length > 0,
  };
}

function makeEffect(
  id: string,
  props: Record<string, AmProperty> = {},
  hidden = false,
): AmEffect {
  return {
    id,
    hidden,
    properties: props,
    propertyList: Object.values(props),
  };
}

function makeTransform(overrides: Partial<{
  location: Vec3;
  pivot: Vec2;
  rotation: number;
  scale: Vec2;
  skew: Vec2;
  opacity: number;
  size: number;
  orientation: number;
  quat: Quaternion;
}> = {}): AmTransform {
  return {
    location: constKey<Vec3>(overrides.location ?? { x: 0, y: 0, z: 0 }),
    hasExplicitLocation: overrides.location !== undefined,
    pivot: constKey<Vec2>(overrides.pivot ?? { x: 0, y: 0 }),
    rotation: constKey(overrides.rotation ?? 0),
    scale: constKey<Vec2>(overrides.scale ?? { x: 1, y: 1 }),
    skew: constKey<Vec2>(overrides.skew ?? { x: 0, y: 0 }),
    opacity: constKey(overrides.opacity ?? 1),
    size: constKey(overrides.size ?? 1),
    orientation: constKey(overrides.orientation ?? 0),
    ...(overrides.quat ? { quat: constKey(overrides.quat) } : {}),
  };
}

function makeEvalTransform(
  overrides: Partial<AmEvaluatedTransform> = {},
): AmEvaluatedTransform {
  return {
    location: overrides.location ?? { x: 0, y: 0, z: 0 },
    pivot: overrides.pivot ?? { x: 0, y: 0 },
    rotation: overrides.rotation ?? 0,
    scale: overrides.scale ?? { x: 1, y: 1 },
    skew: overrides.skew ?? { x: 0, y: 0 },
    opacity: overrides.opacity ?? 1,
    size: overrides.size ?? 1,
    orientation: overrides.orientation ?? 0,
    ...(overrides.quat ? { quat: overrides.quat } : {}),
  };
}

function makeScene(overrides: Partial<AmSceneMeta> = {}): AmSceneMeta {
  return {
    title: 'Test Scene',
    width: 1080,
    height: 1920,
    fps: 60,
    fphs: 6000,
    totalTime: 3000,
    bgcolor: '#ff000000',
    bgcolorRgba: { r: 0, g: 0, b: 0, a: 1 },
    ...overrides,
  };
}

function makeLayer(overrides: Partial<AmLayer> = {}): AmLayer {
  return {
    tag: 'shape',
    id: '1',
    startTime: 0,
    endTime: 3000,
    transform: makeTransform(),
    effects: [],
    effectIds: [],
    edgeDecorations: [],
    shapeProperties: {},
    ...overrides,
  };
}

function makeProject(
  layers: AmLayer[],
  sceneOverrides: Partial<AmSceneMeta> = {},
): AmProject {
  return {
    scene: makeScene(sceneOverrides),
    media: [],
    bookmarks: [],
    layers,
  };
}

// ---------------------------------------------------------------------------
// 1. SimplexNoise
// ---------------------------------------------------------------------------

describe('math/simplexNoise', () => {
  it('reproduces Alight Motion % 255 permutation table quirk', () => {
    expect(SIMPLEX_PERM.length).toBe(512);
    expect(SIMPLEX_PERM_MOD_12.length).toBe(512);
    // p[0] = 151, p[1] = 160, p[254] = 156, p[255] = 180 (omitted by % 255)
    expect(SIMPLEX_PERM[0]).toBe(151);
    expect(SIMPLEX_PERM[254]).toBe(156);
    expect(SIMPLEX_PERM[255]).toBe(151);
    expect(SIMPLEX_PERM[256]).toBe(160);
    expect(SIMPLEX_PERM[510]).toBe(151);
    expect(SIMPLEX_PERM[511]).toBe(160);
    // Entry 180 (p[255]) never appears anywhere in SIMPLEX_PERM
    expect(Array.from(SIMPLEX_PERM).includes(180)).toBe(false);
    for (let i = 0; i < 512; i++) {
      expect(SIMPLEX_PERM_MOD_12[i]).toBe(SIMPLEX_PERM[i]! % 12);
    }
  });

  it('produces deterministic, bounded, non-trivial 2D/3D/4D simplex noise', () => {
    expect(simplexNoise2D(1.23, -4.56)).toBe(simplexNoise2D(1.23, -4.56));
    expect(simplexNoise3D(0.5, 24792.24781, 231571.93341)).toBe(
      simplexNoise3D(0.5, 24792.24781, 231571.93341),
    );
    expect(simplexNoise4D(-3.1, 2.7, 0.4, -1.9)).toBe(
      simplexNoise4D(-3.1, 2.7, 0.4, -1.9),
    );

    let min2 = Infinity, max2 = -Infinity;
    let min3 = Infinity, max3 = -Infinity;
    let min4 = Infinity, max4 = -Infinity;

    for (let i = -20; i <= 20; i++) {
      const a = i * 0.37;
      const b = i * -0.53 + 1.1;
      const c = i * 0.19 - 2.3;
      const d = i * -0.29 + 0.7;

      const v2 = simplexNoise2D(a, b);
      const v3 = simplexNoise3D(a, b, c);
      const v4 = simplexNoise4D(a, b, c, d);

      expect(Number.isFinite(v2)).toBe(true);
      expect(Number.isFinite(v3)).toBe(true);
      expect(Number.isFinite(v4)).toBe(true);

      min2 = Math.min(min2, v2); max2 = Math.max(max2, v2);
      min3 = Math.min(min3, v3); max3 = Math.max(max3, v3);
      min4 = Math.min(min4, v4); max4 = Math.max(max4, v4);
    }

    expect(min2).toBeGreaterThanOrEqual(-1.1);
    expect(max2).toBeLessThanOrEqual(1.1);
    expect(max2 - min2).toBeGreaterThan(0.5);

    expect(min3).toBeGreaterThanOrEqual(-1.1);
    expect(max3).toBeLessThanOrEqual(1.1);
    expect(max3 - min3).toBeGreaterThan(0.5);

    expect(min4).toBeGreaterThanOrEqual(-1.1);
    expect(max4).toBeLessThanOrEqual(1.1);
    expect(max4 - min4).toBeGreaterThan(0.5);
  });
});

// ---------------------------------------------------------------------------
// 2. Quaternion
// ---------------------------------------------------------------------------

describe('math/quaternion', () => {
  it('parses x,y,z,w strings and rejects malformed inputs', () => {
    expect(parseQuaternion('0,0,0,1')).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(parseQuaternion(' 0.1 , -0.2 , 0.3 , 0.9 ')).toEqual({
      x: 0.1,
      y: -0.2,
      z: 0.3,
      w: 0.9,
    });
    expect(parseQuaternion('0,0,1')).toBeNull();
    expect(parseQuaternion('0,0,0,1,2')).toBeNull();
    expect(parseQuaternion('0,,0,1')).toBeNull();
    expect(parseQuaternion('0,NaN,0,1')).toBeNull();
  });

  it('handles shortest-arc slerp, antipodal sign flip, and epsilon lerp fallback', () => {
    const q0 = IDENTITY_QUATERNION;
    const half90 = Math.PI / 4; // 90 deg around Z => half-angle 45 deg
    const q90z: Quaternion = { x: 0, y: 0, z: Math.sin(half90), w: Math.cos(half90) };

    const mid = slerpQuaternion(q0, q90z, 0.5);
    expect(mid.x).toBeCloseTo(0, 6);
    expect(mid.y).toBeCloseTo(0, 6);
    expect(mid.z).toBeCloseTo(Math.sin(Math.PI / 8), 6);
    expect(mid.w).toBeCloseTo(Math.cos(Math.PI / 8), 6);

    // Shortest-arc flip when dot < 0
    const negQ90z: Quaternion = {
      x: -q90z.x,
      y: -q90z.y,
      z: -q90z.z,
      w: -q90z.w,
    };
    const midNeg = slerpQuaternion(q0, negQ90z, 0.5);
    expect(midNeg.z).toBeCloseTo(mid.z, 6);
    expect(midNeg.w).toBeCloseTo(mid.w, 6);

    // Epsilon fallback (dot > 1 - 1.1920929e-7)
    const almostSame: Quaternion = { x: 0, y: 0, z: 1e-5, w: Math.sqrt(1 - 1e-10) };
    const lerped = slerpQuaternion(q0, almostSame, 0.4);
    expect(lerped.z).toBeCloseTo(4e-6, 9);
    expect(Number.isFinite(lerped.w)).toBe(true);
  });

  it('computes conjugate inverse, column-major mat3/mat4, and consistent vec3 rotation', () => {
    // 90 deg rotation around Z axis
    const angle = Math.PI / 2;
    const q: Quaternion = { x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) };
    const inv = quaternionInverse(q);
    expect(inv).toEqual({ x: -0, y: -0, z: -q.z, w: q.w });

    const v: Vec3 = { x: 1, y: 0, z: 2 };
    const rv = rotateVec3ByQuaternion(v, q);
    expect(rv.x).toBeCloseTo(0, 6);
    expect(rv.y).toBeCloseTo(1, 6);
    expect(rv.z).toBeCloseTo(2, 6);

    const restored = rotateVec3ByQuaternion(rv, inv);
    expect(restored.x).toBeCloseTo(v.x, 6);
    expect(restored.y).toBeCloseTo(v.y, 6);
    expect(restored.z).toBeCloseTo(v.z, 6);

    // Compare column-major mat3 and mat4 multiplication against rotateVec3ByQuaternion
    const m3 = quaternionToMat3(q);
    const m4 = quaternionToMat4(q);
    expect(m3.length).toBe(9);
    expect(m4.length).toBe(16);
    expect(m4[15]).toBe(1);

    // Column-major: M * v = col0*vx + col1*vy + col2*vz
    const m3x = m3[0]! * v.x + m3[3]! * v.y + m3[6]! * v.z;
    const m3y = m3[1]! * v.x + m3[4]! * v.y + m3[7]! * v.z;
    const m3z = m3[2]! * v.x + m3[5]! * v.y + m3[8]! * v.z;
    expect(m3x).toBeCloseTo(rv.x, 5);
    expect(m3y).toBeCloseTo(rv.y, 5);
    expect(m3z).toBeCloseTo(rv.z, 5);

    const m4x = m4[0]! * v.x + m4[4]! * v.y + m4[8]! * v.z + m4[12]!;
    const m4y = m4[1]! * v.x + m4[5]! * v.y + m4[9]! * v.z + m4[13]!;
    const m4z = m4[2]! * v.x + m4[6]! * v.y + m4[10]! * v.z + m4[14]!;
    expect(m4x).toBeCloseTo(rv.x, 5);
    expect(m4y).toBeCloseTo(rv.y, 5);
    expect(m4z).toBeCloseTo(rv.z, 5);
  });
});

// ---------------------------------------------------------------------------
// 3. Matrix2D
// ---------------------------------------------------------------------------

describe('math/matrix2d', () => {
  it('rotates clockwise in Y-down screen space', () => {
    const r = rot2D({ x: 10, y: 0 }, 90);
    expect(r.x).toBeCloseTo(0, 5);
    expect(r.y).toBeCloseTo(10, 5);
  });

  it('builds transformToMatrix in exact AM order and supports inversion', () => {
    const tf = makeEvalTransform({
      location: { x: 100, y: 200, z: 0 },
      pivot: { x: 10, y: -20 },
      rotation: 90,
      scale: { x: 2, y: 3 },
      skew: { x: 0.5, y: 0.25 },
      orientation: 30,
      size: 0.5,
    });

    const m = transformToMatrix(tf);

    // Manually apply step-by-step from right to left to point p = (4, 6):
    // 1. S(size, size)
    let p: Vec2 = { x: 4 * 0.5, y: 6 * 0.5 };
    // 2. R(orient)
    p = rot2D(p, 30);
    // 3. T(-piv)
    p = { x: p.x - 10, y: p.y - -20 };
    // 4. Skew(skx, sky)
    p = { x: p.x + 0.5 * p.y, y: 0.25 * p.x + p.y };
    // 5. S(sx, sy)
    p = { x: p.x * 2, y: p.y * 3 };
    // 6. R(rot)
    p = rot2D(p, 90);
    // 7. T(piv) + T(loc)
    p = { x: p.x + 10 + 100, y: p.y + -20 + 200 };

    const mapped = mapPoint(m, { x: 4, y: 6 });
    expect(mapped.x).toBeCloseTo(p.x, 5);
    expect(mapped.y).toBeCloseTo(p.y, 5);

    // Inversion check: M * inv(M) = I
    const inv = invertMatrix3x3(m);
    expect(inv).not.toBeNull();
    const prod = multiplyMatrix3x3(m, inv!);
    const id = identityMatrix3x3();
    for (let i = 0; i < 9; i++) {
      expect(prod[i]).toBeCloseTo(id[i]!, 6);
    }

    // Singular matrix returns null
    expect(invertMatrix3x3([0, 0, 1, 0, 0, 2, 0, 0, 1])).toBeNull();
  });

  it('swaps skew in reverseRotation, composes optiMatrix, and packs GLSL mat3', () => {
    const tf = makeEvalTransform({
      location: { x: 50, y: 80, z: 0 },
      skew: { x: 0.4, y: 0.1 },
    });
    const rev = transformToReverseRotationMatrix(tf);
    // Swapped skew: x' = x + 0.1*y + 50, y' = 0.4*x + y + 80
    const pt = mapPoint(rev, { x: 10, y: 20 });
    expect(pt.x).toBeCloseTo(10 + 0.1 * 20 + 50, 5);
    expect(pt.y).toBeCloseTo(0.4 * 10 + 20 + 80, 5);

    const parent = transformToMatrix(makeEvalTransform({ location: { x: 5, y: 7, z: 0 } }));
    const opti = transformToOptiMatrix(tf, 2, 3, 1, -1, parent);
    const optiPt = mapPoint(opti, { x: 10, y: 20 });
    expect(optiPt.x).toBeCloseTo((pt.x + 1) * 2 + 5, 5);
    expect(optiPt.y).toBeCloseTo((pt.y - 1) * 3 + 7, 5);

    const row = matrixToGlslMat3RowMajor(rev);
    const col = matrixToGlslMat3ColMajor(rev);
    expect(row[2]).toBeCloseTo(50, 5);
    expect(row[5]).toBeCloseTo(80, 5);
    // Column-major puts translation in indices 6, 7
    expect(col[6]).toBeCloseTo(50, 5);
    expect(col[7]).toBeCloseTo(80, 5);
    expect(col[1]).toBeCloseTo(row[3]!, 5);
    expect(col[3]).toBeCloseTo(row[1]!, 5);
  });
});

// ---------------------------------------------------------------------------
// 4. Easing
// ---------------------------------------------------------------------------

describe('eval/easing', () => {
  it('evaluates linear and cubicBezier including overshoot and negative t extrapolation', () => {
    expect(evaluateEasing(undefined, 0.37)).toBe(0.37);
    expect(evaluateEasing('linear', 0.37)).toBe(0.37);
    expect(evaluateEasing('local linear', 0.37)).toBe(0.37);

    // Extreme AM ease-out (0 0 0 1) and ease-in (1 0 1 1)
    expect(evaluateEasing('cubicBezier 0 0 0 1', 0)).toBeCloseTo(0, 5);
    expect(evaluateEasing('cubicBezier 0 0 0 1', 1)).toBeCloseTo(1, 5);
    expect(evaluateEasing('cubicBezier 0 0 0 1', 0.25)).toBeGreaterThan(0.5);
    expect(evaluateEasing('cubicBezier 1 0 1 1', 0.75)).toBeLessThan(0.5);

    // Real AM overshoot curve from samples/prstdap-1182.xml: dips below 0
    const dip = evaluateEasing('cubicBezier 0.32 -0.6 0.73 -0.35', 0.4);
    expect(dip).toBeLessThan(0);

    // Overshoot above 1
    const peak = solveCubicBezier(0.2, 1.8, 0.8, 1.5, 0.6);
    expect(peak).toBeGreaterThan(1.0);

    // Negative t secant extrapolation stays finite and smooth
    const neg = solveCubicBezier(0.42, 0, 0.58, 1, -0.1);
    expect(Number.isFinite(neg)).toBe(true);
    expect(neg).toBeLessThanOrEqual(0);
  });

  it('supports step, bounce, elastic, elasticStep, cyclic, random, reverse prefix, and aliases', () => {
    // Hard step
    expect(evaluateEasing('step 0.25 0', 0.1)).toBeCloseTo(0, 6);
    expect(evaluateEasing('step 0.25 0', 0.3)).toBeCloseTo(0.25, 6);
    expect(evaluateEasing('step 0.25 0', 0.76)).toBeCloseTo(0.75, 6);
    // Smoothed step transitions between 0 and 0.25 near end of step
    const smoothMid = evaluateEasing('step 0.25 0.5', 0.2);
    expect(smoothMid).toBeGreaterThan(0);
    expect(smoothMid).toBeLessThan(0.25);

    // Bounce
    expect(evaluateEasing('bounce 0.3 0.8', 0)).toBeCloseTo(0, 5);
    expect(evaluateEasing('bounce 0.3 0.8', 1)).toBeCloseTo(1, 5);
    expect(evaluateEasing('bounce 0 0.8', 0.5)).toBe(1);

    // Elastic & reverse elastic (real AM sample)
    const elasticSpec = 'elastic 0.3759995 1.0 0.0 1.0';
    const revElasticSpec = `reverse ${elasticSpec}`;
    const elasticFn = parseEasing(elasticSpec);
    const revElasticFn = parseEasing(revElasticSpec);
    expect(elasticFn(0)).toBeCloseTo(0, 5);
    expect(elasticFn(1)).toBeCloseTo(1, 3);
    for (const u of [0.1, 0.35, 0.6, 0.9]) {
      expect(revElasticFn(u)).toBeCloseTo(1.0 - elasticFn(1.0 - u), 6);
    }

    // ElasticStep
    expect(evaluateEasing('elasticStep 0.25 0.5', 0.1)).toBe(0);
    expect(Number.isFinite(evaluateEasing('elasticStep 0.25 0.5', 0.4))).toBe(true);

    // Cyclic
    expect(evaluateEasing('cyclic 0.5 0 0.5 0 0', 0)).toBeCloseTo(0, 4);
    expect(evaluateEasing('cyclic 0.5 0 0.5 0 0', 0.25)).toBeCloseTo(1, 4);
    expect(evaluateEasing('cyclic 0.5 0 0.5 1 0', 0.5)).toBeCloseTo(0.5, 4);

    // Random (uses simplexNoise2D, deterministic, anchored at t=0 and t=1)
    const rSpec = 'random 0.5 0.8 0.3 0.5 0.5 0.0';
    expect(evaluateEasing(rSpec, 0)).toBeCloseTo(0, 6);
    expect(evaluateEasing(rSpec, 1)).toBeCloseTo(1, 6);
    expect(evaluateEasing(rSpec, 0.42)).toBe(evaluateEasing(rSpec, 0.42));

    // Legacy / convenience aliases
    expect(evaluateEasing('overshoot 2', 0.7)).toBeGreaterThan(1);
    expect(evaluateEasing('back 1.70158', 0.7)).toBeGreaterThan(1);
    expect(evaluateEasing('pow 3', 0.5)).toBeCloseTo(0.125, 6);
    expect(evaluateEasing('quad', 0.5)).toBeCloseTo(0.25, 6);
    expect(evaluateEasing('cubic', 0.5)).toBeCloseTo(0.125, 6);
  });
});

// ---------------------------------------------------------------------------
// 5. Keyable Evaluation, 120 Hz Accum, Smoothing.Auto, KeyableCBKnot
// ---------------------------------------------------------------------------

describe('eval/keyable', () => {
  it('scans UNSORTED keyframes without mutating input and preserves t < 0 / t > 1', () => {
    const keyframes = [
      { t: 1.5, value: 150, easing: 'linear' },
      { t: -0.25, value: -25 },
      { t: 0.5, value: 50, easing: 'linear' },
    ];
    const originalOrder = keyframes.map((k) => k.t);

    expect(closestBeforeTime(keyframes, 0)?.t).toBe(-0.25);
    expect(closestAfterTime(keyframes, 0)?.t).toBe(0.5);
    expect(closestBeforeTime(keyframes, 1.0)?.t).toBe(0.5);
    expect(closestAfterTime(keyframes, 1.0)?.t).toBe(1.5);
    expect(closestBeforeTime(keyframes, -0.5)).toBeNull();
    expect(closestAfterTime(keyframes, 2.0)).toBeNull();

    // Input array was NOT mutated
    expect(keyframes.map((k) => k.t)).toEqual(originalOrder);

    const keyable: AmKeyable<number> = { value: 0, keyframes, keyed: true };
    // At t = 0.125 (halfway between -0.25 and 0.5), value is halfway between -25 and 50 = 12.5
    expect(evaluateKeyable(keyable, 0.125)).toBeCloseTo(12.5, 6);
    // At t = 1.0 (halfway between 0.5 and 1.5), value = 100
    expect(evaluateKeyable(keyable, 1.0)).toBeCloseTo(100, 6);
    // Clamp outside outer keyframes
    expect(evaluateKeyable(keyable, -1.0)).toBe(-25);
    expect(evaluateKeyable(keyable, 2.0)).toBe(150);
  });

  it('gives segment easing ownership to the END keyframe (after.easing)', () => {
    const keyable: AmKeyable<number> = {
      value: 0,
      keyed: true,
      keyframes: [
        { t: 0, value: 0, easing: 'quad' }, // must NOT govern [0, 1]
        { t: 1, value: 100, easing: 'cubic' }, // MUST govern [0, 1]
      ],
    };
    // cubic(0.5) = 0.125 -> 12.5 (not quad(0.5)=25)
    expect(evaluateKeyable(keyable, 0.5)).toBeCloseTo(12.5, 6);
  });

  it('evaluates Smoothing.Auto with smooth Catmull-Rom / cubic Hermite interpolation', () => {
    const scalarAuto: AmKeyable<number> = {
      value: 0,
      keyed: true,
      smoothing: 'auto',
      keyframes: [
        { t: 0.0, value: 0 },
        { t: 0.5, value: 100 },
        { t: 1.0, value: 0 },
      ],
    };
    // Passes exactly through keyframes
    expect(evaluateKeyable(scalarAuto, 0.0)).toBeCloseTo(0, 6);
    expect(evaluateKeyable(scalarAuto, 0.5)).toBeCloseTo(100, 6);
    expect(evaluateKeyable(scalarAuto, 1.0)).toBeCloseTo(0, 6);
    // Smooth curve bends above linear midpoint (50) at t=0.25 because tangent at peak is 0
    expect(evaluateKeyable(scalarAuto, 0.25)).toBeGreaterThan(55);

    const vec2Auto: AmKeyable<Vec2> = {
      value: { x: 0, y: 0 },
      keyed: true,
      smoothing: 'auto',
      keyframes: [
        { t: 0, value: { x: 0, y: 0 } },
        { t: 0.5, value: { x: 50, y: 100 } },
        { t: 1, value: { x: 100, y: 0 } },
      ],
    };
    const v2 = evaluateKeyable(vec2Auto, 0.25);
    expect(v2.x).toBeCloseTo(25, 5);
    expect(v2.y).toBeGreaterThan(55);

    const vec3Auto: AmKeyable<Vec3> = {
      value: { x: 0, y: 0, z: 0 },
      keyed: true,
      smoothing: 'auto',
      keyframes: [
        { t: 0, value: { x: 0, y: 0, z: 0 } },
        { t: 0.5, value: { x: 50, y: 100, z: 200 } },
        { t: 1, value: { x: 100, y: 0, z: 0 } },
      ],
    };
    const v3 = evaluateKeyable(vec3Auto, 0.25);
    expect(v3.x).toBeCloseTo(25, 5);
    expect(v3.y).toBeGreaterThan(55);
    expect(v3.z).toBeGreaterThan(110);
  });

  it('integrates HZ and RPM parameters at exact 120 Hz', () => {
    // Non-keyed HZ: v0 * elapsed * 1
    expect(evaluateKeyableAccum(constKey(2.5), 0.5, 4.0, 'hz')).toBeCloseTo(5.0, 6);
    // Non-keyed RPM: v0 * elapsed * 6 (1 rpm = 6 deg/sec)
    expect(evaluateKeyableAccum(constKey(10), 0.5, 2.0, 'rpm')).toBeCloseTo(60.0, 6);

    // Keyed HZ constant 2.0 over 1.0 s at t=0.5 => curSteps = 60, loop i=0..60 (61 samples) * 2 / 120
    const keyedHz: AmKeyable<number> = {
      value: 2,
      keyed: true,
      keyframes: [
        { t: 0, value: 2 },
        { t: 1, value: 2 },
      ],
    };
    expect(evaluateKeyableAccum(keyedHz, 0.5, 1.0, 'hz')).toBeCloseTo(
      (61 * 2.0) / 120.0,
      6,
    );

    // Keyed RPM linear ramp 0 -> 20 over 1.0 s at t=1.0 => sum_{i=0}^{120} (20 * i/120) / 20
    const keyedRpm: AmKeyable<number> = {
      value: 0,
      keyed: true,
      keyframes: [
        { t: 0, value: 0 },
        { t: 1, value: 20 },
      ],
    };
    const expectedRpm = (120 * 121) / 2 / 120; // 60.5
    expect(evaluateKeyableAccum(keyedRpm, 1.0, 1.0, 'rpm')).toBeCloseTo(expectedRpm, 6);
  });

  it('evaluates properties (quat slerp, color, vec2), transforms, fractionalTime, and KeyableCBKnot', () => {
    const layer = makeLayer({ startTime: 1000, endTime: 3000 });
    expect(fractionalTime(layer, 1500)).toBeCloseTo(0.25, 6);
    expect(sceneTimeFromLocalTime(layer, 0.25)).toBe(1500);

    // Quaternion property uses slerp
    const qProp = makeProp('quat', 'quat', IDENTITY_QUATERNION, [
      { t: 0, value: IDENTITY_QUATERNION },
      { t: 1, value: { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 } },
    ]);
    const qMid = evaluateProperty(qProp, 0.5) as Quaternion;
    expect(qMid.z).toBeCloseTo(Math.sin(Math.PI / 8), 6);
    expect(qMid.w).toBeCloseTo(Math.cos(Math.PI / 8), 6);

    // Transform evaluation
    const tr = makeTransform({
      location: { x: 10, y: 20, z: 30 },
      rotation: 45,
      scale: { x: 1.5, y: 2.0 },
    });
    const ev = evaluateTransform(tr, 0.5, makeScene());
    expect(ev.location).toEqual({ x: 10, y: 20, z: 30 });
    expect(ev.rotation).toBe(45);
    expect(ev.scale).toEqual({ x: 1.5, y: 2.0 });

    // KeyableCBKnot converts RELATIVE curveIn / curveOut to ABSOLUTE coordinates
    const knot: AmKeyableCBKnot = {
      p: {
        value: { x: 0, y: 0 },
        keyed: true,
        keyframes: [
          { t: 0, value: { x: 10, y: 20 } },
          { t: 1, value: { x: 30, y: 60 } },
        ],
      },
      curveIn: constKey<Vec2>({ x: -5, y: 3 }),
      curveOut: constKey<Vec2>({ x: 7, y: -4 }),
    };
    const evalKnot = evaluateKeyableKnot(knot, 0.5);
    expect(evalKnot.p).toEqual({ x: 20, y: 40 });
    expect(evalKnot.curveIn).toEqual({ x: 15, y: 43 });
    expect(evalKnot.curveOut).toEqual({ x: 27, y: 36 });

    const contours: AmPathContour[] = [{ closed: true, exclude: false, knots: [knot] }];
    const evalContours = evaluatePathContours(contours, 0.5);
    expect(evalContours).toHaveLength(1);
    expect(evalContours[0]!.closed).toBe(true);
    expect(evalContours[0]!.knots[0]).toEqual(evalKnot);
  });
});

// ---------------------------------------------------------------------------
// 6. Camera, Parenting, and Z-Sort
// ---------------------------------------------------------------------------

describe('eval/camera', () => {
  it('computes camera zoom, default camera, and active camera selection', () => {
    const scene = makeScene({ width: 1080, height: 1920 });
    const zoom = calcCameraZoom(scene, 60);
    // 1920 / tan(30 deg) / 2 = 960 * sqrt(3) ≈ 1662.7688
    expect(zoom).toBeCloseTo(960 * Math.sqrt(3), 2);

    const defCam = makeDefaultCamera(scene);
    expect(defCam.tag).toBe('camera');
    expect(defCam.transform.location.value.x).toBe(540);
    expect(defCam.transform.location.value.y).toBe(960);
    expect(defCam.transform.location.value.z).toBeCloseTo(-zoom, 3);

    const cam1 = makeLayer({ tag: 'camera', id: 'c1', startTime: 0, endTime: 1000 });
    const cam2 = makeLayer({ tag: 'camera', id: 'c2', startTime: 500, endTime: 2000 });
    const camHidden = makeLayer({
      tag: 'camera',
      id: 'c3',
      startTime: 0,
      endTime: 3000,
      hidden: true,
    });
    const proj = makeProject([cam1, cam2, camHidden]);

    // Last active non-hidden wins at t=750
    expect(getActiveCameraAtTime(proj, 750).id).toBe('c2');
    // Only cam1 active at t=200
    expect(getActiveCameraAtTime(proj, 200).id).toBe('c1');
    // Fallback to first non-hidden camera when none cover t=2500
    expect(getActiveCameraAtTime(proj, 2500).id).toBe('c1');
    // Fallback to default camera when no non-hidden cameras exist
    expect(getActiveCameraAtTime(makeProject([camHidden]), 500).id).toBe('0');
  });

  it('resolves recursive parenting, cycle guard, movealongpath3 bypass, and parenthelper', () => {
    const parent = makeLayer({
      id: 'p',
      transform: makeTransform({
        location: { x: 200, y: 100, z: 50 },
        rotation: 90,
        scale: { x: 2, y: 3 },
      }),
    });
    const child = makeLayer({
      id: 'c',
      parent: 'p',
      transform: makeTransform({
        location: { x: 10, y: 0, z: 25 },
        rotation: 15,
        scale: { x: 0.5, y: 0.5 },
      }),
    });
    const proj = makeProject([parent, child]);

    const res = applyLayerParenting(child, proj, 0);
    // localOffset = (10*2, 0*3) = (20, 0); rot2D((20,0), 90) = (0, 20)
    expect(res.location.x).toBeCloseTo(200, 4);
    expect(res.location.y).toBeCloseTo(120, 4);
    expect(res.location.z).toBeCloseTo(75, 4);
    expect(res.rotation).toBeCloseTo(105, 5);
    expect(res.scale.x).toBeCloseTo(1.0, 5);
    expect(res.scale.y).toBeCloseTo(1.5, 5);

    // Cycle guard: a -> b -> a must not hang
    const cycA = makeLayer({ id: 'a', parent: 'b', transform: makeTransform({ location: { x: 10, y: 0, z: 0 } }) });
    const cycB = makeLayer({ id: 'b', parent: 'a', transform: makeTransform({ location: { x: 20, y: 0, z: 0 } }) });
    const cycProj = makeProject([cycA, cycB]);
    const cycRes = applyLayerParenting(cycA, cycProj, 0);
    expect(cycRes.location.x).toBeCloseTo(30, 5);

    // movealongpath3 bypasses parenting
    const pathChild = makeLayer({
      id: 'mp',
      parent: 'p',
      transform: makeTransform({ location: { x: 7, y: 8, z: 9 } }),
      effects: [makeEffect('com.alightcreative.effect.movealongpath3')],
    });
    const mpRes = applyLayerParenting(pathChild, makeProject([parent, pathChild]), 0);
    expect(mpRes.location).toEqual({ x: 7, y: 8, z: 9 });

    // parenthelper: weighted scale & rotation disabled (rotateMode=1)
    const helperChild = makeLayer({
      id: 'hc',
      parent: 'p',
      transform: makeTransform({
        location: { x: 10, y: 0, z: 0 },
        rotation: 15,
        scale: { x: 1, y: 1 },
      }),
      effects: [
        makeEffect('com.alightcreative.effects.parenthelper', {
          scaleMode: makeProp('scaleMode', 'int', 2),
          scaleWeight: makeProp('scaleWeight', 'float', 0.5),
          rotateMode: makeProp('rotateMode', 'int', 1),
          autoRotate: makeProp('autoRotate', 'int', 0),
        }),
      ],
    });
    const hcRes = applyLayerParenting(helperChild, makeProject([parent, helperChild]), 0);
    // mix(1, 2, 0.5) = 1.5, mix(1, 3, 0.5) = 2.0, rotation = 90*0 + 15 = 15
    expect(hcRes.scale.x).toBeCloseTo(1.5, 5);
    expect(hcRes.scale.y).toBeCloseTo(2.0, 5);
    expect(hcRes.rotation).toBeCloseTo(15, 5);

    // Camera child does NOT inherit parent scale
    const camChild = makeLayer({
      tag: 'camera',
      id: 'camc',
      parent: 'p',
      transform: makeTransform({ scale: { x: 1, y: 1 } }),
    });
    const camRes = applyLayerParenting(camChild, makeProject([parent, camChild]), 0);
    expect(camRes.scale).toEqual({ x: 1, y: 1 });

    // parenthelper autoRotate=1 rolls rotation proportionally to X / circumference
    const rollParent = makeLayer({
      id: 'rp',
      transform: makeTransform({ location: { x: 314.159275, y: 0, z: 0 } }),
    });
    const rollChild = makeLayer({
      id: 'rc',
      parent: 'rp',
      transform: makeTransform({ location: { x: 0, y: 0, z: 0 }, rotation: 0 }),
      shapeProperties: { size: makeProp('size', 'vec2', { x: 50, y: 50 }) }, // width=100, radius=50, circ=100*pi
      effects: [
        makeEffect('com.alightcreative.effects.parenthelper', {
          autoRotate: makeProp('autoRotate', 'int', 1),
        }),
      ],
    });
    const rollRes = applyLayerParenting(rollChild, makeProject([rollParent, rollChild]), 0);
    // x = 100*pi => 1 full revolution = 360 deg
    expect(rollRes.rotation).toBeCloseTo(360, 2);
  });

  it('bakes 2.5D camera projection, culls dz <= 0, emits DoF/fog/motionblur4, and sorts by Z', () => {
    const scene = makeScene({ width: 1000, height: 1000 });
    const camProps: AmCameraProperties = {
      type: 'perspective',
      fov: constKey(90), // zoom = 1000 / tan(45 deg) / 2 = 500
      focusBlurEnabled: true,
      focusDistance: constKey(500),
      focusDepthOfField: constKey(100),
      focusBlurStrength: constKey(1.0),
      fogEnabled: true,
      fogColor: constKey<SolidColor>({ r: 0.2, g: 0.4, b: 0.6, a: 0.8 }),
      fogNearZ: constKey(500),
      fogFarZ: constKey(1500),
    };
    const cam = makeLayer({
      tag: 'camera',
      id: 'cam',
      transform: makeTransform({ location: { x: 500, y: 500, z: 0 }, rotation: 0 }),
      camera: camProps,
      effects: [
        makeEffect('com.alightcreative.effects.motionblur4', {
          tune: makeProp('tune', 'float', 1.25),
        }),
      ],
    });

    // Layer at dz = 1000 (2x zoom => cameraScale = 0.5)
    const farLayer = makeLayer({
      id: 'far',
      transform: makeTransform({ location: { x: 700, y: 500, z: 1000 }, scale: { x: 2, y: 2 } }),
    });
    // Layer behind camera (dz = -10 <= 0 => culled)
    const behindLayer = makeLayer({
      id: 'behind',
      transform: makeTransform({ location: { x: 500, y: 500, z: -10 } }),
    });

    const proj = makeProject([cam, farLayer, behindLayer], scene);

    const bakedFar = applyCameraAndParenting(farLayer, proj, 0);
    expect(bakedFar.hidden).toBe(false);
    expect(bakedFar.dz).toBeCloseTo(1000, 4);
    expect(bakedFar.cameraScale).toBeCloseTo(0.5, 4);
    // relX = 700 - 500 = 200 -> * 0.5 + 500 = 600
    expect(bakedFar.transform.location.x).toBeCloseTo(600, 3);
    expect(bakedFar.transform.scale.x).toBeCloseTo(1.0, 4);

    // Synthetic effects: DoF gaussianblur, fog solidcolor, propagated motionblur4
    expect(bakedFar.syntheticEffects.map((e) => e.id)).toEqual([
      'com.alightcreative.effects.gaussianblur',
      'com.alightcreative.solidcolor',
      'com.alightcreative.effects.motionblur4',
    ]);
    // DoF: max(|500 - 1000| - 100, 0) * 1 / (1000 + 50) = 400 / 1050
    expect(bakedFar.syntheticEffects[0]!.params.strength).toBeCloseTo(400 / 1050, 5);
    // Fog: clamp((1000 - 500) / 1000, 0, 1) * 0.8 = 0.4
    expect(bakedFar.syntheticEffects[1]!.params.alpha).toBeCloseTo(0.4, 5);
    expect(bakedFar.syntheticEffects[2]!.params.tune).toBe(1.25);

    // Near-plane culling
    const bakedBehind = bakeCamera(
      evaluateTransform(behindLayer.transform, 0),
      behindLayer,
      proj,
      0,
    );
    expect(bakedBehind.hidden).toBe(true);
    expect(bakedBehind.dz).toBe(-10);

    // Layer with its own motionblur4 does NOT receive duplicate camera motionblur4
    const mbLayer = makeLayer({
      id: 'mb',
      transform: makeTransform({ location: { x: 500, y: 500, z: 500 } }),
      effects: [makeEffect('com.alightcreative.effects.motionblur4')],
    });
    const bakedMb = bakeCamera(
      evaluateTransform(mbLayer.transform, 0),
      mbLayer,
      makeProject([cam, mbLayer], scene),
      0,
    );
    expect(
      bakedMb.syntheticEffects.some((e) => e.id === 'com.alightcreative.effects.motionblur4'),
    ).toBe(false);

    // Orthographic camera preserves cameraScale = 1 regardless of dz
    const orthoCam = makeLayer({
      tag: 'camera',
      id: 'ocam',
      transform: makeTransform({ location: { x: 500, y: 500, z: 0 } }),
      camera: { ...camProps, type: 'orthographic', focusBlurEnabled: false, fogEnabled: false },
    });
    const bakedOrtho = bakeCamera(
      evaluateTransform(farLayer.transform, 0),
      farLayer,
      makeProject([orthoCam, farLayer], scene),
      0,
    );
    expect(bakedOrtho.cameraScale).toBe(1);
    expect(bakedOrtho.transform.location.x).toBeCloseTo(700, 4);

    // Z-sort: ascending by -z (farther layers first), stable on equal z, trailing mask pinned last
    const lA = makeLayer({ id: 'A' });
    const lB = makeLayer({ id: 'B' });
    const lC = makeLayer({ id: 'C' });
    const lMask = makeLayer({ id: 'M', blending: 'mask' });
    const sorted = sortLayersByZ([
      { layer: lA, z: 0 },
      { layer: lB, z: 500 },
      { layer: lC, z: 0 },
      { layer: lMask, z: 9999 },
    ]);
    // B (z=500, -z=-500) first, then A & C (stable z=0), then M pinned last despite huge z
    expect(sorted.map((s) => s.layer.id)).toEqual(['B', 'A', 'C', 'M']);
  });
});

// ---------------------------------------------------------------------------
// 7. Repeat Effects & RepeatEasing
// ---------------------------------------------------------------------------

describe('eval/repeat', () => {
  it('identifies all 7 repeat effect IDs and computes blend ranges', () => {
    expect(REPEAT_EFFECT_IDS.length).toBe(7);
    for (const id of REPEAT_EFFECT_IDS) {
      expect(isRepeatEffectId(id)).toBe(true);
    }
    expect(isRepeatEffectId('com.alightcreative.effects.gaussianblur')).toBe(false);

    const red: SolidColor = { r: 1, g: 0, b: 0, a: 1 };
    const blue: SolidColor = { r: 0, g: 0, b: 1, a: 1 };
    expect(computeRepeatBlend(0, red, blue)).toEqual([red, red]);
    const [s1, e1] = computeRepeatBlend(0.5, red, blue);
    expect(s1).toEqual(red);
    expect(e1.r).toBeCloseTo(0.5, 6);
    expect(e1.b).toBeCloseTo(0.5, 6);
    const [s2, e2] = computeRepeatBlend(1.5, red, blue);
    expect(s2.r).toBeCloseTo(0.5, 6);
    expect(s2.b).toBeCloseTo(0.5, 6);
    expect(e2).toEqual(blue);
  });

  it('evaluates repeatWithEasing across all 4 shapes, invert, ease, and deterministic randomOrder', () => {
    const collect = (params: Parameters<typeof repeatWithEasing>[1]) => {
      const vals: number[] = [];
      repeatWithEasing(5, params, (_i, _b, interp) => vals.push(interp));
      return vals;
    };

    const ramp = collect({ shape: 0 });
    expect(ramp[0]!).toBeLessThan(ramp[4]!);

    const rampInv = collect({ shape: 0, invert: true });
    for (let i = 0; i < 5; i++) {
      expect(rampInv[i]).toBeCloseTo(1 - ramp[i]!, 5);
    }

    const square = collect({ shape: 1, start: 0.2, end: 0.8 });
    expect(square.every((v) => v >= 0 && v <= 1)).toBe(true);

    const smooth = collect({ shape: 2, start: 0, end: 1 });
    expect(smooth[2]!).toBeGreaterThan(smooth[0]!);

    const tri = collect({ shape: 3, start: 0, end: 1 });
    expect(tri[2]!).toBeGreaterThan(tri[0]!);

    // Deterministic Java LCG shuffle for randomOrder
    const randA = collect({ shape: 0, randomOrder: true, seed: 0.42 });
    const randB = collect({ shape: 0, randomOrder: true, seed: 0.42 });
    const randC = collect({ shape: 0, randomOrder: true, seed: 0.99 });
    expect(randA).toEqual(randB);
    expect(randA).not.toEqual(randC);
  });

  it('expands repeat.scatter deterministically with exact AM SimplexNoise3D constants', () => {
    const evolution = 1.25;
    const scatterSeed = 0.7;
    const radius = 250;
    const baseFill: SolidColor = { r: 1, g: 0, b: 0, a: 1 };
    const blendFill: SolidColor = { r: 0, g: 1, b: 0, a: 1 };

    const scatterEffect = makeEffect('com.alightcreative.effects.repeat.scatter', {
      count: makeProp('count', 'float', 4),
      radius: makeProp('radius', 'float', radius),
      evolution: makeProp('evolution', 'float', evolution),
      scatterSeed: makeProp('scatterSeed', 'float', scatterSeed),
      angle: makeProp('angle', 'float', 90),
      scale: makeProp('scale', 'float', 2.0),
      alpha: makeProp('alpha', 'float', 0.5),
      blend: makeProp('blend', 'float', 1.0),
      colorAltCopies: makeProp('colorAltCopies', 'bool', true),
      fillColor: makeProp('fillColor', 'color', blendFill),
      offset: makeProp('offset', 'vec2', { x: 0, y: 0 }),
    });

    const layer = makeLayer({ effects: [scatterEffect] });
    const baseTf = makeEvalTransform({ location: { x: 540, y: 960, z: 0 } });

    const copies1 = expandRepeatEffects(layer, baseTf, baseFill, 0);
    const copies2 = expandRepeatEffects(layer, baseTf, baseFill, 0);
    expect(copies1).toEqual(copies2);
    expect(copies1).toHaveLength(4);

    for (let i = 0; i < 4; i++) {
      const expectedDx =
        simplexNoise3D(evolution, 0.31 + 24791.93781 * scatterSeed, 231571.93341 * i) *
        radius;
      const expectedDy =
        simplexNoise3D(evolution, 0.25 + 30452.37729 * scatterSeed, 733243.74533 * i) *
        radius;
      expect(copies1[i]!.transform.location.x).toBeCloseTo(540 + expectedDx, 6);
      expect(copies1[i]!.transform.location.y).toBeCloseTo(960 + expectedDy, 6);
      if (i % 2 === 1) {
        // colorAltCopies resets odd copies to baseFill
        expect(copies1[i]!.fillColor).toEqual(baseFill);
      }
    }
  });

  it('expands line, grid, radial, path, echokf, legacy repeat, and stacked repeats', () => {
    const baseTf = makeEvalTransform({ location: { x: 100, y: 200, z: 0 } });

    // Grid 2x2 with stagger
    const gridLayer = makeLayer({
      effects: [
        makeEffect('com.alightcreative.effects.repeat.grid', {
          count: makeProp('count', 'float', 2),
          position: makeProp('position', 'vec2', { x: 200, y: 100 }),
          stagger: makeProp('stagger', 'float', 25),
        }),
      ],
    });
    const gridCopies = expandRepeatEffects(gridLayer, baseTf, undefined, 0);
    expect(gridCopies).toHaveLength(4);
    // row 0, col 0 -> (100, 200); row 1, col 0 -> (100 + 25, 200 + 50)
    expect(gridCopies[0]!.transform.location.x).toBeCloseTo(100, 5);
    expect(gridCopies[2]!.transform.location.x).toBeCloseTo(125, 5);
    expect(gridCopies[2]!.transform.location.y).toBeCloseTo(250, 5);

    // Radial
    const radialLayer = makeLayer({
      effects: [
        makeEffect('com.alightcreative.effects.repeat.radial', {
          count: makeProp('count', 'float', 4),
          radius: makeProp('radius', 'float', 150),
          sweep: makeProp('sweep', 'float', 360),
          startAngle: makeProp('startAngle', 'float', 0),
          baseScale: makeProp('baseScale', 'float', 0.8),
        }),
      ],
    });
    const radialCopies = expandRepeatEffects(radialLayer, baseTf, undefined, 0);
    expect(radialCopies).toHaveLength(4);
    expect(radialCopies[0]!.transform.pivot.y).toBeCloseTo(-150, 5);
    expect(radialCopies[0]!.transform.location.y).toBeCloseTo(350, 5);
    expect(radialCopies[0]!.transform.size).toBeCloseTo(0.8, 5);

    // Path repeat with custom sampler + tangent
    const pathLayer = makeLayer({
      effects: [
        makeEffect('com.alightcreative.effects.repeat.path', {
          count: makeProp('count', 'float', 3),
          tangent: makeProp('tangent', 'bool', true),
        }),
      ],
    });
    const pathCopies = expandRepeatEffects(pathLayer, baseTf, undefined, 0, undefined, {
      pathSampler: (d) => ({ x: d * 100, y: 50, tanX: 1, tanY: 0 }),
    });
    expect(pathCopies).toHaveLength(3);
    expect(pathCopies[1]!.transform.location.x).toBeCloseTo(50, 5);
    expect(pathCopies[1]!.transform.rotation).toBeCloseTo(-90, 2);

    // EchoKF mode 1: echoes first, original last
    const echoLayer = makeLayer({
      effects: [
        makeEffect('com.alightcreative.effects.repeat.echokf', {
          count: makeProp('count', 'float', 2),
          seconds: makeProp('seconds', 'float', 1.0),
          alpha: makeProp('alpha', 'float', 0.2),
          mode: makeProp('mode', 'int', 1),
        }),
      ],
    });
    const echoCopies = expandRepeatEffects(echoLayer, baseTf, undefined, 1500);
    expect(echoCopies).toHaveLength(3);
    expect(echoCopies[0]!.timeOffsetMs).toBe(-1000);
    expect(echoCopies[1]!.timeOffsetMs).toBe(-500);
    expect(echoCopies[2]!.timeOffsetMs).toBe(0);

    // EchoKF mode 0: original first, then echoes from newest to oldest
    const echoMode0Layer = makeLayer({
      effects: [
        makeEffect('com.alightcreative.effects.repeat.echokf', {
          count: makeProp('count', 'float', 2),
          seconds: makeProp('seconds', 'float', 1.0),
          alpha: makeProp('alpha', 'float', 0.2),
          mode: makeProp('mode', 'int', 0),
        }),
        // Hidden repeat effect must be ignored
        makeEffect('com.alightcreative.effects.repeat.line', {
          count: makeProp('count', 'float', 10),
        }, true),
      ],
    });
    const echo0Copies = expandRepeatEffects(echoMode0Layer, baseTf, undefined, 1500);
    expect(echo0Copies).toHaveLength(3);
    expect(echo0Copies[0]!.timeOffsetMs).toBe(0);
    expect(echo0Copies[1]!.timeOffsetMs).toBe(-500);
    expect(echo0Copies[2]!.timeOffsetMs).toBe(-1000);

    // Stacked repeats: line(2) x legacy repeat(3) = 6 copies
    const stackedLayer = makeLayer({
      effects: [
        makeEffect('com.alightcreative.effects.repeat.line', {
          count: makeProp('count', 'float', 2),
          position: makeProp('position', 'vec2', { x: 100, y: 0 }),
        }),
        makeEffect('com.alightcreative.effects.repeat', {
          count: makeProp('count', 'float', 3),
          offset: makeProp('offset', 'vec2', { x: 0, y: 10 }),
          time: makeProp('time', 'float', 1),
        }),
      ],
    });
    const stackedCopies = expandRepeatEffects(stackedLayer, baseTf, undefined, 500, undefined, {
      fphs: 6000,
    });
    expect(stackedCopies).toHaveLength(6);
    expect(stackedCopies[1]!.timeOffsetMs).toBe(-17);
  });
});

// ---------------------------------------------------------------------------
// 8. Retiming & SpeedMap
// ---------------------------------------------------------------------------

describe('eval/retime', () => {
  function makeNestedLayer(
    retime: AmSceneMeta['retime'],
    opts: {
      layerEnd?: number;
      nestedTotal?: number;
      inMark?: number;
      outMark?: number;
      speed?: number;
      inTime?: number;
    } = {},
  ): AmLayer {
    const nestedTotal = opts.nestedTotal ?? 1000;
    const nestedProject = makeProject([], {
      totalTime: nestedTotal,
      fps: 60,
      fphs: 6000,
      retime,
      retimeInMark: opts.inMark ?? 0,
      retimeOutMark: opts.outMark ?? 0,
    });
    return makeLayer({
      tag: 'embedScene',
      id: 'embed1',
      startTime: 0,
      endTime: opts.layerEnd ?? 2000,
      inTime: opts.inTime ?? 0,
      nestedSceneSpeedFactor: opts.speed ?? 1.0,
      nestedScene: nestedProject,
    });
  }

  // Frame midpoint at 60 fps (`fphs = 6000`): `trunc((frame * 100000 + 50000) / 6000)`
  const frameMid60 = (ms: number) => {
    const f = Math.trunc((ms * 6000) / 100000);
    return Math.trunc((f * 100000 + 50000) / 6000);
  };

  it('handles all 6 retimeNestedScene modes accurately', () => {
    const fphs = 6000;

    // 1. OFF: direct linear + inTime + speedFactor, clamped to nestedTotal - 1
    const offLayer = makeNestedLayer('off', { inTime: 100, speed: 2.0, nestedTotal: 1000 });
    const offMid = retimeNestedScene(offLayer, 200, fphs);
    expect(offMid.visible).toBe(true);
    expect(offMid.timeMs).toBe(500);
    expect(retimeNestedScene(offLayer, 800, fphs).timeMs).toBe(999);

    // 2. STRETCH: 2000ms layer stretches 1000ms nested scene linearly
    const stretchLayer = makeNestedLayer('stretch', { layerEnd: 2000, nestedTotal: 1000 });
    const sHalf = retimeNestedScene(stretchLayer, frameMid60(1000), fphs);
    expect(sHalf.visible).toBe(true);
    expect(sHalf.timeMs).toBeGreaterThan(480);
    expect(sHalf.timeMs).toBeLessThan(520);

    // 3. FREEZE: advances at 1x then freezes near end/outMark
    const freezeLayer = makeNestedLayer('freeze', {
      layerEnd: 2000,
      nestedTotal: 1000,
      outMark: 800,
    });
    const fEarly = retimeNestedScene(freezeLayer, frameMid60(400), fphs);
    const fFrozen = retimeNestedScene(freezeLayer, frameMid60(1500), fphs);
    expect(fEarly.visible).toBe(true);
    expect(fEarly.timeMs).toBeGreaterThan(380);
    expect(fEarly.timeMs).toBeLessThan(420);
    expect(fFrozen.visible).toBe(true);
    expect(fFrozen.timeMs).toBe(800);

    // 4. BLANK: visible <= nestedTotal, hidden > nestedTotal
    const blankLayer = makeNestedLayer('blank', { layerEnd: 2000, nestedTotal: 1000 });
    const bIn = retimeNestedScene(blankLayer, frameMid60(500), fphs);
    const bPast = retimeNestedScene(blankLayer, frameMid60(1200), fphs);
    expect(bIn.visible).toBe(true);
    expect(bIn.timeMs).toBeGreaterThan(480);
    expect(bPast.visible).toBe(false);

    // 5. LOOP: wraps modulo middle span
    const loopLayer = makeNestedLayer('loop', { layerEnd: 3000, nestedTotal: 1000 });
    const lWrap = retimeNestedScene(loopLayer, frameMid60(1500), fphs);
    expect(lWrap.visible).toBe(true);
    expect(lWrap.timeMs).toBeGreaterThan(450);
    expect(lWrap.timeMs).toBeLessThan(550);

    // 6. LOOP-STRETCH: evenly divides rounded loop count across localMidDuration
    const loopStretchLayer = makeNestedLayer('loop-stretch', {
      layerEnd: 2400,
      nestedTotal: 1000,
    });
    // 2400 / 1000 rounds to 2 loops -> loopDur ≈ 1200 -> at t=600 we are ~50% through loop 1 (~500ms)
    const lsHalf = retimeNestedScene(loopStretchLayer, frameMid60(600), fphs);
    expect(lsHalf.visible).toBe(true);
    expect(lsHalf.timeMs).toBeGreaterThan(460);
    expect(lsHalf.timeMs).toBeLessThan(540);

    // Supersampled fphs caps at 192000
    expect(lsHalf.fphs).toBe(192000);

    // Missing nestedScene returns visible: false
    expect(retimeNestedScene(makeLayer(), 500, fphs).visible).toBe(false);

    // Intro/outro marks with stretch: [0..200] intro at 1x, [200..1800] stretched [200..800], [1800..2000] outro at 1x
    const markedLayer = makeNestedLayer('stretch', {
      layerEnd: 2000,
      nestedTotal: 1000,
      inMark: 200,
      outMark: 800,
    });
    const mIntro = retimeNestedScene(markedLayer, frameMid60(100), fphs);
    const mMid = retimeNestedScene(markedLayer, frameMid60(1000), fphs);
    const mOutro = retimeNestedScene(markedLayer, frameMid60(1900), fphs);
    expect(mIntro.timeMs).toBeGreaterThan(85);
    expect(mIntro.timeMs).toBeLessThan(115);
    expect(mMid.timeMs).toBeGreaterThan(485);
    expect(mMid.timeMs).toBeLessThan(515);
    expect(mOutro.timeMs).toBeGreaterThan(885);
    expect(mOutro.timeMs).toBeLessThan(915);
  });

  it('computes trapezoidal itemDurationBetween and quadratic/cubicBezier evaluateSpeedMap', () => {
    // 2 * (1000 - 0) / (1 + 3) = 500
    expect(itemDurationBetween(0, 1, 1000, 3)).toBeCloseTo(500, 6);
    // Clamps speeds < 0.001 to 0.001
    expect(itemDurationBetween(0, 0, 1, 0)).toBeCloseTo(1000, 6);

    // Linear speedMap: constant acceleration in item time => v(s) = sqrt(v0^2 + (v1^2 - v0^2) * u)
    const linearSpeed: AmKeyable<number> = {
      value: 1,
      keyed: true,
      keyframes: [
        { t: 0, value: 1 },
        { t: 1000, value: 3, easing: 'linear' },
      ],
    };
    expect(evaluateSpeedMap(linearSpeed, 0)).toBeCloseTo(1, 6);
    expect(evaluateSpeedMap(linearSpeed, 1000)).toBeCloseTo(3, 6);
    // At s = 500: sqrt((1^2 + 3^2) / 2) = sqrt(5) ≈ 2.2360679775
    expect(evaluateSpeedMap(linearSpeed, 500)).toBeCloseTo(Math.sqrt(5), 5);

    // CubicBezier speedMap
    const bezierSpeed: AmKeyable<number> = {
      value: 1,
      keyed: true,
      keyframes: [
        { t: 0, value: 1 },
        { t: 1000, value: 5, easing: 'cubicBezier 0.42 0 0.58 1' },
      ],
    };
    expect(evaluateSpeedMap(bezierSpeed, 500)).toBeCloseTo(3, 4);

    // Unsupported easing throws
    const badSpeed: AmKeyable<number> = {
      value: 1,
      keyed: true,
      keyframes: [
        { t: 0, value: 1 },
        { t: 1000, value: 2, easing: 'bounce 0.3 0.8' },
      ],
    };
    expect(() => evaluateSpeedMap(badSpeed, 500)).toThrow();
  });
});
