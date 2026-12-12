import { XMLParser } from 'fast-xml-parser';
import { parseAmColor, SOLID_BLACK, SOLID_WHITE } from '../color.js';
import type {
  AmAnimator,
  AmBlendingMode,
  AmCameraProperties,
  AmDrawingPoint,
  AmDrawingStroke,
  AmEdgeDecoration,
  AmEdgeDecorationDirection,
  AmEffect,
  AmFillType,
  AmGradientStop,
  AmGradientValue,
  AmKeyable,
  AmKeyableCBKnot,
  AmKeyframe,
  AmLayer,
  AmMediaItem,
  AmPathContour,
  AmPathData,
  AmPathStroke,
  AmProject,
  AmProperty,
  AmPropertyType,
  AmPropertyValue,
  AmSceneMeta,
  AmStrokeCap,
  AmStrokeEnd,
  AmStrokeJoin,
  AmTextAlign,
  AmTextData,
  AmTextureCropMode,
  AmTransform,
  Quaternion,
  SolidColor,
  Vec2,
  Vec3,
  Vec4,
} from '../types.js';

type OrderedXmlNode = Record<string, unknown> & {
  ':@'?: Record<string, string>;
  '#text'?: string | number;
  '#cdata'?: OrderedXmlNode[];
};

const LIGHT_GRAY_HEX = '#ffd8d8d8';
const SOLID_BLUE: SolidColor = { r: 0, g: 0, b: 1, a: 1 };

const NON_LAYER_SCENE_CHILDREN = new Set([
  'media',
  'bookmark',
  'property',
  'fillColor',
  'gradient',
  'transform',
  'effect',
  'border',
  'shadow',
  'glow',
  'path-stroke',
  'stroke',
  'gain',
  'speedMap',
  'content',
  'path',
]);

const KNOWN_SCENE_ATTRS = new Set([
  'title',
  'width',
  'height',
  'exportWidth',
  'exportHeight',
  'fps',
  'totalTime',
  'bgcolor',
  'precompose',
  'retime',
  'retimeIn',
  'retimeOut',
  'retimeInMark',
  'retimeOutMark',
  'retimeAdaptFPS',
  'am',
  'amver',
  'ffver',
  'amplatform',
]);

const KNOWN_COMMON_LAYER_ATTRS = new Set([
  'id',
  'label',
  'parent',
  'hidden',
  'locked',
  'clippingMask',
  'startTime',
  'endTime',
  'inTime',
  'outTime',
  'loop',
  'speed',
  'fillType',
  'fillImage',
  'fillVideo',
  'src',
  'mediaFillMode',
  'blending',
]);

const STROKE_END_MAP: Record<string, AmStrokeEnd> = {
  none: 'none',
  arrow: 'arrow',
  't-line': 'tline',
  tline: 'tline',
  square: 'square',
  'square-filled': 'filledSquare',
  filledsquare: 'filledSquare',
  diamond: 'diamond',
  'diamond-filled': 'filledDiamond',
  filleddiamond: 'filledDiamond',
  'teardrop-hollow': 'hollowTeardrop',
  hollowteardrop: 'hollowTeardrop',
  'teardrop-filled': 'filledTeardrop',
  filledteardrop: 'filledTeardrop',
  'circle-hollow': 'hollowCircle',
  hollowcircle: 'hollowCircle',
  'circle-filled': 'filledCircle',
  filledcircle: 'filledCircle',
  'arrow-hollow': 'hollowArrow',
  hollowarrow: 'hollowArrow',
  'arrow-filled': 'filledArrow',
  filledarrow: 'filledArrow',
};

const VALID_FILL_TYPES = new Set<AmFillType>(['none', 'color', 'media', 'gradient', 'intrinsic']);
const VALID_CROP_MODES = new Set<AmTextureCropMode>(['stretch', 'fit', 'fill']);
const VALID_TEXT_ALIGNS = new Set<AmTextAlign>(['left', 'center', 'right', 'justify']);
const VALID_EDGE_DIRS = new Set<AmEdgeDecorationDirection>(['inside', 'outside', 'centered']);
const VALID_STROKE_CAPS = new Set<AmStrokeCap>(['butt', 'round', 'square']);
const VALID_STROKE_JOINS = new Set<AmStrokeJoin>(['miter', 'round', 'bevel']);
const VALID_BRUSH_TYPES = new Set<AmDrawingStroke['brushType']>(['pen', 'brush', 'eraser', 'fill']);

function normalizeZero(n: number): number {
  return n === 0 ? 0 : n;
}

function finiteOr(n: number | undefined, fallback: number): number {
  return n !== undefined && Number.isFinite(n) ? normalizeZero(n) : fallback;
}

function num(value: string | undefined, fallback = 0): number {
  if (value === undefined) return fallback;
  const parsed = Number.parseFloat(value.trim());
  return Number.isFinite(parsed) ? normalizeZero(parsed) : fallback;
}

function optNum(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) ? normalizeZero(parsed) : undefined;
}

function optBool(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  const lower = value.trim().toLowerCase();
  if (lower === 'true' || lower === '1') return true;
  if (lower === 'false' || lower === '0') return false;
  return undefined;
}

function getTagName(node: OrderedXmlNode): string | undefined {
  for (const key of Object.keys(node)) {
    if (key !== ':@' && key !== '#text' && key !== '?xml' && key !== '#comment' && key !== '#cdata') {
      return key;
    }
  }
  return undefined;
}

function getChildren(node: OrderedXmlNode, tag: string): OrderedXmlNode[] {
  const val = node[tag];
  return Array.isArray(val) ? (val as OrderedXmlNode[]) : [];
}

function getAttrs(node: OrderedXmlNode): Record<string, string> {
  return node[':@'] ?? {};
}

function getTextContent(node: OrderedXmlNode, tag: string): string {
  const children = getChildren(node, tag);
  let out = '';
  for (const child of children) {
    if (child['#text'] !== undefined) {
      out += String(child['#text']);
    } else if (Array.isArray(child['#cdata'])) {
      for (const c of child['#cdata']) {
        if (c['#text'] !== undefined) {
          out += String(c['#text']);
        }
      }
    }
  }
  return out;
}

