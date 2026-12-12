import type {
  AmCBKnot,
  AmEvaluatedContour,
  AmEvaluatedTransform,
  AmPropertyValue,
  SolidColor,
  Vec2,
} from '@web-motion/am-core';
import type {
  IJsEffectSandbox,
  LiveShapeOutput,
  ScriptRunContext,
  ScriptRunOutput,
} from '../internal.js';
import type {
  EffectCatalogEntry,
  EffectParamDef,
  ShapeCatalogEntry,
} from '../types.js';

// Classic Perlin 256-entry permutation table
const PERLIN_P = new Uint8Array([
  151, 160, 137, 91, 90, 15, 131, 13, 201, 95, 96, 53, 194, 233, 7, 225,
  140, 36, 103, 30, 69, 142, 8, 99, 37, 240, 21, 10, 23, 190, 6, 148,
  247, 120, 234, 75, 0, 26, 197, 62, 94, 252, 219, 203, 117, 35, 11, 32,
  57, 177, 33, 88, 237, 149, 56, 87, 174, 20, 125, 136, 171, 168, 68, 175,
  74, 165, 71, 134, 139, 48, 27, 166, 77, 146, 158, 231, 83, 111, 229, 122,
  60, 211, 133, 230, 220, 105, 92, 41, 55, 46, 245, 40, 244, 102, 143, 54,
  65, 25, 63, 161, 1, 216, 80, 73, 209, 76, 132, 187, 208, 89, 18, 169,
  200, 196, 135, 130, 116, 188, 159, 86, 164, 100, 109, 198, 173, 186, 3, 64,
  52, 217, 226, 250, 124, 123, 5, 202, 38, 147, 118, 126, 255, 82, 85, 212,
  207, 206, 59, 227, 47, 16, 58, 17, 182, 189, 28, 42, 223, 183, 170, 213,
  119, 248, 152, 2, 44, 154, 163, 70, 221, 153, 101, 155, 167, 43, 172, 9,
  129, 22, 39, 253, 19, 98, 108, 110, 79, 113, 224, 232, 178, 185, 112, 104,
  218, 246, 97, 228, 251, 34, 242, 193, 238, 210, 144, 12, 191, 179, 162, 241,
  81, 51, 145, 235, 249, 14, 239, 107, 49, 192, 214, 31, 181, 199, 106, 157,
  184, 84, 204, 176, 115, 121, 50, 45, 127, 4, 150, 254, 138, 236, 205, 93,
  222, 114, 67, 29, 24, 72, 243, 141, 128, 195, 78, 66, 215, 61, 156, 180,
]);

// Exact Alight Motion SimplexNoiseKt quirk: uses `i % 255` instead of `i & 255`
const PERM = new Uint8Array(512);
const PERM_MOD12 = new Uint8Array(512);
for (let i = 0; i < 512; i++) {
  const val = PERLIN_P[i % 255]!;
  PERM[i] = val;
  PERM_MOD12[i] = val % 12;
}

const GRAD3: readonly [number, number, number][] = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
];

const GRAD4: readonly [number, number, number, number][] = [
  [0, 1, 1, 1], [0, 1, 1, -1], [0, 1, -1, 1], [0, 1, -1, -1],
  [0, -1, 1, 1], [0, -1, 1, -1], [0, -1, -1, 1], [0, -1, -1, -1],
  [1, 0, 1, 1], [1, 0, 1, -1], [1, 0, -1, 1], [1, 0, -1, -1],
  [-1, 0, 1, 1], [-1, 0, 1, -1], [-1, 0, -1, 1], [-1, 0, -1, -1],
  [1, 1, 0, 1], [1, 1, 0, -1], [1, -1, 0, 1], [1, -1, 0, -1],
  [-1, 1, 0, 1], [-1, 1, 0, -1], [-1, -1, 0, 1], [-1, -1, 0, -1],
  [1, 1, 1, 0], [1, 1, -1, 0], [1, -1, 1, 0], [1, -1, -1, 0],
  [-1, 1, 1, 0], [-1, 1, -1, 0], [-1, -1, 1, 0], [-1, -1, -1, 0],
];

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const F3 = 1 / 3;
const G3 = 1 / 6;
const F4 = (Math.sqrt(5) - 1) / 4;
const G4 = (5 - Math.sqrt(5)) / 20;

