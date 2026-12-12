/**
 * 2D / 3D / 4D Simplex Noise ported faithfully from Alight Motion's `SimplexNoiseKt.java`.
 *
 * CRITICAL QUIRK (re/notes/10-color.md):
 * Alight Motion builds its 512-entry permutation table with `p[i % 255]` instead of
 * `p[i & 255]`, skipping `p[255] = 180` and shifting the second half by 1 index.
 * Preserving this exact table guarantees bit-for-bit deterministic parity for
 * `com.alightcreative.effects.repeat.scatter`, `RandomEasing`, and `AM.simplexNoise`.
 */

const P: readonly number[] = [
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
];

const PERM = new Int32Array(512);
const PERM_MOD_12 = new Int32Array(512);

for (let i = 0; i < 512; i++) {
  PERM[i] = P[i % 255]!;
  PERM_MOD_12[i] = PERM[i]! % 12;
}

/** Exposed read-only view of Alight Motion's `% 255` permutation table (length 512). */
export const SIMPLEX_PERM: Readonly<Int32Array> = PERM;

/** Exposed read-only view of `SIMPLEX_PERM[i] % 12` (length 512). */
export const SIMPLEX_PERM_MOD_12: Readonly<Int32Array> = PERM_MOD_12;

type Grad3 = readonly [number, number, number];
type Grad4 = readonly [number, number, number, number];

const GRAD3: readonly Grad3[] = [
  [1, 1, 0],
  [-1, 1, 0],
  [1, -1, 0],
  [-1, -1, 0],
  [1, 0, 1],
  [-1, 0, 1],
  [1, 0, -1],
  [-1, 0, -1],
  [0, 1, 1],
  [0, -1, 1],
  [0, 1, -1],
  [0, -1, -1],
];

const GRAD4: readonly Grad4[] = [
  [0, 1, 1, 1],
  [0, 1, 1, -1],
  [0, 1, -1, 1],
  [0, 1, -1, -1],
  [0, -1, 1, 1],
  [0, -1, 1, -1],
  [0, -1, -1, 1],
  [0, -1, -1, -1],
  [1, 0, 1, 1],
  [1, 0, 1, -1],
  [1, 0, -1, 1],
  [1, 0, -1, -1],
  [-1, 0, 1, 1],
  [-1, 0, 1, -1],
  [-1, 0, -1, 1],
  [-1, 0, -1, -1],
  [1, 1, 0, 1],
  [1, 1, 0, -1],
  [1, -1, 0, 1],
  [1, -1, 0, -1],
  [-1, 1, 0, 1],
  [-1, 1, 0, -1],
  [-1, -1, 0, 1],
  [-1, -1, 0, -1],
  [1, 1, 1, 0],
  [1, 1, -1, 0],
  [1, -1, 1, 0],
  [1, -1, -1, 0],
  [-1, 1, 1, 0],
  [-1, 1, -1, 0],
  [-1, -1, 1, 0],
  [-1, -1, -1, 0],
];

const F2 = (Math.sqrt(3.0) - 1.0) * 0.5;
const G2 = (3.0 - Math.sqrt(3.0)) / 6.0;
const F3 = 1.0 / 3.0;
const G3 = 1.0 / 6.0;
const F4 = (Math.sqrt(5.0) - 1.0) / 4.0;
const G4 = (5.0 - Math.sqrt(5.0)) / 20.0;

function fastfloor(x: number): number {
  return Math.floor(x);
}

function mod256(n: number): number {
  return ((n % 256) + 256) & 255;
}

function dot2(g: Grad3, x: number, y: number): number {
  return g[0] * x + g[1] * y;
}

function dot3(g: Grad3, x: number, y: number, z: number): number {
  return g[0] * x + g[1] * y + g[2] * z;
}

function dot4(g: Grad4, x: number, y: number, z: number, w: number): number {
  return g[0] * x + g[1] * y + g[2] * z + g[3] * w;
}

/**
 * 2D Simplex Noise matching `SimplexNoiseKt.simplexNoise(Double, Double)` (output scaled by `70.0`).
 */