function staticKeyable<T>(value: T): AmKeyable<T> {
  return { value, keyframes: [], keyed: false };
}

function parseFloatList(raw: string): number[] {
  return raw
    .split(',')
    .map((part) => Number.parseFloat(part.trim()));
}

function parseVec2(raw: string | undefined, fallback: Vec2 = { x: 0, y: 0 }): Vec2 {
  if (raw === undefined) return { ...fallback };
  const parts = parseFloatList(raw);
  return {
    x: finiteOr(parts[0], fallback.x),
    y: finiteOr(parts[1], fallback.y),
  };
}

function parseVec3(raw: string | undefined, fallback: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  if (raw === undefined) return { ...fallback };
  const parts = parseFloatList(raw);
  return {
    x: finiteOr(parts[0], fallback.x),
    y: finiteOr(parts[1], fallback.y),
    z: finiteOr(parts[2], fallback.z),
  };
}

function parseVec4(raw: string | undefined, fallback: Vec4 = { x: 0, y: 0, z: 0, w: 0 }): Vec4 {
  if (raw === undefined) return { ...fallback };
  const parts = parseFloatList(raw);
  return {
    x: finiteOr(parts[0], fallback.x),
    y: finiteOr(parts[1], fallback.y),
    z: finiteOr(parts[2], fallback.z),
    w: finiteOr(parts[3], fallback.w),
  };
}

/**
 * Parse quaternion in Alight Motion XML order (`x,y,z,w` per `QuaternionKt.toQuaternionOrNull`).
 */
function parseQuaternion(
  raw: string | undefined,
  fallback: Quaternion = { x: 0, y: 0, z: 0, w: 1 },
): Quaternion {
  if (raw === undefined) return { ...fallback };
  const parts = parseFloatList(raw);
  if (
    parts.length !== 4 ||
    !Number.isFinite(parts[0]) ||
    !Number.isFinite(parts[1]) ||
    !Number.isFinite(parts[2]) ||
    !Number.isFinite(parts[3])
  ) {
    return { ...fallback };
  }
  return {
    x: normalizeZero(parts[0] as number),
    y: normalizeZero(parts[1] as number),
    z: normalizeZero(parts[2] as number),
    w: normalizeZero(parts[3] as number),
  };
}

function normalizePropertyType(rawType: string): AmPropertyType {
  switch (rawType.trim().toLowerCase()) {
    case 'float':
    case 'double':
      return 'float';
    case 'int':
    case 'integer':
      return 'int';
    case 'bool':
    case 'boolean':
      return 'bool';
    case 'color':
      return 'color';
    case 'vec2':
      return 'vec2';
    case 'vec3':
      return 'vec3';
    case 'vec4':
      return 'vec4';
    case 'quat':
      return 'quat';
    case 'string':
    case 'uri':
      return 'string';
    case 'gradient':
      return 'gradient';
    case 'path':
      return 'path';
    default:
      return 'unknown';
  }
}

function defaultForPropertyType(type: AmPropertyType): AmPropertyValue {
  switch (type) {
    case 'float':
    case 'int':
      return 0;
    case 'bool':
      return false;
    case 'color':
      return { ...SOLID_BLACK };
    case 'vec2':
      return { x: 0, y: 0 };
    case 'vec3':
      return { x: 0, y: 0, z: 0 };
    case 'vec4':
      return { x: 0, y: 0, z: 0, w: 0 };
    case 'quat':
      return { x: 0, y: 0, z: 0, w: 1 };
    case 'gradient':
      return {
        type: 'linear',
        startColor: { ...SOLID_BLACK },
        endColor: { ...SOLID_WHITE },
        startPoint: { x: 0, y: 0 },
        endPoint: { x: 1, y: 1 },
      };
    case 'string':
    case 'path':
    case 'unknown':
    default:
      return '';
  }
}

/**
 * Parse a raw Alight Motion XML property value string according to its declared type.
 */
export function parsePropertyValue(type: string, raw: string): AmPropertyValue {
  const norm = normalizePropertyType(type);
  switch (norm) {
    case 'float':
      return num(raw, 0);
    case 'int': {
      const parsed = Number.parseInt(raw.trim(), 10);
      return Number.isFinite(parsed) ? normalizeZero(parsed) : 0;
    }
    case 'bool': {
      const lower = raw.trim().toLowerCase();
      return lower === 'true' || lower === '1';
    }
    case 'color':
      return parseAmColor(raw, SOLID_BLACK);
    case 'vec2':
      return parseVec2(raw);
    case 'vec3':
      return parseVec3(raw);
    case 'vec4':
      return parseVec4(raw);
    case 'quat':
      return parseQuaternion(raw);
    case 'gradient': {
      const trimmed = raw.trim();
      if (trimmed.startsWith('{')) {
        try {
          const parsed = JSON.parse(trimmed) as Partial<AmGradientValue>;
          return {
            type:
              parsed.type === 'radial' || parsed.type === 'sweep' || parsed.type === 'linear'
                ? parsed.type
                : 'linear',
            startColor: parsed.startColor ?? { ...SOLID_BLACK },
            endColor: parsed.endColor ?? { ...SOLID_WHITE },
            startPoint: parsed.startPoint ?? { x: 0, y: 0 },
            endPoint: parsed.endPoint ?? { x: 1, y: 1 },
            ...(parsed.stops ? { stops: parsed.stops } : {}),
          };
        } catch {
          // fall through to default gradient
        }
      }
      return defaultForPropertyType('gradient');
    }
    case 'string':
    case 'path':
    case 'unknown':
    default:
      return raw;
  }
}

function parseAnimator(node: OrderedXmlNode): AmAnimator {
  const attrs = getAttrs(node);
  const type = attrs.type ?? '';
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (k !== 'type') {
      params[k] = v;
    }
  }
  return { type, params };
}

