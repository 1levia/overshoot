import { describe, expect, it } from 'vitest';
import type { AmEvaluatedContour, Vec2 } from '@web-motion/am-core';
import {
  buildBuiltinShapeContours,
  computeContoursBounds,
  trimContoursByProgress,
} from './shapeRasterizer.js';
import {
  loadGoogleFont,
  parseAmFontUri,
  wrapTextLines,
} from './textRasterizer.js';

function measureContourLength(contours: AmEvaluatedContour[]): number {
  let total = 0;
  for (const contour of contours) {
    const knots = contour.knots;
    const n = knots.length;
    if (n < 2) continue;
    const segCount = contour.closed ? n : n - 1;
    for (let i = 0; i < segCount; i++) {
      const k0 = knots[i]!;
      const k1 = knots[(i + 1) % n]!;
      if (!k0.curveOut && !k1.curveIn) {
        total += Math.hypot(k1.p.x - k0.p.x, k1.p.y - k0.p.y);
      } else {
        const c1 = k0.curveOut ?? k0.p;
        const c2 = k1.curveIn ?? k1.p;
        const steps = 128;
        let prev: Vec2 = k0.p;
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const mt = 1 - t;
          const cur: Vec2 = {
            x:
              mt * mt * mt * k0.p.x +
              3 * mt * mt * t * c1.x +
              3 * mt * t * t * c2.x +
              t * t * t * k1.p.x,
            y:
              mt * mt * mt * k0.p.y +
              3 * mt * mt * t * c1.y +
              3 * mt * t * t * c2.y +
              t * t * t * k1.p.y,
          };
          total += Math.hypot(cur.x - prev.x, cur.y - prev.y);
          prev = cur;
        }
      }
    }
  }
  return total;
}

describe('parseAmFontUri', () => {
  it('parses googlefonts URI with name, weight, and italic', () => {
    const res = parseAmFontUri('googlefonts?name=Montserrat&weight=700&italic=1');
    expect(res).toEqual({
      source: 'googlefonts',
      family: 'Montserrat',
      weight: 700,
      italic: true,
      raw: 'googlefonts?name=Montserrat&weight=700&italic=1',
    });
  });

  it('parses com.google.android.gms.fonts URI with default weight & italic', () => {
    const res = parseAmFontUri('com.google.android.gms.fonts?name=Roboto');
    expect(res).toEqual({
      source: 'googlefonts',
      family: 'Roboto',
      weight: 400,
      italic: false,
      raw: 'com.google.android.gms.fonts?name=Roboto',
    });
  });

  it('parses imported font URI', () => {
    const res = parseAmFontUri('imported?name=Custom.ttf');
    expect(res).toEqual({
      source: 'imported',
      family: 'Custom.ttf',
      weight: 400,
      italic: false,
      raw: 'imported?name=Custom.ttf',
    });
  });

  it('parses systemfonts URI', () => {
    const res = parseAmFontUri('systemfonts?name=sans-serif');
    expect(res).toEqual({
      source: 'systemfonts',
      family: 'sans-serif',
      weight: 400,
      italic: false,
      raw: 'systemfonts?name=sans-serif',
    });
  });

  it('falls back to Roboto 400 on empty string', () => {
    const res = parseAmFontUri('');
    expect(res).toEqual({
      source: 'default',
      family: 'Roboto',
      weight: 400,
      italic: false,
      raw: '',
    });
  });

  it('safe no-ops loadGoogleFont in Node without DOM', async () => {
    await expect(loadGoogleFont('Montserrat', 700, true)).resolves.toBe(false);
  });
});

describe('wrapTextLines', () => {
  const monoCtx = {
    font: '400 20px monospace',
    measureText: (str: string) => ({ width: [...str].length * 10 }),
  };

  it('preserves explicit newlines and wraps words within wrapWidth', () => {
    const lines = wrapTextLines(monoCtx, 'hello world\nfoo bar baz', 70, 0, 20);
    expect(lines).toEqual(['hello', 'world', 'foo bar', 'baz']);
  });

  it('breaks overlong words and accounts for letterSpacingEm', () => {
    // 5 chars * 10px + 4 gaps * (0.5 * 20px = 10px) = 90px > 50px
    const lines = wrapTextLines(monoCtx, 'ABCDE', 50, 0.5, 20);
    expect(lines).toEqual(['ABC', 'DE']);
  });
});

