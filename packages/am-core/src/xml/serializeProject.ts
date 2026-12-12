import { colorToHex, SOLID_BLACK, SOLID_WHITE } from '../color.js';
import type {
  AmAnimator,
  AmCameraProperties,
  AmDrawingStroke,
  AmEdgeDecoration,
  AmEffect,
  AmGradientValue,
  AmKeyable,
  AmKeyableCBKnot,
  AmLayer,
  AmMediaItem,
  AmPathData,
  AmPathStroke,
  AmProject,
  AmProperty,
  AmPropertyType,
  AmPropertyValue,
  AmStrokeEnd,
  AmTransform,
  Quaternion,
  SolidColor,
  Vec2,
  Vec3,
  Vec4,
} from '../types.js';

const STROKE_END_TO_XML: Record<AmStrokeEnd, string> = {
  none: 'none',
  arrow: 'arrow',
  tline: 't-line',
  square: 'square',
  filledSquare: 'square-filled',
  diamond: 'diamond',
  filledDiamond: 'diamond-filled',
  hollowTeardrop: 'teardrop-hollow',
  filledTeardrop: 'teardrop-filled',
  hollowCircle: 'circle-hollow',
  filledCircle: 'circle-filled',
  hollowArrow: 'arrow-hollow',
  filledArrow: 'arrow-filled',
};

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\r/g, '&#13;')
    .replace(/\n/g, '&#10;')
    .replace(/\t/g, '&#9;');
}