function parseKeyableNode<T>(
  node: OrderedXmlNode,
  tag: string,
  parseVal: (raw: string) => T,
  fallbackValue: T,
): AmKeyable<T> {
  const attrs = getAttrs(node);
  const children = getChildren(node, tag);
  const keyframes: AmKeyframe<T>[] = [];
  const animators: AmAnimator[] = [];
  let smoothing: string | undefined = attrs.smoothing ?? attrs.s;

  for (const child of children) {
    const childTag = getTagName(child);
    if (!childTag) continue;
    const childAttrs = getAttrs(child);
    if (childTag === 'kf') {
      const t = num(childAttrs.t, 0);
      const rawV = childAttrs.v;
      const value = rawV !== undefined ? parseVal(rawV) : fallbackValue;
      const kf: AmKeyframe<T> = { t, value };
      if (rawV !== undefined) {
        kf.rawValue = rawV;
      }
      if (childAttrs.e !== undefined) {
        kf.easing = childAttrs.e;
      }
      if (childAttrs.s !== undefined && childAttrs.s !== 'none' && smoothing === undefined) {
        smoothing = childAttrs.s;
      }
      keyframes.push(kf);
    } else if (childTag === 'animator') {
      animators.push(parseAnimator(child));
    }
  }

  const keyed = keyframes.length > 0;
  let value: T;
  if (attrs.value !== undefined) {
    value = parseVal(attrs.value);
  } else if (keyframes.length > 0) {
    value = keyframes[0]!.value;
  } else {
    value = fallbackValue;
  }

  const result: AmKeyable<T> = {
    value,
    keyframes,
    keyed,
  };
  if (smoothing !== undefined) {
    result.smoothing = smoothing;
  }
  if (animators.length > 0) {
    result.animators = animators;
  }
  return result;
}

function parsePropertyNode(node: OrderedXmlNode): AmProperty {
  const attrs = getAttrs(node);
  const name = attrs.name ?? '';
  const rawType = attrs.type ?? 'unknown';
  const type = normalizePropertyType(rawType);
  const fallback = defaultForPropertyType(type);

  // Alight Motion stores <property name="..." type="string">text content</property> as element text.
  if (type === 'string' && rawType.trim().toLowerCase() !== 'uri' && attrs.value === undefined) {
    const textVal = getTextContent(node, 'property');
    const prop: AmProperty = {
      name,
      type,
      rawType,
      value: textVal,
      rawValue: textVal,
      keyframes: [],
      keyed: false,
    };
    return prop;
  }

  const keyable = parseKeyableNode<AmPropertyValue>(
    node,
    'property',
    (raw) => parsePropertyValue(rawType, raw),
    fallback,
  );

  const prop: AmProperty = {
    name,
    type,
    rawType,
    value: keyable.value,
    keyframes: keyable.keyframes,
    keyed: keyable.keyed,
  };
  if (attrs.value !== undefined) {
    prop.rawValue = attrs.value;
  }
  if (keyable.smoothing !== undefined) {
    prop.smoothing = keyable.smoothing;
  }
  if (keyable.animators !== undefined) {
    prop.animators = keyable.animators;
  }
  return prop;
}

function createDefaultTransform(): AmTransform {
  return {
    location: staticKeyable<Vec3>({ x: 0, y: 0, z: 0 }),
    hasExplicitLocation: false,
    pivot: staticKeyable<Vec2>({ x: 0, y: 0 }),
    rotation: staticKeyable<number>(0),
    scale: staticKeyable<Vec2>({ x: 1, y: 1 }),
    skew: staticKeyable<Vec2>({ x: 0, y: 0 }),
    opacity: staticKeyable<number>(1),
    size: staticKeyable<number>(1),
    orientation: staticKeyable<number>(0),
  };
}

function applyTransformChildTag(
  transform: AmTransform,
  childTag: string,
  childNode: OrderedXmlNode,
): boolean {
  switch (childTag) {
    case 'location':
      transform.location = parseKeyableNode(childNode, childTag, (raw) => parseVec3(raw), {
        x: 0,
        y: 0,
        z: 0,
      });
      transform.hasExplicitLocation = true;
      return true;
    case 'pivot':
      transform.pivot = parseKeyableNode(childNode, childTag, (raw) => parseVec2(raw), {
        x: 0,
        y: 0,
      });
      return true;
    case 'rotation':
      transform.rotation = parseKeyableNode(childNode, childTag, (raw) => num(raw, 0), 0);
      return true;
    case 'scale':
      transform.scale = parseKeyableNode(
        childNode,
        childTag,
        (raw) => parseVec2(raw, { x: 1, y: 1 }),
        { x: 1, y: 1 },
      );
      return true;
    case 'skew':
      transform.skew = parseKeyableNode(childNode, childTag, (raw) => parseVec2(raw), {
        x: 0,
        y: 0,
      });
      return true;
    case 'opacity':
      transform.opacity = parseKeyableNode(childNode, childTag, (raw) => num(raw, 1), 1);
      return true;
    case 'size':
      transform.size = parseKeyableNode(childNode, childTag, (raw) => num(raw, 1), 1);
      return true;
    case 'orientation':
      transform.orientation = parseKeyableNode(childNode, childTag, (raw) => num(raw, 0), 0);
      return true;
    case 'quat':
      transform.quat = parseKeyableNode(childNode, childTag, (raw) => parseQuaternion(raw), {
        x: 0,
        y: 0,
        z: 0,
        w: 1,
      });
      return true;
    default:
      return false;
  }
}

function parseTransformNode(node: OrderedXmlNode, target: AmTransform): void {
  const attrs = getAttrs(node);
  const attrOrientation = optNum(attrs.orientation);
  if (attrOrientation !== undefined) {
    target.orientation = staticKeyable(attrOrientation);
  }
  const attrSize = optNum(attrs.size);
  if (attrSize !== undefined) {
    target.size = staticKeyable(attrSize);
  }

  for (const child of getChildren(node, 'transform')) {
    const childTag = getTagName(child);
    if (!childTag) continue;
    applyTransformChildTag(target, childTag, child);
  }
}