function fastFloor(x: number): number {
  const xi = Math.trunc(x);
  return x < xi ? xi - 1 : xi;
}

function simplexNoise2D(xin: number, yin: number): number {
  const s = (xin + yin) * F2;
  const i = fastFloor(xin + s);
  const j = fastFloor(yin + s);
  const t = (i + j) * G2;
  const X0 = i - t;
  const Y0 = j - t;
  const x0 = xin - X0;
  const y0 = yin - Y0;

  let i1 = 0;
  let j1 = 1;
  if (x0 > y0) {
    i1 = 1;
    j1 = 0;
  }

  const x1 = x0 - i1 + G2;
  const y1 = y0 - j1 + G2;
  const x2 = x0 - 1 + 2 * G2;
  const y2 = y0 - 1 + 2 * G2;

  const ii = i & 255;
  const jj = j & 255;
  const gi0 = PERM_MOD12[ii + PERM[jj]!]!;
  const gi1 = PERM_MOD12[ii + i1 + PERM[jj + j1]!]!;
  const gi2 = PERM_MOD12[ii + 1 + PERM[jj + 1]!]!;

  let n0 = 0;
  let t0 = 0.5 - x0 * x0 - y0 * y0;
  if (t0 >= 0) {
    t0 *= t0;
    const g = GRAD3[gi0]!;
    n0 = t0 * t0 * (g[0] * x0 + g[1] * y0);
  }

  let n1 = 0;
  let t1 = 0.5 - x1 * x1 - y1 * y1;
  if (t1 >= 0) {
    t1 *= t1;
    const g = GRAD3[gi1]!;
    n1 = t1 * t1 * (g[0] * x1 + g[1] * y1);
  }

  let n2 = 0;
  let t2 = 0.5 - x2 * x2 - y2 * y2;
  if (t2 >= 0) {
    t2 *= t2;
    const g = GRAD3[gi2]!;
    n2 = t2 * t2 * (g[0] * x2 + g[1] * y2);
  }

  return 70.0 * (n0 + n1 + n2);
}

function simplexNoise3D(xin: number, yin: number, zin: number): number {
  const s = (xin + yin + zin) * F3;
  const i = fastFloor(xin + s);
  const j = fastFloor(yin + s);
  const k = fastFloor(zin + s);
  const t = (i + j + k) * G3;
  const x0 = xin - (i - t);
  const y0 = yin - (j - t);
  const z0 = zin - (k - t);

  let i1: number, j1: number, k1: number;
  let i2: number, j2: number, k2: number;
  if (x0 >= y0) {
    if (y0 >= z0) {
      i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0;
    } else if (x0 >= z0) {
      i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1;
    } else {
      i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1;
    }
  } else {
    if (y0 < z0) {
      i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1;
    } else if (x0 < z0) {
      i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1;
    } else {
      i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0;
    }
  }

  const x1 = x0 - i1 + G3;
  const y1 = y0 - j1 + G3;
  const z1 = z0 - k1 + G3;
  const x2 = x0 - i2 + 2 * G3;
  const y2 = y0 - j2 + 2 * G3;
  const z2 = z0 - k2 + 2 * G3;
  const x3 = x0 - 1 + 3 * G3;
  const y3 = y0 - 1 + 3 * G3;
  const z3 = z0 - 1 + 3 * G3;

  const ii = i & 255;
  const jj = j & 255;
  const kk = k & 255;
  const gi0 = PERM_MOD12[ii + PERM[jj + PERM[kk]!]!]!;
  const gi1 = PERM_MOD12[ii + i1 + PERM[jj + j1 + PERM[kk + k1]!]!]!;
  const gi2 = PERM_MOD12[ii + i2 + PERM[jj + j2 + PERM[kk + k2]!]!]!;
  const gi3 = PERM_MOD12[ii + 1 + PERM[jj + 1 + PERM[kk + 1]!]!]!;

  let n0 = 0;
  let t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
  if (t0 >= 0) {
    t0 *= t0;
    const g = GRAD3[gi0]!;
    n0 = t0 * t0 * (g[0] * x0 + g[1] * y0 + g[2] * z0);
  }

  let n1 = 0;
  let t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
  if (t1 >= 0) {
    t1 *= t1;
    const g = GRAD3[gi1]!;
    n1 = t1 * t1 * (g[0] * x1 + g[1] * y1 + g[2] * z1);
  }

  let n2 = 0;
  let t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
  if (t2 >= 0) {
    t2 *= t2;
    const g = GRAD3[gi2]!;
    n2 = t2 * t2 * (g[0] * x2 + g[1] * y2 + g[2] * z2);
  }

  let n3 = 0;
  let t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
  if (t3 >= 0) {
    t3 *= t3;
    const g = GRAD3[gi3]!;
    n3 = t3 * t3 * (g[0] * x3 + g[1] * y3 + g[2] * z3);
  }

  return 32.0 * (n0 + n1 + n2 + n3);
}