describe('buildBuiltinShapeContours & computeContoursBounds', () => {
  it('builds .rect from size half-extents with exact bounds', () => {
    const contours = buildBuiltinShapeContours('.rect', {
      size: { x: 120, y: 80 },
    });
    expect(contours).not.toBeNull();
    expect(contours![0]!.closed).toBe(true);
    expect(contours![0]!.knots).toHaveLength(4);
    expect(computeContoursBounds(contours!)).toEqual({
      left: -120,
      top: -80,
      right: 120,
      bottom: 80,
    });
  });

  it('builds .circle from radius and from size with tight cubic bounds', () => {
    const byRadius = buildBuiltinShapeContours('.circle', { radius: 50 });
    expect(byRadius).not.toBeNull();
    const rBounds = computeContoursBounds(byRadius!);
    expect(rBounds.left).toBeCloseTo(-50, 3);
    expect(rBounds.right).toBeCloseTo(50, 3);
    expect(rBounds.top).toBeCloseTo(-50, 3);
    expect(rBounds.bottom).toBeCloseTo(50, 3);

    const bySize = buildBuiltinShapeContours('com.alightcreative.shapes.circle', {
      size: { x: 100, y: 60 },
    });
    expect(bySize).not.toBeNull();
    const sBounds = computeContoursBounds(bySize!);
    expect(sBounds.left).toBeCloseTo(-100, 3);
    expect(sBounds.right).toBeCloseTo(100, 3);
    expect(sBounds.top).toBeCloseTo(-60, 3);
    expect(sBounds.bottom).toBeCloseTo(60, 3);
  });

  it('builds .roundrect with 8 corner knots and exact outer bounds', () => {
    const contours = buildBuiltinShapeContours('.roundrect', {
      size: { x: 100, y: 50 },
      cornerRadius: 20,
    });
    expect(contours).not.toBeNull();
    expect(contours![0]!.closed).toBe(true);
    expect(contours![0]!.knots).toHaveLength(8);
    const b = computeContoursBounds(contours!);
    expect(b.left).toBeCloseTo(-100, 3);
    expect(b.right).toBeCloseTo(100, 3);
    expect(b.top).toBeCloseTo(-50, 3);
    expect(b.bottom).toBeCloseTo(50, 3);
  });

  it('builds .star with 2 * pointCount alternating knots', () => {
    const contours = buildBuiltinShapeContours('.star', {
      pointCount: 5,
      outerRadius: 100,
      innerRadius: 40,
      offsetAngle: 0,
    });
    expect(contours).not.toBeNull();
    expect(contours![0]!.closed).toBe(true);
    expect(contours![0]!.knots).toHaveLength(10);
    const b = computeContoursBounds(contours!);
    expect(b.top).toBeCloseTo(-100, 3);
    expect(b.left).toBeGreaterThanOrEqual(-100.01);
    expect(b.right).toBeLessThanOrEqual(100.01);
  });

  it('builds .triangle with exact vertex bounds', () => {
    const contours = buildBuiltinShapeContours('.triangle', {
      p1: { x: -80, y: 60 },
      p2: { x: 0, y: -90 },
      p3: { x: 70, y: 60 },
      closed: true,
    });
    expect(contours).not.toBeNull();
    expect(contours![0]!.knots).toHaveLength(3);
    expect(computeContoursBounds(contours!)).toEqual({
      left: -80,
      top: -90,
      right: 70,
      bottom: 60,
    });
  });

  it('returns null for unknown shape types', () => {
    expect(buildBuiltinShapeContours('.nonexistent_shape', {})).toBeNull();
  });
});

describe('trimContoursByProgress', () => {
  it('trims rectangular perimeter accurately for 0..1, 0..0.5, and 0.25..0.75', () => {
    const rect = buildBuiltinShapeContours('.rect', {
      size: { x: 100, y: 100 },
    })!;
    // Perimeter = 4 * 200 = 800
    const full = trimContoursByProgress(rect, 0, 1);
    expect(full).toHaveLength(1);
    expect(full[0]!.closed).toBe(true);
    expect(measureContourLength(full)).toBeCloseTo(800, 2);

    const half = trimContoursByProgress(rect, 0, 0.5);
    expect(half).toHaveLength(1);
    expect(half[0]!.closed).toBe(false);
    expect(measureContourLength(half)).toBeCloseTo(400, 2);
    expect(half[0]!.knots[0]!.p).toEqual({ x: -100, y: -100 });
    expect(half[0]!.knots[half[0]!.knots.length - 1]!.p).toEqual({ x: 100, y: 100 });

    const mid = trimContoursByProgress(rect, 0.25, 0.75);
    expect(mid).toHaveLength(1);
    expect(mid[0]!.closed).toBe(false);
    expect(measureContourLength(mid)).toBeCloseTo(400, 2);
    expect(mid[0]!.knots[0]!.p.x).toBeCloseTo(100, 3);
    expect(mid[0]!.knots[0]!.p.y).toBeCloseTo(-100, 3);
    expect(mid[0]!.knots[mid[0]!.knots.length - 1]!.p.x).toBeCloseTo(-100, 3);
    expect(mid[0]!.knots[mid[0]!.knots.length - 1]!.p.y).toBeCloseTo(100, 3);
  });

  it('trims cubic Bezier circle accurately via de Casteljau subdivision', () => {
    const circle = buildBuiltinShapeContours('.circle', { radius: 100 })!;
    const fullLen = measureContourLength(circle);
    expect(fullLen).toBeCloseTo(2 * Math.PI * 100, 0);

    const half = trimContoursByProgress(circle, 0, 0.5);
    expect(half).toHaveLength(1);
    expect(half[0]!.closed).toBe(false);
    expect(measureContourLength(half)).toBeCloseTo(fullLen * 0.5, 0);

    const mid = trimContoursByProgress(circle, 0.25, 0.75);
    expect(mid).toHaveLength(1);
    expect(mid[0]!.closed).toBe(false);
    expect(measureContourLength(mid)).toBeCloseTo(fullLen * 0.5, 0);
    // Circle starts at (0, -100), so 0.25 is (100, 0) and 0.75 is (-100, 0)
    expect(mid[0]!.knots[0]!.p.x).toBeCloseTo(100, 1);
    expect(mid[0]!.knots[0]!.p.y).toBeCloseTo(0, 1);
    const lastKnot = mid[0]!.knots[mid[0]!.knots.length - 1]!;
    expect(lastKnot.p.x).toBeCloseTo(-100, 1);
    expect(lastKnot.p.y).toBeCloseTo(0, 1);
  });

  it('returns empty array when start >= end', () => {
    const rect = buildBuiltinShapeContours('.rect', { size: { x: 50, y: 50 } })!;
    expect(trimContoursByProgress(rect, 0.5, 0.5)).toEqual([]);
    expect(trimContoursByProgress(rect, 0.8, 0.2)).toEqual([]);
  });
});