function escapeText(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatNum(n: number): string {
  return Object.is(n, -0) ? '0' : String(n);
}

function formatVec2(v: Vec2): string {
  return `${formatNum(v.x)},${formatNum(v.y)}`;
}

function formatVec3(v: Vec3): string {
  return `${formatNum(v.x)},${formatNum(v.y)},${formatNum(v.z)}`;
}

function formatVec4(v: Vec4): string {
  return `${formatNum(v.x)},${formatNum(v.y)},${formatNum(v.z)},${formatNum(v.w)}`;
}

function formatQuat(q: Quaternion): string {
  return `${formatNum(q.x)},${formatNum(q.y)},${formatNum(q.z)},${formatNum(q.w)}`;
}

function formatAttrs(attrs: Array<[string, string | undefined]>): string {
  let out = '';
  for (const [k, v] of attrs) {
    if (v !== undefined) {
      out += ` ${k}="${escapeAttr(v)}"`;
    }
  }
  return out;
}

function formatPropertyValue(type: AmPropertyType, value: AmPropertyValue): string {
  switch (type) {
    case 'float':
    case 'int':
      return formatNum(typeof value === 'number' ? value : Number(value));
    case 'bool':
      return value ? 'true' : 'false';
    case 'color':
      return colorToHex(value as SolidColor);
    case 'vec2':
      return formatVec2(value as Vec2);
    case 'vec3':
      return formatVec3(value as Vec3);
    case 'vec4':
      return formatVec4(value as Vec4);
    case 'quat':
      return formatQuat(value as Quaternion);
    case 'gradient':
      return JSON.stringify(value);
    case 'string':
    case 'path':
    case 'unknown':
    default:
      return String(value);
  }
}

function serializeAnimator(animator: AmAnimator, indent: string): string {
  const attrs: Array<[string, string | undefined]> = [['type', animator.type]];
  for (const [k, v] of Object.entries(animator.params)) {
    attrs.push([k, v]);
  }
  return `${indent}<animator${formatAttrs(attrs)} />\n`;
}

function serializeKeyable<T>(
  tag: string,
  keyable: AmKeyable<T>,
  formatValue: (v: T) => string,
  indent: string,
  extraAttrs: Array<[string, string | undefined]> = [],
): string {
  const hasAnimators = keyable.animators !== undefined && keyable.animators.length > 0;
  const hasKeyframes = keyable.keyed || keyable.keyframes.length > 0;
  const childIndent = `${indent}  `;

  if (hasKeyframes) {
    const attrs: Array<[string, string | undefined]> = [...extraAttrs];
    if (keyable.smoothing && keyable.smoothing !== 'none' && keyable.keyframes.length === 0) {
      attrs.push(['smoothing', keyable.smoothing]);
    }
    let out = `${indent}<${tag}${formatAttrs(attrs)}>\n`;
    if (hasAnimators) {
      for (const anim of keyable.animators!) {
        out += serializeAnimator(anim, childIndent);
      }
    }
    for (const kf of keyable.keyframes) {
      const kfAttrs: Array<[string, string | undefined]> = [
        ['t', formatNum(kf.t)],
        ['v', formatValue(kf.value)],
      ];
      if (kf.easing !== undefined) {
        kfAttrs.push(['e', kf.easing]);
      }
      if (keyable.smoothing && keyable.smoothing !== 'none') {
        kfAttrs.push(['s', keyable.smoothing]);
      }
      out += `${childIndent}<kf${formatAttrs(kfAttrs)} />\n`;
    }
    out += `${indent}</${tag}>\n`;
    return out;
  }

  const attrs: Array<[string, string | undefined]> = [
    ...extraAttrs,
    ['value', formatValue(keyable.value)],
  ];
  if (keyable.smoothing && keyable.smoothing !== 'none') {
    attrs.push(['smoothing', keyable.smoothing]);
  }

  if (hasAnimators) {
    let out = `${indent}<${tag}${formatAttrs(attrs)}>\n`;
    for (const anim of keyable.animators!) {
      out += serializeAnimator(anim, childIndent);
    }
    out += `${indent}</${tag}>\n`;
    return out;
  }

  return `${indent}<${tag}${formatAttrs(attrs)} />\n`;
}

function serializeProperty(prop: AmProperty, indent: string): string {
  const baseAttrs: Array<[string, string | undefined]> = [
    ['name', prop.name],
    ['type', prop.rawType || prop.type],
  ];

  // Alight Motion string properties use element text content (except `uri` which uses `value` attr).
  if (
    prop.type === 'string' &&
    prop.rawType.trim().toLowerCase() !== 'uri' &&
    !prop.keyed &&
    prop.keyframes.length === 0 &&
    (!prop.animators || prop.animators.length === 0)
  ) {
    const text = String(prop.value);
    if (text.length === 0) {
      return `${indent}<property${formatAttrs(baseAttrs)} />\n`;
    }
    return `${indent}<property${formatAttrs(baseAttrs)}>${escapeText(text)}</property>\n`;
  }

  const keyable: AmKeyable<AmPropertyValue> = {
    value: prop.value,
    keyframes: prop.keyframes,
    keyed: prop.keyed,
    smoothing: prop.smoothing,
    animators: prop.animators,
  };
  return serializeKeyable(
    'property',
    keyable,
    (v) => formatPropertyValue(prop.type, v),
    indent,
    baseAttrs,
  );
}

function isKeyableStaticEqual<T>(keyable: AmKeyable<T>, isDefault: (v: T) => boolean): boolean {
  if (keyable.keyed || keyable.keyframes.length > 0) return false;
  if (keyable.animators && keyable.animators.length > 0) return false;
  if (keyable.smoothing && keyable.smoothing !== 'none') return false;
  return isDefault(keyable.value);
}

function isVec2Equal(a: Vec2, b: Vec2): boolean {
  return a.x === b.x && a.y === b.y;
}

function isVec3Equal(a: Vec3, b: Vec3): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

function isColorEqual(a: SolidColor, b: SolidColor): boolean {
  return colorToHex(a) === colorToHex(b);
}

function serializeTransform(t: AmTransform, indent: string): string {
  const tAttrs: Array<[string, string | undefined]> = [];
  const childIndent = `${indent}  `;
  let body = '';

  const orientIsSimple =
    !t.orientation.keyed &&
    t.orientation.keyframes.length === 0 &&
    (!t.orientation.animators || t.orientation.animators.length === 0);
  if (orientIsSimple) {
    if (t.orientation.value !== 0) {
      tAttrs.push(['orientation', formatNum(t.orientation.value)]);
    }
  }

  const sizeIsSimple =
    !t.size.keyed &&
    t.size.keyframes.length === 0 &&
    (!t.size.animators || t.size.animators.length === 0);
  if (sizeIsSimple) {
    if (t.size.value !== 1) {
      tAttrs.push(['size', formatNum(t.size.value)]);
    }
  }

  if (
    t.hasExplicitLocation ||
    !isKeyableStaticEqual(t.location, (v) => isVec3Equal(v, { x: 0, y: 0, z: 0 }))
  ) {
    body += serializeKeyable('location', t.location, formatVec3, childIndent);
  }
  if (!isKeyableStaticEqual(t.pivot, (v) => isVec2Equal(v, { x: 0, y: 0 }))) {
    body += serializeKeyable('pivot', t.pivot, formatVec2, childIndent);
  }
  if (!isKeyableStaticEqual(t.scale, (v) => isVec2Equal(v, { x: 1, y: 1 }))) {
    body += serializeKeyable('scale', t.scale, formatVec2, childIndent);
  }
  if (!isKeyableStaticEqual(t.skew, (v) => isVec2Equal(v, { x: 0, y: 0 }))) {
    body += serializeKeyable('skew', t.skew, formatVec2, childIndent);
  }
  if (!isKeyableStaticEqual(t.rotation, (v) => v === 0)) {
    body += serializeKeyable('rotation', t.rotation, formatNum, childIndent);
  }
  if (!isKeyableStaticEqual(t.opacity, (v) => v === 1)) {
    body += serializeKeyable('opacity', t.opacity, formatNum, childIndent);
  }
  if (!sizeIsSimple) {
    body += serializeKeyable('size', t.size, formatNum, childIndent);
  }
  if (!orientIsSimple) {
    body += serializeKeyable('orientation', t.orientation, formatNum, childIndent);
  }
  if (t.quat) {
    body += serializeKeyable('quat', t.quat, formatQuat, childIndent);
  }

  if (body.length === 0) {
    if (tAttrs.length === 0) {
      return '';
    }
    return `${indent}<transform${formatAttrs(tAttrs)} />\n`;
  }
  return `${indent}<transform${formatAttrs(tAttrs)}>\n${body}${indent}</transform>\n`;
}

function serializeGradient(grad: AmGradientValue, indent: string): string {
  const attrs: Array<[string, string | undefined]> = [
    ['type', grad.type],
    ['startColor', colorToHex(grad.startColor)],
    ['endColor', colorToHex(grad.endColor)],
    ['start', formatVec2(grad.startPoint)],
    ['end', formatVec2(grad.endPoint)],
  ];
  if (!grad.stops || grad.stops.length === 0) {
    return `${indent}<gradient${formatAttrs(attrs)} />\n`;
  }
  const childIndent = `${indent}  `;
  let out = `${indent}<gradient${formatAttrs(attrs)}>\n`;
  for (const stop of grad.stops) {
    out += `${childIndent}<stop${formatAttrs([
      ['offset', formatNum(stop.offset)],
      ['color', colorToHex(stop.color)],
    ])} />\n`;
  }
  out += `${indent}</gradient>\n`;
  return out;
}

function serializeEffect(effect: AmEffect, indent: string): string {
  const attrs: Array<[string, string | undefined]> = [['id', effect.id]];
  if (effect.hidden !== undefined) {
    attrs.push(['hidden', effect.hidden ? 'true' : 'false']);
  }
  if (effect.locallyApplied !== undefined) {
    attrs.push(['locallyApplied', effect.locallyApplied ? 'true' : 'false']);
  }

  const props =
    effect.propertyList.length > 0 ? effect.propertyList : Object.values(effect.properties);
  if (props.length === 0) {
    return `${indent}<effect${formatAttrs(attrs)} />\n`;
  }
  const childIndent = `${indent}  `;
  let out = `${indent}<effect${formatAttrs(attrs)}>\n`;
  for (const prop of props) {
    out += serializeProperty(prop, childIndent);
  }
  out += `${indent}</effect>\n`;
  return out;
}

function serializeEdgeDecoration(deco: AmEdgeDecoration, indent: string): string {
  if (deco.kind === 'none') return '';
  const attrs: Array<[string, string | undefined]> = [['direction', deco.direction]];
  if (!deco.enabled) {
    attrs.push(['enabled', 'false']);
  }

  const defaultColor = deco.kind === 'shadow' ? SOLID_BLACK : SOLID_WHITE;
  const defaultSize =
    deco.kind === 'border' ? (deco.direction === 'centered' ? 4 : 6) : 4;
  const defaultOffset: Vec2 = deco.kind === 'shadow' ? { x: 3, y: 3 } : { x: 0, y: 0 };

  const childIndent = `${indent}  `;
  let body = '';
  if (!isKeyableStaticEqual(deco.color, (v) => isColorEqual(v, defaultColor))) {
    body += serializeKeyable('color', deco.color, colorToHex, childIndent);
  }
  if (!isKeyableStaticEqual(deco.alpha, (v) => v === 1)) {
    body += serializeKeyable('opacity', deco.alpha, formatNum, childIndent);
  }
  if (!isKeyableStaticEqual(deco.size, (v) => v === defaultSize)) {
    body += serializeKeyable('size', deco.size, formatNum, childIndent);
  }
  if (!isKeyableStaticEqual(deco.offset, (v) => isVec2Equal(v, defaultOffset))) {
    body += serializeKeyable('offset', deco.offset, formatVec2, childIndent);
  }

  if (body.length === 0) {
    return `${indent}<${deco.kind}${formatAttrs(attrs)} />\n`;
  }
  return `${indent}<${deco.kind}${formatAttrs(attrs)}>\n${body}${indent}</${deco.kind}>\n`;
}

function serializePathStroke(stroke: AmPathStroke, indent: string): string {
  const attrs: Array<[string, string | undefined]> = [
    ['direction', stroke.direction ?? 'centered'],
  ];
  if (!stroke.enabled) {
    attrs.push(['enabled', 'false']);
  }
  attrs.push(['cap', stroke.cap]);
  attrs.push(['join', stroke.join]);
  if (stroke.startStyle !== 'none') {
    attrs.push(['start', STROKE_END_TO_XML[stroke.startStyle] ?? stroke.startStyle]);
  }
  if (stroke.endStyle !== 'none') {
    attrs.push(['end', STROKE_END_TO_XML[stroke.endStyle] ?? stroke.endStyle]);
  }
  attrs.push(['end-size', formatNum(stroke.endSize)]);

  const childIndent = `${indent}  `;
  let body = '';
  if (!isKeyableStaticEqual(stroke.color, (v) => isColorEqual(v, SOLID_BLACK))) {
    body += serializeKeyable('color', stroke.color, colorToHex, childIndent);
  }
  if (!isKeyableStaticEqual(stroke.size, (v) => v === 4)) {
    body += serializeKeyable('size', stroke.size, formatNum, childIndent);
  }

  if (body.length === 0) {
    return `${indent}<path-stroke${formatAttrs(attrs)} />\n`;
  }
  return `${indent}<path-stroke${formatAttrs(attrs)}>\n${body}${indent}</path-stroke>\n`;
}

function serializeKnot(knot: AmKeyableCBKnot, indent: string): string {
  const childIndent = `${indent}  `;
  let out = `${indent}<knot>\n`;
  if (knot.curveIn) {
    out += serializeKeyable('in', knot.curveIn, formatVec2, childIndent);
  }
  out += serializeKeyable('p', knot.p, formatVec2, childIndent);
  if (knot.curveOut) {
    out += serializeKeyable('out', knot.curveOut, formatVec2, childIndent);
  }
  out += `${indent}</knot>\n`;
  return out;
}

function serializePath(path: AmPathData, indent: string): string {
  if (path.svgPath && path.svgPath.length > 0 && path.contours.length === 0) {
    return `${indent}<path${formatAttrs([['d', path.svgPath]])} />\n`;
  }

  if (path.contours.length === 0) {
    return `${indent}<path />\n`;
  }

  const childIndent = `${indent}  `;
  if (path.contours.length === 1 && !path.contours[0]!.exclude) {
    const contour = path.contours[0]!;
    let out = `${indent}<path${formatAttrs([['closed', contour.closed ? 'true' : 'false']])}>\n`;
    for (const knot of contour.knots) {
      out += serializeKnot(knot, childIndent);
    }
    out += `${indent}</path>\n`;
    return out;
  }

  let out = `${indent}<path>\n`;
  for (const contour of path.contours) {
    const cAttrs: Array<[string, string | undefined]> = [
      ['closed', contour.closed ? 'true' : 'false'],
    ];
    if (contour.exclude) {
      cAttrs.push(['exclude', 'true']);
    }
    out += `${childIndent}<contour${formatAttrs(cAttrs)}>\n`;
    for (const knot of contour.knots) {
      out += serializeKnot(knot, `${childIndent}  `);
    }
    out += `${childIndent}</contour>\n`;
  }
  out += `${indent}</path>\n`;
  return out;
}

function serializeCameraChildren(cam: AmCameraProperties, indent: string): string {
  const childIndent = `${indent}  `;
  let out = '';
  out += serializeKeyable('fov', cam.fov, formatNum, indent);

  const hasNonDefaultBlur =
    cam.focusBlurEnabled ||
    !isKeyableStaticEqual(cam.focusDistance, (v) => v === 500) ||
    !isKeyableStaticEqual(cam.focusDepthOfField, (v) => v === 100) ||
    !isKeyableStaticEqual(cam.focusBlurStrength, (v) => v === 0.5);
  if (hasNonDefaultBlur) {
    const fbAttrs: Array<[string, string | undefined]> = cam.focusBlurEnabled
      ? []
      : [['enabled', 'false']];
    out += `${indent}<focus-blur${formatAttrs(fbAttrs)}>\n`;
    out += serializeKeyable('strength', cam.focusBlurStrength, formatNum, childIndent);
    out += serializeKeyable('depth-of-field', cam.focusDepthOfField, formatNum, childIndent);
    out += serializeKeyable('distance', cam.focusDistance, formatNum, childIndent);
    out += `${indent}</focus-blur>\n`;
  }

  const hasNonDefaultFog =
    cam.fogEnabled ||
    !isKeyableStaticEqual(cam.fogColor, (v) => isColorEqual(v, SOLID_WHITE)) ||
    !isKeyableStaticEqual(cam.fogNearZ, (v) => v === 0) ||
    !isKeyableStaticEqual(cam.fogFarZ, (v) => v === 500);
  if (hasNonDefaultFog) {
    const fogAttrs: Array<[string, string | undefined]> = cam.fogEnabled
      ? []
      : [['enabled', 'false']];
    out += `${indent}<fog${formatAttrs(fogAttrs)}>\n`;
    out += serializeKeyable('color', cam.fogColor, colorToHex, childIndent);
    out += serializeKeyable('near-z', cam.fogNearZ, formatNum, childIndent);
    out += serializeKeyable('far-z', cam.fogFarZ, formatNum, childIndent);
    out += `${indent}</fog>\n`;
  }

  return out;
}

function serializeDrawingStroke(stroke: AmDrawingStroke, indent: string): string {
  const pointsStr = stroke.points
    .map((pt) => `${formatNum(pt.x)},${formatNum(pt.y)},${formatNum(pt.pressure ?? 1)}`)
    .join(';');
  const attrs: Array<[string, string | undefined]> = [
    ['color', colorToHex(stroke.color)],
    ['width', formatNum(stroke.size)],
    ['type', stroke.brushType],
    ['points', pointsStr],
  ];
  return `${indent}<stroke${formatAttrs(attrs)} />\n`;
}

function serializeLayer(layer: AmLayer, indent: string): string {
  const attrs: Array<[string, string | undefined]> = [];
  const emittedKeys = new Set<string>();
  const pushAttr = (k: string, v: string | undefined): void => {
    if (v !== undefined) {
      attrs.push([k, v]);
      emittedKeys.add(k);
    }
  };

  pushAttr('id', layer.id);
  if (layer.extraAttrs?.tag !== undefined) {
    pushAttr('tag', layer.extraAttrs.tag);
  }
  pushAttr('label', layer.label);
  if (layer.hidden !== undefined) pushAttr('hidden', layer.hidden ? 'true' : 'false');
  if (layer.locked !== undefined) pushAttr('locked', layer.locked ? 'true' : 'false');
  pushAttr('startTime', formatNum(layer.startTime));
  pushAttr('endTime', formatNum(layer.endTime));
  if (layer.clippingMask !== undefined) {
    pushAttr('clippingMask', layer.clippingMask ? 'true' : 'false');
  }
  pushAttr('fillType', layer.fillType);
  pushAttr('blending', layer.blending);
  pushAttr('fillImage', layer.fillImage);
  pushAttr('fillVideo', layer.fillVideo);
  pushAttr('src', layer.src);
  if (layer.inTime !== undefined) pushAttr('inTime', formatNum(layer.inTime));
  if (layer.outTime !== undefined) pushAttr('outTime', formatNum(layer.outTime));
  if (layer.loop !== undefined) pushAttr('loop', layer.loop ? 'true' : 'false');
  if (layer.speed !== undefined) pushAttr('speed', formatNum(layer.speed));
  pushAttr('mediaFillMode', layer.mediaFillMode);
  pushAttr('parent', layer.parent);

  // Type-specific attributes
  if (layer.shapeType !== undefined) {
    pushAttr('s', layer.shapeType);
  }
  if (layer.tag === 'text' && layer.text) {
    pushAttr('size', formatNum(layer.text.fontSize));
    pushAttr('font', layer.text.font);
    pushAttr('wrapWidth', formatNum(layer.text.wrapWidth));
    pushAttr('align', layer.text.align);
  }
  if (layer.tag === 'camera' && layer.camera) {
    pushAttr('type', layer.camera.type);
  }

  // Remaining extra attributes
  if (layer.extraAttrs) {
    for (const [k, v] of Object.entries(layer.extraAttrs)) {
      if (!emittedKeys.has(k)) {
        pushAttr(k, v);
      }
    }
  }

  const childIndent = `${indent}  `;
  let body = '';

  body += serializeTransform(layer.transform, childIndent);

  if (layer.fillColor) {
    body += serializeKeyable('fillColor', layer.fillColor, colorToHex, childIndent);
  }
  if (layer.fillGradient) {
    body += serializeGradient(layer.fillGradient, childIndent);
  }
  for (const eff of layer.effects) {
    body += serializeEffect(eff, childIndent);
  }
  if (layer.gain) {
    body += serializeKeyable('gain', layer.gain, formatNum, childIndent);
  }
  if (layer.speedMap) {
    body += serializeKeyable('speedMap', layer.speedMap, formatNum, childIndent);
  }
  for (const deco of layer.edgeDecorations) {
    body += serializeEdgeDecoration(deco, childIndent);
  }
  if (layer.stroke) {
    body += serializePathStroke(layer.stroke, childIndent);
  }

  // Type-specific child tags
  if (layer.path) {
    body += serializePath(layer.path, childIndent);
  }
  for (const prop of Object.values(layer.shapeProperties)) {
    body += serializeProperty(prop, childIndent);
  }
  if (layer.tag === 'text' && layer.text && layer.text.content.length > 0) {
    body += `${childIndent}<content>${escapeText(layer.text.content)}</content>\n`;
  }
  if (layer.tag === 'camera' && layer.camera) {
    body += serializeCameraChildren(layer.camera, childIndent);
  }
  if (layer.drawingStrokes) {
    for (const stroke of layer.drawingStrokes) {
      body += serializeDrawingStroke(stroke, childIndent);
    }
  }
  if (layer.nestedScene) {
    body += serializeScene(layer.nestedScene, childIndent);
  }

  if (body.length === 0) {
    return `${indent}<${layer.tag}${formatAttrs(attrs)} />\n`;
  }
  return `${indent}<${layer.tag}${formatAttrs(attrs)}>\n${body}${indent}</${layer.tag}>\n`;
}

function serializeMedia(item: AmMediaItem, indent: string): string {
  const attrs: Array<[string, string | undefined]> = [
    ['uri', item.uri],
    ['filename', item.filename],
    ['title', item.title],
    ['type', item.type],
    ['duration', item.duration !== undefined ? formatNum(item.duration) : undefined],
    ['size', item.size !== undefined ? formatNum(item.size) : undefined],
    ['fps', item.fps !== undefined ? formatNum(item.fps) : undefined],
    ['sig', item.sig],
    ['orientation', item.orientation !== undefined ? formatNum(item.orientation) : undefined],
    ['width', item.width !== undefined ? formatNum(item.width) : undefined],
    ['height', item.height !== undefined ? formatNum(item.height) : undefined],
  ];
  return `${indent}<media${formatAttrs(attrs)} />\n`;
}

function serializeScene(project: AmProject, indent: string): string {
  const s = project.scene;
  const attrs: Array<[string, string | undefined]> = [];
  const emittedKeys = new Set<string>();
  const pushAttr = (k: string, v: string | undefined): void => {
    if (v !== undefined) {
      attrs.push([k, v]);
      emittedKeys.add(k);
    }
  };

  pushAttr('title', s.title);
  pushAttr('width', formatNum(s.width));
  pushAttr('height', formatNum(s.height));
  if (s.exportWidth !== undefined) pushAttr('exportWidth', formatNum(s.exportWidth));
  if (s.exportHeight !== undefined) pushAttr('exportHeight', formatNum(s.exportHeight));
  pushAttr('precompose', s.precompose);
  pushAttr('bgcolor', s.bgcolor || colorToHex(s.bgcolorRgba));
  pushAttr('totalTime', formatNum(s.totalTime));
  pushAttr('fps', formatNum(s.fps));
  if (s.extraAttrs?.modifiedTime !== undefined) {
    pushAttr('modifiedTime', s.extraAttrs.modifiedTime);
  }
  if (s.amver !== undefined) pushAttr('amver', formatNum(s.amver));
  if (s.ffver !== undefined) pushAttr('ffver', formatNum(s.ffver));
  pushAttr('am', s.am);
  pushAttr('amplatform', s.amplatform);
  pushAttr('retime', s.retime);
  if (s.retimeInMark !== undefined) pushAttr('retimeIn', formatNum(s.retimeInMark));
  if (s.retimeOutMark !== undefined) pushAttr('retimeOut', formatNum(s.retimeOutMark));
  if (s.retimeAdaptFPS !== undefined) {
    pushAttr('retimeAdaptFPS', s.retimeAdaptFPS ? 'true' : 'false');
  }
  if (s.extraAttrs) {
    for (const [k, v] of Object.entries(s.extraAttrs)) {
      if (!emittedKeys.has(k)) {
        pushAttr(k, v);
      }
    }
  }

  const childIndent = `${indent}  `;
  let body = '';

  for (const item of project.media) {
    body += serializeMedia(item, childIndent);
  }
  for (const t of project.bookmarks) {
    body += `${childIndent}<bookmark t="${formatNum(t)}" />\n`;
  }
  for (const layer of project.layers) {
    body += serializeLayer(layer, childIndent);
  }

  if (body.length === 0) {
    return `${indent}<scene${formatAttrs(attrs)} />\n`;
  }
  return `${indent}<scene${formatAttrs(attrs)}>\n${body}${indent}</scene>\n`;
}

/**
 * Serialize an `AmProject` back to valid Alight Motion XML that round-trips cleanly
 * through `parseProject`.
 */
export function serializeProject(project: AmProject): string {
  return `<?xml version='1.0' encoding='UTF-8' ?>\n${serializeScene(project, '')}`;
}