function parseGradientNode(node: OrderedXmlNode): AmGradientValue {
  const attrs = getAttrs(node);
  const rawType = (attrs.type ?? 'linear').trim().toLowerCase();
  const type: AmGradientValue['type'] =
    rawType === 'radial' || rawType === 'sweep' ? rawType : 'linear';
  const startColor = parseAmColor(attrs.startColor, SOLID_BLACK);
  const endColor = parseAmColor(attrs.endColor, SOLID_WHITE);
  const startPoint = parseVec2(attrs.start ?? attrs.startPoint, { x: 0, y: 0 });
  const endPoint = parseVec2(attrs.end ?? attrs.endPoint, { x: 1, y: 1 });

  const stops: AmGradientStop[] = [];
  for (const child of getChildren(node, 'gradient')) {
    if (getTagName(child) === 'stop') {
      const sAttrs = getAttrs(child);
      stops.push({
        offset: num(sAttrs.offset ?? sAttrs.t, 0),
        color: parseAmColor(sAttrs.color, SOLID_BLACK),
      });
    }
  }

  const grad: AmGradientValue = {
    type,
    startColor,
    endColor,
    startPoint,
    endPoint,
  };
  if (stops.length > 0) {
    grad.stops = stops;
  }
  return grad;
}

function parseEffectNode(node: OrderedXmlNode): AmEffect {
  const attrs = getAttrs(node);
  const id = attrs.id ?? '';
  const locallyApplied = optBool(attrs.locallyApplied);
  const hidden = optBool(attrs.hidden);
  const properties: Record<string, AmProperty> = {};
  const propertyList: AmProperty[] = [];

  for (const child of getChildren(node, 'effect')) {
    if (getTagName(child) === 'property') {
      const prop = parsePropertyNode(child);
      propertyList.push(prop);
      if (prop.name) {
        properties[prop.name] = prop;
      }
    }
  }

  const effect: AmEffect = {
    id,
    properties,
    propertyList,
  };
  if (locallyApplied !== undefined) {
    effect.locallyApplied = locallyApplied;
  }
  if (hidden !== undefined) {
    effect.hidden = hidden;
  }
  return effect;
}

function parseEdgeDirection(
  raw: string | undefined,
  fallback: AmEdgeDecorationDirection,
): AmEdgeDecorationDirection {
  if (!raw) return fallback;
  const lower = raw.trim().toLowerCase() as AmEdgeDecorationDirection;
  return VALID_EDGE_DIRS.has(lower) ? lower : fallback;
}

function parseEdgeDecorationNode(
  node: OrderedXmlNode,
  kind: 'border' | 'shadow' | 'glow',
): AmEdgeDecoration {
  const attrs = getAttrs(node);
  const defaultDir: AmEdgeDecorationDirection =
    kind === 'shadow' ? 'outside' : kind === 'glow' ? 'centered' : 'inside';
  const direction = parseEdgeDirection(attrs.direction, defaultDir);
  const enabled = optBool(attrs.enabled) ?? true;

  const defaultColor: SolidColor =
    kind === 'shadow' ? { ...SOLID_BLACK } : { ...SOLID_WHITE };
  const defaultSize =
    kind === 'border' ? (direction === 'centered' ? 4 : 6) : 4;
  const defaultOffset: Vec2 = kind === 'shadow' ? { x: 3, y: 3 } : { x: 0, y: 0 };

  let size = staticKeyable<number>(defaultSize);
  let color = staticKeyable<SolidColor>(defaultColor);
  let alpha = staticKeyable<number>(1);
  let offset = staticKeyable<Vec2>(defaultOffset);

  for (const child of getChildren(node, kind)) {
    const childTag = getTagName(child);
    if (!childTag) continue;
    switch (childTag) {
      case 'size':
        size = parseKeyableNode(child, childTag, (raw) => num(raw, defaultSize), defaultSize);
        break;
      case 'color':
        color = parseKeyableNode(
          child,
          childTag,
          (raw) => parseAmColor(raw, defaultColor),
          defaultColor,
        );
        break;
      case 'opacity':
      case 'alpha':
        alpha = parseKeyableNode(child, childTag, (raw) => num(raw, 1), 1);
        break;
      case 'offset':
        offset = parseKeyableNode(
          child,
          childTag,
          (raw) => parseVec2(raw, defaultOffset),
          defaultOffset,
        );
        break;
      default:
        break;
    }
  }

  return {
    kind,
    enabled,
    direction,
    size,
    color,
    alpha,
    offset,
  };
}

function parseStrokeEnd(raw: string | undefined): AmStrokeEnd {
  if (!raw) return 'none';
  return STROKE_END_MAP[raw.trim().toLowerCase()] ?? 'none';
}

function parsePathStrokeNode(node: OrderedXmlNode): AmPathStroke {
  const attrs = getAttrs(node);
  const enabled = optBool(attrs.enabled) ?? true;
  const direction = attrs.direction;

  const rawCap = attrs.cap?.trim().toLowerCase() as AmStrokeCap | undefined;
  const cap: AmStrokeCap = rawCap && VALID_STROKE_CAPS.has(rawCap) ? rawCap : 'round';

  const rawJoin = attrs.join?.trim().toLowerCase() as AmStrokeJoin | undefined;
  const join: AmStrokeJoin = rawJoin && VALID_STROKE_JOINS.has(rawJoin) ? rawJoin : 'bevel';

  const endSize = num(attrs['end-size'], 1.5);
  const startStyle = parseStrokeEnd(attrs.start);
  const endStyle = parseStrokeEnd(attrs.end);

  let size = staticKeyable<number>(4);
  let color = staticKeyable<SolidColor>({ ...SOLID_BLACK });

  for (const child of getChildren(node, 'path-stroke')) {
    const childTag = getTagName(child);
    if (!childTag) continue;
    if (childTag === 'size') {
      size = parseKeyableNode(child, childTag, (raw) => num(raw, 4), 4);
    } else if (childTag === 'color') {
      color = parseKeyableNode(
        child,
        childTag,
        (raw) => parseAmColor(raw, SOLID_BLACK),
        { ...SOLID_BLACK },
      );
    }
  }

  const stroke: AmPathStroke = {
    enabled,
    cap,
    join,
    size,
    color,
    endSize,
    startStyle,
    endStyle,
  };
  if (direction !== undefined) {
    stroke.direction = direction;
  }
  return stroke;
}

