import type { SolidColor } from './types.js';

/**
 * Opaque black (#ff000000) in straight sRGB [0..1].
 */
export const SOLID_BLACK: Readonly<SolidColor> = Object.freeze({ r: 0, g: 0, b: 0, a: 1 });

/**
 * Opaque white (#ffffffff) in straight sRGB [0..1].
 */
export const SOLID_WHITE: Readonly<SolidColor> = Object.freeze({ r: 1, g: 1, b: 1, a: 1 });

/**
 * Fully transparent black (#00000000) in straight sRGB [0..1].
 */
export const SOLID_TRANSPARENT: Readonly<SolidColor> = Object.freeze({ r: 0, g: 0, b: 0, a: 0 });

const HEX_8_RE = /^[0-9a-fA-F]{8}$/;
const HEX_6_RE = /^[0-9a-fA-F]{6}$/;

function cloneColor(c: SolidColor): SolidColor {
  return { r: c.r, g: c.g, b: c.b, a: c.a };
}

function channelToByteTrunc(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = value < 0 ? 0 : value > 1 ? 1 : value;
  return Math.trunc(clamped * 255);
}

/**
 * Parse an Alight Motion hex color string (`#AARRGGBB` or `#RRGGBB`, with or without leading `#`)
 * into straight (non-premultiplied) sRGB channels in [0..1].
 */
export function parseAmColor(hex: string | undefined, fallback: SolidColor = SOLID_BLACK): SolidColor {
  if (!hex) {
    return cloneColor(fallback);
  }
  const trimmed = hex.trim();
  const body = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;

  if (HEX_8_RE.test(body)) {
    const a = Number.parseInt(body.slice(0, 2), 16) / 255;
    const r = Number.parseInt(body.slice(2, 4), 16) / 255;
    const g = Number.parseInt(body.slice(4, 6), 16) / 255;
    const b = Number.parseInt(body.slice(6, 8), 16) / 255;
    return { r, g, b, a };
  }

  if (HEX_6_RE.test(body)) {
    const r = Number.parseInt(body.slice(0, 2), 16) / 255;
    const g = Number.parseInt(body.slice(2, 4), 16) / 255;
    const b = Number.parseInt(body.slice(4, 6), 16) / 255;
    return { r, g, b, a: 1 };
  }

  return cloneColor(fallback);
}

/**
 * Pack a straight sRGB SolidColor into an unsigned 32-bit ARGB integer (`0xAARRGGBB`)
 * using Alight Motion's `ColorKt.toInt` truncation semantics (`(int)(c * 255)`).
 */
export function colorToInt(c: SolidColor): number {
  const a = channelToByteTrunc(c.a);
  const r = channelToByteTrunc(c.r);
  const g = channelToByteTrunc(c.g);
  const b = channelToByteTrunc(c.b);
  return (((a << 24) | (r << 16) | (g << 8) | b) >>> 0);
}

/**
 * Format a SolidColor as lowercase 8-digit `#aarrggbb` hex string (matching `Gb.DU.Hf9`).
 */
export function colorToHex(c: SolidColor): string {
  const argb = colorToInt(c) >>> 0;
  return `#${argb.toString(16).padStart(8, '0')}`;
}

/**
 * Convert straight sRGB color to premultiplied sRGB (`(r*a, g*a, b*a, a)`), matching `ColorKt.premultiply`.
 */
export function premultiplyColor(c: SolidColor): SolidColor {
  return {
    r: c.r * c.a,
    g: c.g * c.a,
    b: c.b * c.a,
    a: c.a,
  };
}

/**
 * Composite `src` over `dst` using Alight Motion's exact `ColorKt.atop`:
 * `premultiply(src) + dst * (1 - src.a)`.
 */
export function colorAtop(src: SolidColor, dst: SolidColor): SolidColor {
  const p = premultiplyColor(src);
  const invA = 1 - src.a;
  return {
    r: p.r + dst.r * invA,
    g: p.g + dst.g * invA,
    b: p.b + dst.b * invA,
    a: p.a + dst.a * invA,
  };
}

/**
 * Rec.709 relative luma (`ColorKt.getY`): `0.2126*r + 0.7152*g + 0.0722*b`.
 */
export function colorLuma(c: SolidColor): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

/**
 * Component-wise linear interpolation between two straight sRGB colors.
 */
export function mixColor(a: SolidColor, b: SolidColor, t: number): SolidColor {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
    a: a.a + (b.a - a.a) * t,
  };
}
