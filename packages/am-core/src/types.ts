/**
 * Canonical data model for Alight Motion XML projects in Web Motion.
 * Derived from RE notes re/notes/02-project-xml.md through 10-color.md.
 */

export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Vec4 {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface Quaternion {
  x: number;
  y: number;
  z: number;
  w: number;
}

/**
 * Straight (non-premultiplied) sRGB color with channels in [0..1].
 */
export interface SolidColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Row-major 3x3 affine matrix matching android.graphics.Matrix.getValues():
 * [scaleX, skewX, transX,
 *  skewY, scaleY, transY,
 *  persp0, persp1, persp2]
 */
export type Matrix3x3 = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export type AmBlendingMode =
  | 'normal'
  | 'screen'
  | 'mask'
  | 'clipping-mask'
  | 'exclude'
  | 'multiply'
  | 'diff'
  | 'exclusion'
  | 'lighten'
  | 'darken'
  | 'lighter-color'
  | 'darker-color'
  | 'color-burn'
  | 'linear-burn'
  | 'color-dodge'
  | 'linear-dodge'
  | 'overlay'
  | 'soft-light'
  | 'hard-light'
  | 'soft-overlay'
  | 'vivid-light'
  | 'linear-light'
  | 'pin-light'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminance'
  | 'subtract'
  | 'divide';

export type AmFillType = 'none' | 'color' | 'media' | 'gradient' | 'intrinsic';
export type AmTextureCropMode = 'stretch' | 'fit' | 'fill';
export type AmPrecomposeMode = 'off' | 'fixedResolution' | 'dynamicResolution';
export type AmReTimingMethod = 'off' | 'stretch' | 'freeze' | 'blank' | 'loop' | 'loop-stretch';
export type AmTextAlign = 'left' | 'center' | 'right' | 'justify';
export type AmStrokeCap = 'butt' | 'round' | 'square';
export type AmStrokeJoin = 'miter' | 'round' | 'bevel';
export type AmStrokeEnd =
  | 'none'
  | 'arrow'
  | 'tline'
  | 'square'
  | 'filledSquare'
  | 'diamond'
  | 'filledDiamond'
  | 'hollowTeardrop'
  | 'filledTeardrop'
  | 'hollowCircle'
  | 'filledCircle'
  | 'hollowArrow'
  | 'filledArrow';

export type AmEdgeDecorationType = 'border' | 'shadow' | 'glow' | 'none';
export type AmEdgeDecorationDirection = 'inside' | 'outside' | 'centered';

export interface AmSceneMeta {
  title: string;
  width: number;
  height: number;
  exportWidth?: number;
  exportHeight?: number;
  fps: number;
  /** Frames per hundred seconds (e.g. 60fps -> 6000, 29.97fps -> 2997) */
  fphs: number;
  totalTime: number;
  bgcolor: string;
  bgcolorRgba: SolidColor;
  precompose?: AmPrecomposeMode | string;
  retime?: AmReTimingMethod | string;
  retimeInMark?: number;
  retimeOutMark?: number;
  retimeAdaptFPS?: boolean;
  am?: string;
  amver?: number;
  ffver?: number;
  amplatform?: string;
  extraAttrs?: Record<string, string>;
}

export interface AmMediaItem {
  uri: string;
  filename?: string;
  title?: string;
  type?: string;
  width?: number;
  height?: number;
  duration?: number;
  fps?: number;
  size?: number;
  orientation?: number;
  sig?: string;
}

export interface AmKeyframe<T = unknown> {
  /** Fractional layer time t (may be < 0 or > 1, and array may be unsorted) */
  t: number;
  value: T;
  rawValue?: string;
  /** Easing string stored on the END keyframe of the interval (after.easing) */
  easing?: string;
}

export interface AmAnimator {
  type: string;
  params: Record<string, string>;
}

export interface AmKeyable<T> {
  value: T;
  keyframes: AmKeyframe<T>[];
  keyed: boolean;
  smoothing?: 'linear' | 'auto' | string;
  animators?: AmAnimator[];
}

export interface AmGradientStop {
  offset: number;
  color: SolidColor;
}

export interface AmGradientValue {
  type: 'linear' | 'radial' | 'sweep';
  startColor: SolidColor;
  endColor: SolidColor;
  startPoint: Vec2;
  endPoint: Vec2;
  stops?: AmGradientStop[];
}

export type AmPropertyType =
  | 'float'
  | 'int'
  | 'bool'
  | 'color'
  | 'vec2'
  | 'vec3'
  | 'vec4'
  | 'quat'
  | 'string'
  | 'gradient'
  | 'path'
  | 'unknown';

export type AmPropertyValue =
  | number
  | boolean
  | string
  | Vec2
  | Vec3
  | Vec4
  | Quaternion
  | SolidColor
  | AmGradientValue;

export interface AmProperty {
  name: string;
  type: AmPropertyType;
  rawType: string;
  value: AmPropertyValue;
  rawValue?: string;
  keyframes: AmKeyframe<AmPropertyValue>[];
  keyed: boolean;
  smoothing?: string;
  animators?: AmAnimator[];
}

export interface AmTransform {
  location: AmKeyable<Vec3>;
  /** True when <location> tag was explicitly present in XML */
  hasExplicitLocation?: boolean;
  pivot: AmKeyable<Vec2>;
  rotation: AmKeyable<number>;
  scale: AmKeyable<Vec2>;
  skew: AmKeyable<Vec2>;
  opacity: AmKeyable<number>;
  size: AmKeyable<number>;
  orientation: AmKeyable<number>;
  quat?: AmKeyable<Quaternion>;
}

export interface AmEvaluatedTransform {
  location: Vec3;
  pivot: Vec2;
  rotation: number;
  scale: Vec2;
  skew: Vec2;
  opacity: number;
  size: number;
  orientation: number;
  quat?: Quaternion;
}

export interface AmEffect {
  id: string;
  locallyApplied?: boolean;
  hidden?: boolean;
  properties: Record<string, AmProperty>;
  propertyList: AmProperty[];
}

export interface AmEdgeDecoration {
  kind: AmEdgeDecorationType;
  enabled: boolean;
  direction: AmEdgeDecorationDirection;
  size: AmKeyable<number>;
  color: AmKeyable<SolidColor>;
  alpha: AmKeyable<number>;
  offset: AmKeyable<Vec2>;
}

export interface AmPathStroke {
  enabled: boolean;
  direction?: string;
  cap: AmStrokeCap;
  join: AmStrokeJoin;
  size: AmKeyable<number>;
  color: AmKeyable<SolidColor>;
  endSize: number;
  startStyle: AmStrokeEnd;
  endStyle: AmStrokeEnd;
}

/** Evaluated knot with ABSOLUTE curveIn / curveOut control points */
export interface AmCBKnot {
  p: Vec2;
  curveIn?: Vec2;
  curveOut?: Vec2;
}

/** Keyable knot where curveIn / curveOut are RELATIVE to p (per CubicBSplineKt) */
export interface AmKeyableCBKnot {
  p: AmKeyable<Vec2>;
  curveIn?: AmKeyable<Vec2>;
  curveOut?: AmKeyable<Vec2>;
}

export interface AmEvaluatedContour {
  closed: boolean;
  exclude?: boolean;
  knots: AmCBKnot[];
}

export interface AmPathContour {
  closed: boolean;
  exclude?: boolean;
  knots: AmKeyableCBKnot[];
}

export interface AmPathData {
  svgPath?: string;
  contours: AmPathContour[];
}

export interface AmTextData {
  content: string;
  fontSize: number;
  font: string;
  wrapWidth: number;
  align: AmTextAlign;
}

export interface AmCameraProperties {
  type: 'perspective' | 'orthographic';
  fov: AmKeyable<number>;
  focusBlurEnabled: boolean;
  focusDistance: AmKeyable<number>;
  focusDepthOfField: AmKeyable<number>;
  focusBlurStrength: AmKeyable<number>;
  fogEnabled: boolean;
  fogColor: AmKeyable<SolidColor>;
  fogNearZ: AmKeyable<number>;
  fogFarZ: AmKeyable<number>;
}

export interface AmDrawingPoint {
  x: number;
  y: number;
  pressure?: number;
}

export interface AmDrawingStroke {
  brushType: 'pen' | 'brush' | 'eraser' | 'fill';
  color: SolidColor;
  size: number;
  points: AmDrawingPoint[];
}

export type AmLayerTag =
  | 'shape'
  | 'image'
  | 'video'
  | 'text'
  | 'audio'
  | 'embedScene'
  | 'camera'
  | 'nullobj'
  | 'drawing'
  | string;

export interface AmLayer {
  tag: AmLayerTag;
  id: string;
  label?: string;
  parent?: string;
  hidden?: boolean;
  locked?: boolean;
  clippingMask?: boolean;
  startTime: number;
  endTime: number;
  inTime?: number;
  outTime?: number;
  loop?: boolean;
  speed?: number;
  speedMap?: AmKeyable<number>;
  fillType?: AmFillType;
  fillColor?: AmKeyable<SolidColor>;
  fillGradient?: AmGradientValue;
  fillImage?: string;
  fillVideo?: string;
  src?: string;
  mediaFillMode?: AmTextureCropMode;
  blending?: AmBlendingMode;
  transform: AmTransform;
  effects: AmEffect[];
  effectIds: string[];
  edgeDecorations: AmEdgeDecoration[];
  stroke?: AmPathStroke;
  shapeType?: string;
  shapeProperties: Record<string, AmProperty>;
  path?: AmPathData;
  text?: AmTextData;
  camera?: AmCameraProperties;
  nestedScene?: AmProject;
  nestedSceneSpeedFactor?: number;
  gain?: AmKeyable<number>;
  drawingStrokes?: AmDrawingStroke[];
  extraAttrs?: Record<string, string>;
}

/** Backwards-compatible alias */
export type AmLayerSummary = AmLayer;

export interface AmProject {
  scene: AmSceneMeta;
  media: AmMediaItem[];
  bookmarks: number[];
  layers: AmLayer[];
}

export interface AmRepeatCopy {
  index: number;
  baseProgress: number;
  interpProgress: number;
  timeOffsetMs: number;
  transform: AmEvaluatedTransform;
  fillColor?: SolidColor;
}

export interface AmRetimedSceneResult {
  frame: number;
  timeMs: number;
  fphs: number;
  visible: boolean;
}

export interface AmSyntheticEffect {
  id: string;
  params: Record<string, AmPropertyValue>;
}

export interface AmBakedCameraResult {
  hidden: boolean;
  dz: number;
  cameraScale: number;
  transform: AmEvaluatedTransform;
  syntheticEffects: AmSyntheticEffect[];
}