function parseKnotNode(node: OrderedXmlNode): AmKeyableCBKnot {
  let p = staticKeyable<Vec2>({ x: 0, y: 0 });
  let curveIn: AmKeyable<Vec2> | undefined;
  let curveOut: AmKeyable<Vec2> | undefined;

  for (const child of getChildren(node, 'knot')) {
    const childTag = getTagName(child);
    if (!childTag) continue;
    if (childTag === 'p') {
      p = parseKeyableNode(child, 'p', (raw) => parseVec2(raw), { x: 0, y: 0 });
    } else if (childTag === 'in') {
      curveIn = parseKeyableNode(child, 'in', (raw) => parseVec2(raw), { x: 0, y: 0 });
    } else if (childTag === 'out') {
      curveOut = parseKeyableNode(child, 'out', (raw) => parseVec2(raw), { x: 0, y: 0 });
    }
  }

  const knot: AmKeyableCBKnot = { p };
  if (curveIn !== undefined) {
    knot.curveIn = curveIn;
  }
  if (curveOut !== undefined) {
    knot.curveOut = curveOut;
  }
  return knot;
}

/**
 * Minimal SVG path-d parser for `<contour d="...">` into relative-handle `AmKeyableCBKnot[]`.
 */
function parseSvgDToContour(d: string, exclude: boolean): AmPathContour {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const knots: AmKeyableCBKnot[] = [];
  let closed = false;
  let idx = 0;
  let cmd = '';
  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;

  const nextNum = (): number => {
    const tok = tokens[idx++];
    const v = tok !== undefined ? Number.parseFloat(tok) : 0;
    return Number.isFinite(v) ? normalizeZero(v) : 0;
  };

  while (idx < tokens.length) {
    const tok = tokens[idx]!;
    if (/^[a-zA-Z]$/.test(tok)) {
      cmd = tok;
      idx++;
    }
    if (!cmd) break;

    switch (cmd) {
      case 'M':
      case 'm': {
        const x = nextNum();
        const y = nextNum();
        curX = cmd === 'm' ? curX + x : x;
        curY = cmd === 'm' ? curY + y : y;
        startX = curX;
        startY = curY;
        knots.push({ p: staticKeyable({ x: curX, y: curY }) });
        cmd = cmd === 'm' ? 'l' : 'L';
        break;
      }
      case 'L':
      case 'l': {
        const x = nextNum();
        const y = nextNum();
        curX = cmd === 'l' ? curX + x : x;
        curY = cmd === 'l' ? curY + y : y;
        knots.push({ p: staticKeyable({ x: curX, y: curY }) });
        break;
      }
      case 'H':
      case 'h': {
        const x = nextNum();
        curX = cmd === 'h' ? curX + x : x;
        knots.push({ p: staticKeyable({ x: curX, y: curY }) });
        break;
      }
      case 'V':
      case 'v': {
        const y = nextNum();
        curY = cmd === 'v' ? curY + y : y;
        knots.push({ p: staticKeyable({ x: curX, y: curY }) });
        break;
      }
      case 'C':
      case 'c': {
        const x1 = nextNum();
        const y1 = nextNum();
        const x2 = nextNum();
        const y2 = nextNum();
        const x = nextNum();
        const y = nextNum();
        const c1x = cmd === 'c' ? curX + x1 : x1;
        const c1y = cmd === 'c' ? curY + y1 : y1;
        const c2x = cmd === 'c' ? curX + x2 : x2;
        const c2y = cmd === 'c' ? curY + y2 : y2;
        const ex = cmd === 'c' ? curX + x : x;
        const ey = cmd === 'c' ? curY + y : y;

        const prev = knots[knots.length - 1];
        if (prev) {
          prev.curveOut = staticKeyable({
            x: normalizeZero(c1x - prev.p.value.x),
            y: normalizeZero(c1y - prev.p.value.y),
          });
        }
        knots.push({
          p: staticKeyable({ x: ex, y: ey }),
          curveIn: staticKeyable({
            x: normalizeZero(c2x - ex),
            y: normalizeZero(c2y - ey),
          }),
        });
        curX = ex;
        curY = ey;
        break;
      }
      case 'Z':
      case 'z': {
        closed = true;
        curX = startX;
        curY = startY;
        if (knots.length > 1) {
          const first = knots[0]!;
          const last = knots[knots.length - 1]!;
          if (
            Math.abs(first.p.value.x - last.p.value.x) < 1e-4 &&
            Math.abs(first.p.value.y - last.p.value.y) < 1e-4
          ) {
            if (last.curveIn && !first.curveIn) {
              first.curveIn = last.curveIn;
            }
            knots.pop();
          }
        }
        cmd = '';
        break;
      }
      default:
        // Skip unsupported command token parameter safely
        idx++;
        break;
    }
  }

  const contour: AmPathContour = { closed, knots };
  if (exclude) {
    contour.exclude = true;
  }
  return contour;
}