function simplexNoise4D(x: number, y: number, z: number, w: number): number {
  const s = (x + y + z + w) * F4;
  const i = fastFloor(x + s);
  const j = fastFloor(y + s);
  const k = fastFloor(z + s);
  const l = fastFloor(w + s);
  const t = (i + j + k + l) * G4;
  const x0 = x - (i - t);
  const y0 = y - (j - t);
  const z0 = z - (k - t);
  const w0 = w - (l - t);

  let rankx = 0;
  let ranky = 0;
  let rankz = 0;
  let rankw = 0;
  if (x0 > y0) rankx++; else ranky++;
  if (x0 > z0) rankx++; else rankz++;
  if (x0 > w0) rankx++; else rankw++;
  if (y0 > z0) ranky++; else rankz++;
  if (y0 > w0) ranky++; else rankw++;
  if (z0 > w0) rankz++; else rankw++;

  const i1 = rankx >= 3 ? 1 : 0;
  const j1 = ranky >= 3 ? 1 : 0;
  const k1 = rankz >= 3 ? 1 : 0;
  const l1 = rankw >= 3 ? 1 : 0;
  const i2 = rankx >= 2 ? 1 : 0;
  const j2 = ranky >= 2 ? 1 : 0;
  const k2 = rankz >= 2 ? 1 : 0;
  const l2 = rankw >= 2 ? 1 : 0;
  const i3 = rankx >= 1 ? 1 : 0;
  const j3 = ranky >= 1 ? 1 : 0;
  const k3 = rankz >= 1 ? 1 : 0;
  const l3 = rankw >= 1 ? 1 : 0;

  const x1 = x0 - i1 + G4;
  const y1 = y0 - j1 + G4;
  const z1 = z0 - k1 + G4;
  const w1 = w0 - l1 + G4;
  const x2 = x0 - i2 + 2 * G4;
  const y2 = y0 - j2 + 2 * G4;
  const z2 = z0 - k2 + 2 * G4;
  const w2 = w0 - l2 + 2 * G4;
  const x3 = x0 - i3 + 3 * G4;
  const y3 = y0 - j3 + 3 * G4;
  const z3 = z0 - k3 + 3 * G4;
  const w3 = w0 - l3 + 3 * G4;
  const x4 = x0 - 1 + 4 * G4;
  const y4 = y0 - 1 + 4 * G4;
  const z4 = z0 - 1 + 4 * G4;
  const w4 = w0 - 1 + 4 * G4;

  const ii = i & 255;
  const jj = j & 255;
  const kk = k & 255;
  const ll = l & 255;
  const gi0 = PERM[ii + PERM[jj + PERM[kk + PERM[ll]!]!]!]! % 32;
  const gi1 = PERM[ii + i1 + PERM[jj + j1 + PERM[kk + k1 + PERM[ll + l1]!]!]!]! % 32;
  const gi2 = PERM[ii + i2 + PERM[jj + j2 + PERM[kk + k2 + PERM[ll + l2]!]!]!]! % 32;
  const gi3 = PERM[ii + i3 + PERM[jj + j3 + PERM[kk + k3 + PERM[ll + l3]!]!]!]! % 32;
  const gi4 = PERM[ii + 1 + PERM[jj + 1 + PERM[kk + 1 + PERM[ll + 1]!]!]!]! % 32;

  const contrib = (cx: number, cy: number, cz: number, cw: number, gi: number): number => {
    let tc = 0.6 - cx * cx - cy * cy - cz * cz - cw * cw;
    if (tc < 0) return 0;
    tc *= tc;
    const g = GRAD4[gi]!;
    return tc * tc * (g[0] * cx + g[1] * cy + g[2] * cz + g[3] * cw);
  };

  return 27.0 * (
    contrib(x0, y0, z0, w0, gi0) +
    contrib(x1, y1, z1, w1, gi1) +
    contrib(x2, y2, z2, w2, gi2) +
    contrib(x3, y3, z3, w3, gi3) +
    contrib(x4, y4, z4, w4, gi4)
  );
}

