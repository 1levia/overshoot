import type { AmBlendingMode } from '@web-motion/am-core';
import type { IEffectCatalogRegistry } from './internal.js';
import type {
  EffectCatalog,
  EffectCatalogEntry,
  EngineShaderEntry,
  ShapeCatalogEntry,
} from './types.js';

/**
 * The 5 blending modes implemented directly via native WebGL blend functions
 * (all assuming premultiplied-alpha framebuffers).
 */
export const NATIVE_BLEND_MODES: ReadonlySet<AmBlendingMode> = new Set<AmBlendingMode>([
  'normal',
  'screen',
  'mask',
  'clipping-mask',
  'exclude',
]);

/**
 * The 24 shader-backed blending modes requiring a composition backing store
 * (`srcType="comp"`), mapped to their Alight Motion internal blend effect IDs.
 */
export const SHADER_BLEND_MODE_MAP: Readonly<Partial<Record<AmBlendingMode, string>>> = Object.freeze({
  multiply: 'com.alightcreative.blend.colormultiply',
  diff: 'com.alightcreative.blend.diff',
  exclusion: 'com.alightcreative.blend.exclusion',
  lighten: 'com.alightcreative.blend.lighten',
  darken: 'com.alightcreative.blend.darken',
  'lighter-color': 'com.alightcreative.blend.lightercolor',
  'darker-color': 'com.alightcreative.blend.darkercolor',
  'color-burn': 'com.alightcreative.blend.colorburn',
  'linear-burn': 'com.alightcreative.blend.linearburn',
  'color-dodge': 'com.alightcreative.blend.colordodge',
  'linear-dodge': 'com.alightcreative.blend.lineardodge',
  overlay: 'com.alightcreative.blend.overlay',
  'soft-light': 'com.alightcreative.blend.softlight',
  'hard-light': 'com.alightcreative.blend.hardlight',
  'soft-overlay': 'com.alightcreative.blend.softoverlay',
  'vivid-light': 'com.alightcreative.blend.vividlight',
  'linear-light': 'com.alightcreative.blend.linearlight',
  'pin-light': 'com.alightcreative.blend.pinlight',
  hue: 'com.alightcreative.blend.hue',
  saturation: 'com.alightcreative.blend.saturation',
  color: 'com.alightcreative.blend.color',
  luminance: 'com.alightcreative.blend.luminance',
  subtract: 'com.alightcreative.blend.subtract',
  divide: 'com.alightcreative.blend.divide',
});

const SHAPE_PREFIX = 'com.alightcreative.shapes.';

/**
 * Expands Alight Motion short live-shape IDs (e.g. `.rect`, `.circle`, `.callout.roundrect`)
 * into canonical reverse-DNS shape IDs (`com.alightcreative.shapes.rect`, etc.).
 */
export function normalizeShapeId(id: string): string {
  const trimmed = id.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('.')) {
    return `${SHAPE_PREFIX}${trimmed.slice(1)}`;
  }
  if (!trimmed.includes('.')) {
    return `${SHAPE_PREFIX}${trimmed}`;
  }
  return trimmed;
}

export class EffectCatalogRegistry implements IEffectCatalogRegistry {
  private effectsById = new Map<string, EffectCatalogEntry>();
  private shapesById = new Map<string, ShapeCatalogEntry>();
  private engineShadersByFile = new Map<string, EngineShaderEntry>();
  private loaded = false;

  constructor(catalog?: EffectCatalog) {
    if (catalog) {
      this.setCatalog(catalog);
    }
  }

  setCatalog(catalog: EffectCatalog): void {
    this.effectsById.clear();
    this.shapesById.clear();
    this.engineShadersByFile.clear();

    for (const effect of catalog.effects ?? []) {
      if (effect.id) {
        this.effectsById.set(effect.id, effect);
      }
    }

    for (const shape of catalog.shapes ?? []) {
      if (shape.id) {
        const canonical = normalizeShapeId(shape.id);
        this.shapesById.set(shape.id, shape);
        this.shapesById.set(canonical, shape);
      }
    }

    for (const shader of catalog.engineShaders ?? []) {
      if (shader.file) {
        this.engineShadersByFile.set(shader.file, shader);
      }
    }

    this.loaded = this.effectsById.size > 0 || this.shapesById.size > 0;
  }

  getEffect(id: string): EffectCatalogEntry | undefined {
    return this.effectsById.get(id);
  }

  getShape(id: string): ShapeCatalogEntry | undefined {
    const direct = this.shapesById.get(id);
    if (direct) return direct;
    return this.shapesById.get(normalizeShapeId(id));
  }

  getBlendEffectId(mode: AmBlendingMode): string | undefined {
    return SHADER_BLEND_MODE_MAP[mode];
  }

  isShaderBlendMode(mode: AmBlendingMode): boolean {
    return Object.prototype.hasOwnProperty.call(SHADER_BLEND_MODE_MAP, mode);
  }

  hasCatalog(): boolean {
    return this.loaded;
  }

  getEngineShader(file: string): EngineShaderEntry | undefined {
    return this.engineShadersByFile.get(file);
  }

  getAllEffects(): EffectCatalogEntry[] {
    return Array.from(this.effectsById.values());
  }

  getAllShapes(): ShapeCatalogEntry[] {
    const unique = new Set(this.shapesById.values());
    return Array.from(unique);
  }
}