export function simplexNoise2D(xin: number, yin: number): number {
  const s = (xin + yin) * F2;
  const i = fastfloor(xin + s);
  const j = fastfloor(yin + s);
  const t = (i + j) * G2;
  const x0 = xin - (i - t);
  const y0 = yin - (j - t);

  let i1 = 0;
  let j1 = 0;
  if (x0 > y0) {
    i1 = 1;
    j1 = 0;
  } else {
    i1 = 0;
    j1 = 1;
  }

  const x1 = x0 - i1 + G2;
  const y1 = y0 - j1 + G2;
  const x2 = x0 - 1.0 + 2.0 * G2;
  const y2 = y0 - 1.0 + 2.0 * G2;

  const ii = mod256(i);
  const jj = mod256(j);
  const gi0 = PERM_MOD_12[ii + PERM[jj]!]!;
  const gi1 = PERM_MOD_12[ii + i1 + PERM[jj + j1]!]!;
  const gi2 = PERM_MOD_12[ii + 1 + PERM[jj + 1]!]!;

  let n0 = 0.0;
  const t0 = 0.5 - x0 * x0 - y0 * y0;
  if (t0 >= 0.0) {
    const t0sq = t0 * t0;
    n0 = t0sq * t0sq * dot2(GRAD3[gi0]!, x0, y0);
  }

  let n1 = 0.0;
  const t1 = 0.5 - x1 * x1 - y1 * y1;
  if (t1 >= 0.0) {
    const t1sq = t1 * t1;
    n1 = t1sq * t1sq * dot2(GRAD3[gi1]!, x1, y1);
  }

  let n2 = 0.0;
  const t2 = 0.5 - x2 * x2 - y2 * y2;
  if (t2 >= 0.0) {
    const t2sq = t2 * t2;
    n2 = t2sq * t2sq * dot2(GRAD3[gi2]!, x2, y2);
  }

  return 70.0 * (n0 + n1 + n2);
}

/**
 * 3D Simplex Noise matching `SimplexNoiseKt.simplexNoise(Double, Double, Double)` (output scaled by `32.0`).
 */
export function simplexNoise3D(xin: number, yin: number, zin: number): number {
  const s = (xin + yin + zin) * F3;
  const i = fastfloor(xin + s);
  const j = fastfloor(yin + s);
  const k = fastfloor(zin + s);
  const t = (i + j + k) * G3;
  const x0 = xin - (i - t);
  const y0 = yin - (j - t);
  const z0 = zin - (k - t);

  let i1 = 0;
  let j1 = 0;
  let k1 = 0;
  let i2 = 0;
  let j2 = 0;
  let k2 = 0;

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
  const x2 = x0 - i2 + 2.0 * G3;
  const y2 = y0 - j2 + 2.0 * G3;
  const z2 = z0 - k2 + 2.0 * G3;
  const x3 = x0 - 1.0 + 3.0 * G3;
  const y3 = y0 - 1.0 + 3.0 * G3;
  const z3 = z0 - 1.0 + 3.0 * G3;

  const ii = mod256(i);
  const jj = mod256(j);
  const kk = mod256(k);

  const gi0 = PERM_MOD_12[ii + PERM[jj + PERM[kk]!]!]!;
  const gi1 = PERM_MOD_12[ii + i1 + PERM[jj + j1 + PERM[kk + k1]!]!]!;
  const gi2 = PERM_MOD_12[ii + i2 + PERM[jj + j2 + PERM[kk + k2]!]!]!;
  const gi3 = PERM_MOD_12[ii + 1 + PERM[jj + 1 + PERM[kk + 1]!]!]!;

  let n0 = 0.0;
  const t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
  if (t0 >= 0.0) {
    const t0sq = t0 * t0;
    n0 = t0sq * t0sq * dot3(GRAD3[gi0]!, x0, y0, z0);
  }

  let n1 = 0.0;
  const t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
  if (t1 >= 0.0) {
    const t1sq = t1 * t1;
    n1 = t1sq * t1sq * dot3(GRAD3[gi1]!, x1, y1, z1);
  }

  let n2 = 0.0;
  const t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
  if (t2 >= 0.0) {
    const t2sq = t2 * t2;
    n2 = t2sq * t2sq * dot3(GRAD3[gi2]!, x2, y2, z2);
  }

  let n3 = 0.0;
  const t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
  if (t3 >= 0.0) {
    const t3sq = t3 * t3;
    n3 = t3sq * t3sq * dot3(GRAD3[gi3]!, x3, y3, z3);
  }

  return 32.0 * (n0 + n1 + n2 + n3);
}