/**
 * Exact Alight Motion `SimplexNoiseKt.simplexNoise` (1D-4D) preserving the `% 255` permutation table quirk.
 */
export function amSimplexNoise(x: number, y?: number, z?: number, w?: number): number {
  if (w !== undefined) return simplexNoise4D(x, y ?? 0, z ?? 0, w);
  if (z !== undefined) return simplexNoise3D(x, y ?? 0, z);
  if (y !== undefined) return simplexNoise2D(x, y);
  return simplexNoise2D(x, 0);
}

/**
 * Period-1 triangle wave in `[-1, 1]` matching `ScriptExecutorKt.triangle`:
 * `|((x + 0.75) mod 1) - 0.5| * 4 - 1`.
 */
export function amTriangle(x: number): number {
  const m = (((x + 0.75) % 1) + 1) % 1;
  return Math.abs(m - 0.5) * 4 - 1;
}

function hsvToRgb(hsv: [number, number, number] | { h: number; s: number; v: number }): [number, number, number] {
  const h = Array.isArray(hsv) ? hsv[0] : hsv.h;
  const s = Array.isArray(hsv) ? hsv[1] : hsv.s;
  const v = Array.isArray(hsv) ? hsv[2] : hsv.v;
  const hh = (((h % 360) + 360) % 360) / 60;
  const c = v * s;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (hh < 1) { r = c; g = x; b = 0; }
  else if (hh < 2) { r = x; g = c; b = 0; }
  else if (hh < 3) { r = 0; g = c; b = x; }
  else if (hh < 4) { r = 0; g = x; b = c; }
  else if (hh < 5) { r = x; g = 0; b = c; }
  else { r = c; g = 0; b = x; }
  return [r + m, g + m, b + m];
}

function rgbToHsv(rgb: [number, number, number] | { r: number; g: number; b: number }): [number, number, number] {
  const r = Array.isArray(rgb) ? rgb[0] : rgb.r;
  const g = Array.isArray(rgb) ? rgb[1] : rgb.g;
  const b = Array.isArray(rgb) ? rgb[2] : rgb.b;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 1e-8) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
    if (h < 0) h += 360;
  }
  const s = max > 1e-8 ? d / max : 0;
  return [h, s, max];
}

export interface JsEffectSandboxOptions {
  simplexNoise?: (x: number, y?: number, z?: number, w?: number) => number;
  onLog?: (message: string) => void;
}

interface AmGlobalApi {
  simplexNoise: (x: number, y?: number, z?: number, w?: number) => number;
  triangle: (x: number) => number;
  hsvToRgb: typeof hsvToRgb;
  rgbToHsv: typeof rgbToHsv;
  log: (msg: unknown) => void;
  mix: (a: number, b: number, t: number) => number;
  clamp: (v: number, min: number, max: number) => number;
  radians: (deg: number) => number;
  degrees: (rad: number) => number;
  sin: (x: number) => number;
  cos: (x: number) => number;
  vec2: (x: number, y: number) => Vec2;
  vec3: (x: number, y: number, z: number) => { x: number; y: number; z: number };
  color: (r: number, g: number, b: number, a?: number) => SolidColor;
}