function parsePathNode(node: OrderedXmlNode): AmPathData {
  const attrs = getAttrs(node);
  const d = attrs.d?.trim();
  if (d && d.length > 0) {
    return { svgPath: d, contours: [] };
  }

  const closed = optBool(attrs.closed) ?? false;
  const contours: AmPathContour[] = [];
  const directKnots: AmKeyableCBKnot[] = [];

  for (const child of getChildren(node, 'path')) {
    const childTag = getTagName(child);
    if (!childTag) continue;
    if (childTag === 'contour') {
      const cAttrs = getAttrs(child);
      const exclude = optBool(cAttrs.exclude) ?? false;
      const contourD = cAttrs.d?.trim();
      if (contourD && contourD.length > 0) {
        contours.push(parseSvgDToContour(contourD, exclude));
      } else {
        const contourClosed = optBool(cAttrs.closed) ?? false;
        const knots: AmKeyableCBKnot[] = [];
        for (const kChild of getChildren(child, 'contour')) {
          if (getTagName(kChild) === 'knot') {
            knots.push(parseKnotNode(kChild));
          }
        }
        const contour: AmPathContour = { closed: contourClosed, knots };
        if (exclude) {
          contour.exclude = true;
        }
        contours.push(contour);
      }
    } else if (childTag === 'knot') {
      directKnots.push(parseKnotNode(child));
    }
  }

  if (contours.length > 0) {
    return { contours };
  }
  if (directKnots.length > 0) {
    return { contours: [{ closed, knots: directKnots }] };
  }
  return { contours: [] };
}

function createDefaultCameraProperties(): AmCameraProperties {
  return {
    type: 'perspective',
    fov: staticKeyable<number>(60),
    focusBlurEnabled: false,
    focusDistance: staticKeyable<number>(500),
    focusDepthOfField: staticKeyable<number>(100),
    focusBlurStrength: staticKeyable<number>(0.5),
    fogEnabled: false,
    fogColor: staticKeyable<SolidColor>({ ...SOLID_WHITE }),
    fogNearZ: staticKeyable<number>(0),
    fogFarZ: staticKeyable<number>(500),
  };
}

function parseDrawingStrokeNode(node: OrderedXmlNode): AmDrawingStroke {
  const attrs = getAttrs(node);
  const rawType = attrs.type?.trim().toLowerCase() as AmDrawingStroke['brushType'] | undefined;
  const brushType: AmDrawingStroke['brushType'] =
    rawType && VALID_BRUSH_TYPES.has(rawType) ? rawType : 'pen';
  const color = parseAmColor(attrs.color, SOLID_BLUE);
  const size = num(attrs.width ?? attrs.size, 5);
  const points: AmDrawingPoint[] = [];

  const pointsAttr = attrs.points ?? '';
  if (pointsAttr.length > 0) {
    for (const seg of pointsAttr.split(';')) {
      const trimmed = seg.trim();
      if (!trimmed) continue;
      const parts = parseFloatList(trimmed);
      if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
        const pt: AmDrawingPoint = {
          x: normalizeZero(parts[0] as number),
          y: normalizeZero(parts[1] as number),
        };
        if (parts.length >= 3 && Number.isFinite(parts[2])) {
          pt.pressure = normalizeZero(parts[2] as number);
        }
        points.push(pt);
      }
    }
  }

  return {
    brushType,
    color,
    size,
    points,
  };
}

function resolveDefaultFillType(
  tag: string,
  fillImage: string | undefined,
  fillVideo: string | undefined,
): AmFillType | undefined {
  if (fillVideo !== undefined || fillImage !== undefined || tag === 'image' || tag === 'video') {
    return 'media';
  }
  if (tag === 'drawing' || tag === 'embedScene') {
    return 'intrinsic';
  }
  if (tag === 'shape' || tag === 'text') {
    return 'color';
  }
  return undefined;
}

