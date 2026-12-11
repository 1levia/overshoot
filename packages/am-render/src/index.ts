export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface AmRenderer {
  readonly gl: WebGL2RenderingContext;
  clear(bgcolor?: string): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

/**
 * Parse Alight Motion hex color (#AARRGGBB or #RRGGBB) into normalized RGBA [0..1].
 */
export function parseAmColor(hex: string | undefined): RgbaColor {
  if (!hex) return { r: 0, g: 0, b: 0, a: 1 };
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 8) {
    const a = parseInt(clean.slice(0, 2), 16) / 255;
    const r = parseInt(clean.slice(2, 4), 16) / 255;
    const g = parseInt(clean.slice(4, 6), 16) / 255;
    const b = parseInt(clean.slice(6, 8), 16) / 255;
    return { r, g, b, a };
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    return { r, g, b, a: 1 };
  }
  return { r: 0, g: 0, b: 0, a: 1 };
}

export function createRenderer(canvas: HTMLCanvasElement): AmRenderer {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
    preserveDrawingBuffer: true,
  });

  if (!gl) {
    throw new Error('WebGL2 is not supported by this browser/canvas.');
  }

  return {
    gl,
    clear(bgcolor = '#ff000000') {
      const { r, g, b, a } = parseAmColor(bgcolor);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(r * a, g * a, b * a, a);
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
    resize(width: number, height: number) {
      canvas.width = Math.max(1, Math.floor(width));
      canvas.height = Math.max(1, Math.floor(height));
      gl.viewport(0, 0, canvas.width, canvas.height);
    },
    dispose() {
      // Reserved for FBO/program cleanup in Phase 2+
    },
  };
}