/**
 * 4D Simplex Noise matching `SimplexNoiseKt.simplexNoise(Double, Double, Double, Double)` (output scaled by `27.0`).
 */
export function simplexNoise4D(x: number, y: number, z: number, w: number): number {
  const s = (x + y + z + w) * F4;
  const i = fastfloor(x + s);
  const j = fastfloor(y + s);
  const k = fastfloor(z + s);
  const l = fastfloor(w + s);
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

  const x2 = x0 - i2 + 2.0 * G4;
  const y2 = y0 - j2 + 2.0 * G4;
  const z2 = z0 - k2 + 2.0 * G4;
  const w2 = w0 - l2 + 2.0 * G4;

  const x3 = x0 - i3 + 3.0 * G4;
  const y3 = y0 - j3 + 3.0 * G4;
  const z3 = z0 - k3 + 3.0 * G4;
  const w3 = w0 - l3 + 3.0 * G4;

  const x4 = x0 - 1.0 + 4.0 * G4;
  const y4 = y0 - 1.0 + 4.0 * G4;
  const z4 = z0 - 1.0 + 4.0 * G4;
  const w4 = w0 - 1.0 + 4.0 * G4;

  const ii = mod256(i);
  const jj = mod256(j);
  const kk = mod256(k);
  const ll = mod256(l);

  const gi0 = PERM[ii + PERM[jj + PERM[kk + PERM[ll]!]!]!]! % 32;
  const gi1 = PERM[ii + i1 + PERM[jj + j1 + PERM[kk + k1 + PERM[ll + l1]!]!]!]! % 32;
  const gi2 = PERM[ii + i2 + PERM[jj + j2 + PERM[kk + k2 + PERM[ll + l2]!]!]!]! % 32;
  const gi3 = PERM[ii + i3 + PERM[jj + j3 + PERM[kk + k3 + PERM[ll + l3]!]!]!]! % 32;
  const gi4 = PERM[ii + 1 + PERM[jj + 1 + PERM[kk + 1 + PERM[ll + 1]!]!]!]! % 32;

  let n0 = 0.0;
  const t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0 - w0 * w0;
  if (t0 >= 0.0) {
    const t0sq = t0 * t0;
    n0 = t0sq * t0sq * dot4(GRAD4[gi0]!, x0, y0, z0, w0);
  }

  let n1 = 0.0;
  const t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1 - w1 * w1;
  if (t1 >= 0.0) {
    const t1sq = t1 * t1;
    n1 = t1sq * t1sq * dot4(GRAD4[gi1]!, x1, y1, z1, w1);
  }

  let n2 = 0.0;
  const t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2 - w2 * w2;
  if (t2 >= 0.0) {
    const t2sq = t2 * t2;
    n2 = t2sq * t2sq * dot4(GRAD4[gi2]!, x2, y2, z2, w2);
  }

  let n3 = 0.0;
  const t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3 - w3 * w3;
  if (t3 >= 0.0) {
    const t3sq = t3 * t3;
    n3 = t3sq * t3sq * dot4(GRAD4[gi3]!, x3, y3, z3, w3);
  }

  let n4 = 0.0;
  const t4 = 0.6 - x4 * x4 - y4 * y4 - z4 * z4 - w4 * w4;
  if (t4 >= 0.0) {
    const t4sq = t4 * t4;
    n4 = t4sq * t4sq * dot4(GRAD4[gi4]!, x4, y4, z4, w4);
  }

  return 27.0 * (n0 + n1 + n2 + n3 + n4);
}