function parseLayerNode(node: OrderedXmlNode, tag: string): AmLayer {
  const attrs = getAttrs(node);
  const transform = createDefaultTransform();
  const effects: AmEffect[] = [];
  const effectIds: string[] = [];
  const edgeDecorations: AmEdgeDecoration[] = [];
  const shapeProperties: Record<string, AmProperty> = {};

  const rawFillType = attrs.fillType?.trim().toLowerCase() as AmFillType | undefined;
  const fillType: AmFillType | undefined =
    rawFillType && VALID_FILL_TYPES.has(rawFillType)
      ? rawFillType
      : resolveDefaultFillType(tag, attrs.fillImage, attrs.fillVideo);

  const rawCrop = attrs.mediaFillMode?.trim().toLowerCase() as AmTextureCropMode | undefined;
  const mediaFillMode: AmTextureCropMode | undefined =
    rawCrop && VALID_CROP_MODES.has(rawCrop) ? rawCrop : undefined;

  const speed = optNum(attrs.speed);

  let textData: AmTextData | undefined;
  if (tag === 'text') {
    const rawAlign = attrs.align?.trim().toLowerCase() as AmTextAlign | undefined;
    textData = {
      content: '',
      fontSize: num(attrs.size, 18),
      font: attrs.font ?? '',
      wrapWidth: num(attrs.wrapWidth, 512),
      align: rawAlign && VALID_TEXT_ALIGNS.has(rawAlign) ? rawAlign : 'left',
    };
  }

  let cameraData: AmCameraProperties | undefined;
  if (tag === 'camera') {
    cameraData = createDefaultCameraProperties();
    if (attrs.type?.trim().toLowerCase() === 'orthographic') {
      cameraData.type = 'orthographic';
    }
  }

  let drawingStrokes: AmDrawingStroke[] | undefined;
  if (tag === 'drawing') {
    drawingStrokes = [];
  }

  let fillColor: AmKeyable<SolidColor> | undefined;
  let fillGradient: AmGradientValue | undefined;
  let stroke: AmPathStroke | undefined;
  let pathData: AmPathData | undefined;
  let nestedScene: AmProject | undefined;
  let gain: AmKeyable<number> | undefined;
  let speedMap: AmKeyable<number> | undefined;

  for (const child of getChildren(node, tag)) {
    const childTag = getTagName(child);
    if (!childTag) continue;

    if (childTag === 'transform') {
      parseTransformNode(child, transform);
      continue;
    }

    // Handle transform subtags if placed directly under a layer element
    if (applyTransformChildTag(transform, childTag, child)) {
      continue;
    }

    switch (childTag) {
      case 'fillColor':
        fillColor = parseKeyableNode(
          child,
          'fillColor',
          (raw) => parseAmColor(raw, SOLID_WHITE),
          { ...SOLID_WHITE },
        );
        break;
      case 'gradient':
        fillGradient = parseGradientNode(child);
        break;
      case 'effect': {
        const eff = parseEffectNode(child);
        effects.push(eff);
        if (eff.id) {
          effectIds.push(eff.id);
        }
        break;
      }
      case 'border':
      case 'shadow':
      case 'glow':
        edgeDecorations.push(parseEdgeDecorationNode(child, childTag));
        break;
      case 'path-stroke':
        stroke = parsePathStrokeNode(child);
        break;
      case 'property': {
        const prop = parsePropertyNode(child);
        if (prop.name) {
          shapeProperties[prop.name] = prop;
        }
        break;
      }
      case 'path':
        pathData = parsePathNode(child);
        break;
      case 'content':
        if (textData) {
          textData.content = getTextContent(child, 'content');
        }
        break;
      case 'scene':
        if (tag === 'embedScene' && !nestedScene) {
          nestedScene = parseSceneNode(child);
        }
        break;
      case 'gain':
        gain = parseKeyableNode(child, 'gain', (raw) => num(raw, 1), 1);
        break;
      case 'speedMap':
        speedMap = parseKeyableNode(child, 'speedMap', (raw) => num(raw, 1), 1);
        break;
      case 'stroke':
        if (drawingStrokes) {
          drawingStrokes.push(parseDrawingStrokeNode(child));
        }
        break;
      case 'fov':
        if (cameraData) {
          cameraData.fov = parseKeyableNode(child, 'fov', (raw) => num(raw, 60), 60);
        }
        break;
      case 'focus-blur':
        if (cameraData) {
          const fbAttrs = getAttrs(child);
          cameraData.focusBlurEnabled = optBool(fbAttrs.enabled) ?? true;
          for (const fbChild of getChildren(child, 'focus-blur')) {
            const fbTag = getTagName(fbChild);
            if (fbTag === 'distance') {
              cameraData.focusDistance = parseKeyableNode(
                fbChild,
                'distance',
                (raw) => num(raw, 500),
                500,
              );
            } else if (fbTag === 'depth-of-field') {
              cameraData.focusDepthOfField = parseKeyableNode(
                fbChild,
                'depth-of-field',
                (raw) => num(raw, 100),
                100,
              );
            } else if (fbTag === 'strength') {
              cameraData.focusBlurStrength = parseKeyableNode(
                fbChild,
                'strength',
                (raw) => num(raw, 0.5),
                0.5,
              );
            }
          }
        }
        break;
      case 'fog':
        if (cameraData) {
          const fogAttrs = getAttrs(child);
          cameraData.fogEnabled = optBool(fogAttrs.enabled) ?? true;
          for (const fogChild of getChildren(child, 'fog')) {
            const fogTag = getTagName(fogChild);
            if (fogTag === 'color') {
              cameraData.fogColor = parseKeyableNode(
                fogChild,
                'color',
                (raw) => parseAmColor(raw, SOLID_WHITE),
                { ...SOLID_WHITE },
              );
            } else if (fogTag === 'near-z') {
              cameraData.fogNearZ = parseKeyableNode(
                fogChild,
                'near-z',
                (raw) => num(raw, 0),
                0,
              );
            } else if (fogTag === 'far-z') {
              cameraData.fogFarZ = parseKeyableNode(
                fogChild,
                'far-z',
                (raw) => num(raw, 500),
                500,
              );
            }
          }
        }
        break;
      default:
        break;
    }
  }

  // Collect extra unrecognized layer attributes for lossless round-trip
  const extraAttrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (KNOWN_COMMON_LAYER_ATTRS.has(k)) continue;
    if (tag === 'shape' && k === 's') continue;
    if (tag === 'text' && (k === 'size' || k === 'font' || k === 'wrapWidth' || k === 'align')) {
      continue;
    }
    if (tag === 'camera' && k === 'type') continue;
    extraAttrs[k] = v;
  }

  const layer: AmLayer = {
    tag,
    id: attrs.id ?? '',
    startTime: num(attrs.startTime, 0),
    endTime: num(attrs.endTime, 0),
    transform,
    effects,
    effectIds,
    edgeDecorations,
    shapeProperties,
  };

  if (attrs.label !== undefined) layer.label = attrs.label;
  if (attrs.parent !== undefined) layer.parent = attrs.parent;
  const hidden = optBool(attrs.hidden);
  if (hidden !== undefined) layer.hidden = hidden;
  const locked = optBool(attrs.locked);
  if (locked !== undefined) layer.locked = locked;
  const clippingMask = optBool(attrs.clippingMask);
  if (clippingMask !== undefined) layer.clippingMask = clippingMask;
  const inTime = optNum(attrs.inTime);
  if (inTime !== undefined) layer.inTime = inTime;
  const outTime = optNum(attrs.outTime);
  if (outTime !== undefined) layer.outTime = outTime;
  const loop = optBool(attrs.loop);
  if (loop !== undefined) layer.loop = loop;
  if (speed !== undefined) layer.speed = speed;
  if (speedMap !== undefined) layer.speedMap = speedMap;
  if (fillType !== undefined) layer.fillType = fillType;
  if (fillColor !== undefined) layer.fillColor = fillColor;
  if (fillGradient !== undefined) layer.fillGradient = fillGradient;
  if (attrs.fillImage !== undefined) layer.fillImage = attrs.fillImage;
  if (attrs.fillVideo !== undefined) layer.fillVideo = attrs.fillVideo;
  if (attrs.src !== undefined) layer.src = attrs.src;
  if (mediaFillMode !== undefined) layer.mediaFillMode = mediaFillMode;
  if (attrs.blending !== undefined) layer.blending = attrs.blending as AmBlendingMode;
  if (stroke !== undefined) layer.stroke = stroke;
  if (tag === 'shape' && attrs.s !== undefined) layer.shapeType = attrs.s;
  if (pathData !== undefined) layer.path = pathData;
  if (textData !== undefined) layer.text = textData;
  if (cameraData !== undefined) layer.camera = cameraData;
  if (nestedScene !== undefined) layer.nestedScene = nestedScene;
  if (tag === 'embedScene' && speed !== undefined) layer.nestedSceneSpeedFactor = speed;
  if (gain !== undefined) layer.gain = gain;
  if (drawingStrokes !== undefined) layer.drawingStrokes = drawingStrokes;
  if (Object.keys(extraAttrs).length > 0) layer.extraAttrs = extraAttrs;

  return layer;
}