type AnimateFn = (
  env: Record<string, unknown>,
  el: Record<string, unknown>,
  params: Record<string, unknown>,
  prevParams: Record<string, unknown>,
) => unknown;

type GetPathFn = (params: Record<string, unknown>) => unknown;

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
    quat: t.quat ? { ...t.quat } : undefined,
  };
}

function parseParamDefaultForScript(def: EffectParamDef): unknown {
  const raw = def.default ?? def.value;
  switch (def.kind) {
    case 'switch':
      return raw === 'true' || raw === '1';
    case 'selector': {
      const n = raw !== undefined ? parseInt(raw, 10) : 0;
      return Number.isFinite(n) ? n : 0;
    }
    case 'slider':
    case 'spinner':
    case 'float': {
      const n = raw !== undefined ? parseFloat(raw) : 0;
      return Number.isFinite(n) ? n : 0;
    }
    case 'point': {
      if (!raw) return { x: 0, y: 0 };
      const parts = raw.split(',').map((s) => parseFloat(s.trim()));
      return {
        x: Number.isFinite(parts[0]) ? parts[0]! : 0,
        y: Number.isFinite(parts[1]) ? parts[1]! : 0,
      };
    }
    case 'xyz':
    case 'hue-disc': {
      if (!raw) return { x: 0, y: 0, z: 0 };
      const parts = raw.split(',').map((s) => parseFloat(s.trim()));
      return {
        x: Number.isFinite(parts[0]) ? parts[0]! : 0,
        y: Number.isFinite(parts[1]) ? parts[1]! : 0,
        z: Number.isFinite(parts[2]) ? parts[2]! : 0,
      };
    }
    case 'color': {
      if (!raw) return { r: 1, g: 1, b: 1, a: 1 };
      const clean = raw.trim().replace(/^#/, '');
      if (clean.length === 8) {
        return {
          a: parseInt(clean.slice(0, 2), 16) / 255,
          r: parseInt(clean.slice(2, 4), 16) / 255,
          g: parseInt(clean.slice(4, 6), 16) / 255,
          b: parseInt(clean.slice(6, 8), 16) / 255,
        };
      }
      if (clean.length === 6) {
        return {
          r: parseInt(clean.slice(0, 2), 16) / 255,
          g: parseInt(clean.slice(2, 4), 16) / 255,
          b: parseInt(clean.slice(4, 6), 16) / 255,
          a: 1,
        };
      }
      return { r: 1, g: 1, b: 1, a: 1 };
    }
    default:
      return raw ?? 0;
  }
}

function normalizeScriptParamValue(val: AmPropertyValue, def?: EffectParamDef): unknown {
  if (def?.kind === 'point') {
    if (val && typeof val === 'object' && 'x' in val && 'y' in val) {
      return { x: Number((val as Vec2).x) || 0, y: Number((val as Vec2).y) || 0 };
    }
  }
  if (def?.kind === 'switch') {
    return Boolean(val);
  }
  if (def?.kind === 'selector') {
    return Math.round(Number(val) || 0);
  }
  if (val && typeof val === 'object') {
    return { ...val };
  }
  return val;
}

function buildScriptParamsObject(
  defs: readonly EffectParamDef[],
  values: Record<string, AmPropertyValue>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const defById = new Map<string, EffectParamDef>();
  for (const def of defs) {
    if (!def.id || def.kind === 'section' || def.kind === 'tip' || def.kind === 'texture') continue;
    defById.set(def.id, def);
    out[def.id] = parseParamDefaultForScript(def);
  }
  for (const [key, val] of Object.entries(values)) {
    if (val !== undefined) {
      out[key] = normalizeScriptParamValue(val, defById.get(key));
    }
  }
  return out;
}

function parsePointLike(raw: unknown): Vec2 | null {
  if (Array.isArray(raw) && raw.length >= 2) {
    const x = Number(raw[0]);
    const y = Number(raw[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      return { x, y };
    }
    return null;
  }
  if (raw && typeof raw === 'object' && 'x' in raw && 'y' in raw) {
    const x = Number((raw as { x: unknown }).x);
    const y = Number((raw as { y: unknown }).y);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      return { x, y };
    }
  }
  return null;
}

function parseGetPathOutput(raw: unknown): AmEvaluatedContour[] {
  if (!Array.isArray(raw)) return [];

  const contours: AmEvaluatedContour[] = [];
  let currentKnots: AmCBKnot[] = [];

  for (const item of raw) {
    if (item === null || item === undefined) continue;

    // 1. Plain `[x, y]` coordinate pair
    if (Array.isArray(item)) {
      const pt = parsePointLike(item);
      if (pt) {
        currentKnots.push({ p: pt });
      }
      continue;
    }

    if (typeof item === 'object') {
      const obj = item as Record<string, unknown>;

      // 2. Contour terminator `{ closed: boolean, exclude?: boolean }`
      if (typeof obj.closed === 'boolean' && !('p' in obj)) {
        if (currentKnots.length > 0) {
          contours.push({
            closed: obj.closed,
            exclude: typeof obj.exclude === 'boolean' ? obj.exclude : undefined,
            knots: currentKnots,
          });
          currentKnots = [];
        }
        continue;
      }

      // 3. Knot object `{ p: [x,y], in?: [x,y], out?: [x,y] }`
      if ('p' in obj) {
        const p = parsePointLike(obj.p);
        if (p) {
          const curveIn = parsePointLike(obj.in ?? obj.curveIn) ?? undefined;
          const curveOut = parsePointLike(obj.out ?? obj.curveOut) ?? undefined;
          currentKnots.push({ p, curveIn, curveOut });
        }
      }
    }
  }

  if (currentKnots.length > 0) {
    contours.push({ closed: false, knots: currentKnots });
  }

  return contours;
}

function isPropertyValue(val: unknown): val is AmPropertyValue {
  if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'string') {
    return true;
  }
  if (val && typeof val === 'object') {
    return 'x' in val || 'r' in val;
  }
  return false;
}