function parseMediaNode(node: OrderedXmlNode): AmMediaItem {
  const attrs = getAttrs(node);
  const item: AmMediaItem = {
    uri: attrs.uri ?? '',
  };
  if (attrs.filename !== undefined) item.filename = attrs.filename;
  if (attrs.title !== undefined) item.title = attrs.title;
  if (attrs.type !== undefined) item.type = attrs.type;
  const width = optNum(attrs.width);
  if (width !== undefined) item.width = width;
  const height = optNum(attrs.height);
  if (height !== undefined) item.height = height;
  const duration = optNum(attrs.duration);
  if (duration !== undefined) item.duration = duration;
  const fps = optNum(attrs.fps);
  if (fps !== undefined) item.fps = fps;
  const size = optNum(attrs.size);
  if (size !== undefined) item.size = size;
  const orientation = optNum(attrs.orientation);
  if (orientation !== undefined) item.orientation = orientation;
  if (attrs.sig !== undefined) item.sig = attrs.sig;
  return item;
}

function parseSceneNode(sceneNode: OrderedXmlNode): AmProject {
  const sAttrs = getAttrs(sceneNode);
  const media: AmMediaItem[] = [];
  const bookmarks: number[] = [];
  const layers: AmLayer[] = [];

  for (const child of getChildren(sceneNode, 'scene')) {
    const tag = getTagName(child);
    if (!tag) continue;

    if (tag === 'media') {
      media.push(parseMediaNode(child));
      continue;
    }

    if (tag === 'bookmark') {
      const bAttrs = getAttrs(child);
      bookmarks.push(num(bAttrs.t, 0));
      continue;
    }

    if (NON_LAYER_SCENE_CHILDREN.has(tag)) {
      continue;
    }

    layers.push(parseLayerNode(child, tag));
  }

  const width = num(sAttrs.width, 1280);
  const height = num(sAttrs.height, 720);
  const fps = num(sAttrs.fps, 30);
  const fphs = Math.round(fps * 100);
  const bgcolor = sAttrs.bgcolor ?? LIGHT_GRAY_HEX;
  const bgcolorRgba = parseAmColor(bgcolor, parseAmColor(LIGHT_GRAY_HEX));

  const explicitTotalTime = optNum(sAttrs.totalTime);
  const totalTime =
    explicitTotalTime !== undefined
      ? explicitTotalTime
      : layers.reduce((max, layer) => Math.max(max, layer.endTime), 0);

  const extraAttrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(sAttrs)) {
    if (!KNOWN_SCENE_ATTRS.has(k)) {
      extraAttrs[k] = v;
    }
  }

  const scene: AmSceneMeta = {
    title: sAttrs.title ?? '',
    width,
    height,
    fps,
    fphs,
    totalTime,
    bgcolor,
    bgcolorRgba,
  };

  const exportWidth = optNum(sAttrs.exportWidth);
  if (exportWidth !== undefined) scene.exportWidth = exportWidth;
  const exportHeight = optNum(sAttrs.exportHeight);
  if (exportHeight !== undefined) scene.exportHeight = exportHeight;
  if (sAttrs.precompose !== undefined) scene.precompose = sAttrs.precompose;
  if (sAttrs.retime !== undefined) scene.retime = sAttrs.retime;
  const retimeInMark = optNum(sAttrs.retimeIn ?? sAttrs.retimeInMark);
  if (retimeInMark !== undefined) scene.retimeInMark = retimeInMark;
  const retimeOutMark = optNum(sAttrs.retimeOut ?? sAttrs.retimeOutMark);
  if (retimeOutMark !== undefined) scene.retimeOutMark = retimeOutMark;
  const retimeAdaptFPS = optBool(sAttrs.retimeAdaptFPS);
  if (retimeAdaptFPS !== undefined) scene.retimeAdaptFPS = retimeAdaptFPS;
  if (sAttrs.am !== undefined) scene.am = sAttrs.am;
  const amver = optNum(sAttrs.amver);
  if (amver !== undefined) scene.amver = amver;
  const ffver = optNum(sAttrs.ffver);
  if (ffver !== undefined) scene.ffver = ffver;
  if (sAttrs.amplatform !== undefined) scene.amplatform = sAttrs.amplatform;
  if (Object.keys(extraAttrs).length > 0) scene.extraAttrs = extraAttrs;

  return {
    scene,
    media,
    bookmarks,
    layers,
  };
}

/**
 * Parse an Alight Motion XML project string into the canonical `AmProject` model.
 * Preserves exact bottom-to-top layer order, nested `<embedScene>` scenes,
 * raw keyframe timestamps (`t < 0`, `t > 1`, unsorted), and easing strings.
 */
export function parseProject(xml: string): AmProject {
  const parser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    attributeNamePrefix: '',
    parseAttributeValue: false,
    parseTagValue: false,
    trimValues: false,
    processEntities: true,
    htmlEntities: true,
  });

  const parsed = parser.parse(xml) as OrderedXmlNode[];
  const sceneNode = parsed.find((node) => getTagName(node) === 'scene');
  if (!sceneNode) {
    throw new Error('Invalid Alight Motion XML: missing root <scene> element.');
  }

  return parseSceneNode(sceneNode);
}