export class JsEffectSandbox implements IJsEffectSandbox {
  private readonly amApi: AmGlobalApi;
  private readonly effectFnCache = new Map<string, AnimateFn | null>();
  private readonly shapeFnCache = new Map<string, GetPathFn | null>();

  constructor(options?: JsEffectSandboxOptions) {
    const noiseFn = options?.simplexNoise ?? amSimplexNoise;
    const logger = options?.onLog;

    this.amApi = Object.freeze({
      simplexNoise: noiseFn,
      triangle: amTriangle,
      hsvToRgb,
      rgbToHsv,
      log: (msg: unknown) => {
        if (logger) logger(String(msg));
      },
      mix: (a: number, b: number, t: number) => a + (b - a) * t,
      clamp: (v: number, min: number, max: number) => Math.max(min, Math.min(max, v)),
      radians: (deg: number) => (deg * Math.PI) / 180,
      degrees: (rad: number) => (rad * 180) / Math.PI,
      sin: Math.sin,
      cos: Math.cos,
      vec2: (x: number, y: number): Vec2 => ({ x, y }),
      vec3: (x: number, y: number, z: number) => ({ x, y, z }),
      color: (r: number, g: number, b: number, a = 1): SolidColor => ({ r, g, b, a }),
    });
  }

  runEffectScript(entry: EffectCatalogEntry, ctx: ScriptRunContext): ScriptRunOutput {
    const baseTransform = cloneTransform(ctx.transform);
    const animateFn = this.getCompiledEffectFn(entry);
    if (!animateFn) {
      return { transform: baseTransform, shaderParams: {} };
    }

    const duration = Math.max(0, (ctx.layer.endTime - ctx.layer.startTime) / 1000);
    const fps = ctx.scene.fps > 0 ? ctx.scene.fps : 60;
    const fphs = ctx.scene.fphs > 0 ? ctx.scene.fphs : Math.round(fps * 100);
    const frame = Math.trunc((ctx.timeMs * fphs) / 100000);

    const env: Record<string, unknown> = {
      time: ctx.fractionalTime,
      prevFrameTime: ctx.prevFractionalTime,
      duration,
      startTime: ctx.layer.startTime / 1000,
      endTime: ctx.layer.endTime / 1000,
      inTime: (ctx.layer.inTime ?? 0) / 1000,
      absTime: ctx.timeMs / 1000,
      frame,
      fps,
      velocity: ctx.velocity ? { x: ctx.velocity.x, y: ctx.velocity.y } : { x: 0, y: 0 },
      angularVelocity: ctx.angularVelocity ?? 0,
      scaleVelocity: ctx.scaleVelocity ?? 0,
      editMode: 'none',
      selected: false,
      renderMode: 'play',
    };

    const elTransform: Record<string, unknown> = {
      location: {
        x: baseTransform.location.x,
        y: baseTransform.location.y,
        z: baseTransform.location.z,
      },
      pivot: { x: baseTransform.pivot.x, y: baseTransform.pivot.y },
      scale: { x: baseTransform.scale.x, y: baseTransform.scale.y },
      skew: { x: baseTransform.skew.x, y: baseTransform.skew.y },
      angle: baseTransform.rotation,
      size: baseTransform.size,
      orientation: baseTransform.orientation,
    };
    Object.defineProperty(elTransform, 'rotation', {
      enumerable: false,
      get: () => elTransform.angle,
      set: (v: number) => {
        elTransform.angle = v;
      },
    });

    const el: Record<string, unknown> = {
      transform: elTransform,
      alpha: baseTransform.opacity,
      text: ctx.layer.text?.content ?? '',
      fillColor: ctx.layer.fillColor?.value
        ? { ...ctx.layer.fillColor.value }
        : { r: 1, g: 1, b: 1, a: 1 },
      shaderGroups: undefined as number[] | undefined,
      setShaderGroups(groups: number[]) {
        el.shaderGroups = groups;
      },
    };
    Object.defineProperty(el, 'opacity', {
      enumerable: false,
      get: () => el.alpha,
      set: (v: number) => {
        el.alpha = v;
      },
    });

    const paramsObj = buildScriptParamsObject(entry.params ?? [], ctx.params);
    const prevParamsObj = buildScriptParamsObject(entry.params ?? [], ctx.prevParams);
    const paramSnapshot = new Map<string, unknown>(Object.entries(paramsObj));

    try {
      animateFn(env, el, paramsObj, prevParamsObj);
    } catch (err) {
      console.warn(`[am-render] Effect script "${entry.id}" threw during animate():`, err);
      return { transform: baseTransform, shaderParams: {} };
    }

    const loc = elTransform.location as { x: number; y: number; z: number };
    const piv = elTransform.pivot as { x: number; y: number };
    const scl = elTransform.scale as { x: number; y: number };
    const skw = elTransform.skew as { x: number; y: number };
    const angle = Number(elTransform.angle);
    const alpha = Number(el.alpha);

    const outTransform: AmEvaluatedTransform = {
      location: {
        x: Number.isFinite(loc.x) ? loc.x : baseTransform.location.x,
        y: Number.isFinite(loc.y) ? loc.y : baseTransform.location.y,
        z: Number.isFinite(loc.z) ? loc.z : baseTransform.location.z,
      },
      pivot: {
        x: Number.isFinite(piv.x) ? piv.x : baseTransform.pivot.x,
        y: Number.isFinite(piv.y) ? piv.y : baseTransform.pivot.y,
      },
      rotation: Number.isFinite(angle) ? angle : baseTransform.rotation,
      scale: {
        x: Number.isFinite(scl.x) ? scl.x : baseTransform.scale.x,
        y: Number.isFinite(scl.y) ? scl.y : baseTransform.scale.y,
      },
      skew: {
        x: Number.isFinite(skw.x) ? skw.x : baseTransform.skew.x,
        y: Number.isFinite(skw.y) ? skw.y : baseTransform.skew.y,
      },
      opacity: Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : baseTransform.opacity,
      size: Number.isFinite(Number(elTransform.size)) ? Number(elTransform.size) : baseTransform.size,
      orientation: Number.isFinite(Number(elTransform.orientation))
        ? Number(elTransform.orientation)
        : baseTransform.orientation,
      quat: baseTransform.quat,
    };

    let shaderGroups: number[] | undefined;
    if (Array.isArray(el.shaderGroups)) {
      shaderGroups = el.shaderGroups
        .map((g) => Math.trunc(Number(g)))
        .filter((g) => Number.isFinite(g));
    }

    // Collect any synthetic/modified shader params written back onto paramsObj
    const shaderParams: Record<string, AmPropertyValue> = {};
    for (const [k, v] of Object.entries(paramsObj)) {
      if (!paramSnapshot.has(k) || paramSnapshot.get(k) !== v) {
        if (isPropertyValue(v)) {
          shaderParams[k] = v;
        }
      }
    }

    return {
      transform: outTransform,
      shaderGroups,
      shaderParams,
    };
  }

  evaluateLiveShape(
    entry: ShapeCatalogEntry,
    params: Record<string, AmPropertyValue>,
  ): LiveShapeOutput | null {
    const getPathFn = this.getCompiledShapeFn(entry);
    if (!getPathFn) return null;

    const paramsObj = buildScriptParamsObject(entry.params ?? [], params);
    try {
      const raw = getPathFn(paramsObj);
      const contours = parseGetPathOutput(raw);
      return contours.length > 0 ? { contours } : null;
    } catch (err) {
      console.warn(`[am-render] Live shape "${entry.id}" threw during getPath():`, err);
      return null;
    }
  }

  clearCache(): void {
    this.effectFnCache.clear();
    this.shapeFnCache.clear();
  }

  private getCompiledEffectFn(entry: EffectCatalogEntry): AnimateFn | null {
    const cached = this.effectFnCache.get(entry.id);
    if (cached !== undefined) return cached;

    const source = (entry.scripts ?? [])
      .filter((s) => !s.external && typeof s.source === 'string' && s.source.trim().length > 0)
      .map((s) => s.source)
      .join('\n;\n');

    if (!source) {
      this.effectFnCache.set(entry.id, null);
      return null;
    }

    try {
      const factory = new Function(
        'AM',
        `"use strict";\n${source}\nreturn typeof animate === "function" ? animate : null;`,
      ) as (am: AmGlobalApi) => AnimateFn | null;
      const fn = factory(this.amApi);
      this.effectFnCache.set(entry.id, fn);
      return fn;
    } catch (err) {
      console.warn(`[am-render] Failed to compile effect script "${entry.id}":`, err);
      this.effectFnCache.set(entry.id, null);
      return null;
    }
  }

  private getCompiledShapeFn(entry: ShapeCatalogEntry): GetPathFn | null {
    const cached = this.shapeFnCache.get(entry.id);
    if (cached !== undefined) return cached;

    const source = (entry.scripts ?? [])
      .filter((s) => !s.external && typeof s.source === 'string' && s.source.trim().length > 0)
      .map((s) => s.source)
      .join('\n;\n');

    if (!source) {
      this.shapeFnCache.set(entry.id, null);
      return null;
    }

    try {
      const factory = new Function(
        'AM',
        `"use strict";\n${source}\nreturn typeof getPath === "function" ? getPath : null;`,
      ) as (am: AmGlobalApi) => GetPathFn | null;
      const fn = factory(this.amApi);
      this.shapeFnCache.set(entry.id, fn);
      return fn;
    } catch (err) {
      console.warn(`[am-render] Failed to compile live shape "${entry.id}":`, err);
      this.shapeFnCache.set(entry.id, null);
      return null;
    }
  }
}
