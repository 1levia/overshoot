import { XMLParser } from 'fast-xml-parser';

export interface AmSceneMeta {
  title: string;
  width: number;
  height: number;
  exportWidth?: number;
  exportHeight?: number;
  fps: number;
  totalTime: number;
  bgcolor: string;
  precompose?: string;
  retime?: string;
  retimeAdaptFPS?: boolean;
  am?: string;
  amver?: number;
  ffver?: number;
  amplatform?: string;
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

export interface AmLayerSummary {
  tag: string;
  id: string;
  label?: string;
  startTime: number;
  endTime: number;
  fillType?: string;
  blending?: string;
  speed?: number;
  shapeType?: string;
  src?: string;
  effectIds: string[];
}

export interface AmProject {
  scene: AmSceneMeta;
  media: AmMediaItem[];
  bookmarks: number[];
  layers: AmLayerSummary[];
}

type OrderedXmlNode = Record<string, unknown> & {
  ':@'?: Record<string, string>;
};

const NON_LAYER_TAGS = new Set(['media', 'bookmark', 'property', 'fillColor', 'transform', 'effect', 'shadow', 'stroke']);

function num(value: string | undefined, fallback = 0): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function optNum(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function optBool(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

function getTagName(node: OrderedXmlNode): string | undefined {
  for (const key of Object.keys(node)) {
    if (key !== ':@' && key !== '#text' && key !== '?xml' && key !== '#comment') {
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

export function parseProject(xml: string): AmProject {
  const parser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    attributeNamePrefix: '',
    parseAttributeValue: false,
    parseTagValue: false,
    trimValues: false,
    processEntities: true,
  });

  const parsed = parser.parse(xml) as OrderedXmlNode[];
  const sceneNode = parsed.find((node) => getTagName(node) === 'scene');
  if (!sceneNode) {
    throw new Error('Invalid Alight Motion XML: missing root <scene> element.');
  }

  const sAttrs = getAttrs(sceneNode);
  const scene: AmSceneMeta = {
    title: sAttrs.title ?? '',
    width: num(sAttrs.width, 1080),
    height: num(sAttrs.height, 1920),
    exportWidth: optNum(sAttrs.exportWidth),
    exportHeight: optNum(sAttrs.exportHeight),
    fps: num(sAttrs.fps, 60),
    totalTime: num(sAttrs.totalTime, 0),
    bgcolor: sAttrs.bgcolor ?? '#ff000000',
    precompose: sAttrs.precompose,
    retime: sAttrs.retime,
    retimeAdaptFPS: optBool(sAttrs.retimeAdaptFPS),
    am: sAttrs.am,
    amver: optNum(sAttrs.amver),
    ffver: optNum(sAttrs.ffver),
    amplatform: sAttrs.amplatform,
  };

  const media: AmMediaItem[] = [];
  const bookmarks: number[] = [];
  const layers: AmLayerSummary[] = [];

  for (const child of getChildren(sceneNode, 'scene')) {
    const tag = getTagName(child);
    if (!tag) continue;
    const attrs = getAttrs(child);

    if (tag === 'media') {
      media.push({
        uri: attrs.uri ?? '',
        filename: attrs.filename,
        title: attrs.title,
        type: attrs.type,
        width: optNum(attrs.width),
        height: optNum(attrs.height),
        duration: optNum(attrs.duration),
        fps: optNum(attrs.fps),
        size: optNum(attrs.size),
        orientation: optNum(attrs.orientation),
        sig: attrs.sig,
      });
      continue;
    }

    if (tag === 'bookmark') {
      bookmarks.push(num(attrs.t, 0));
      continue;
    }

    if (NON_LAYER_TAGS.has(tag)) {
      continue;
    }

    const effectIds: string[] = [];
    for (const sub of getChildren(child, tag)) {
      if (getTagName(sub) === 'effect') {
        const eid = getAttrs(sub).id;
        if (eid) effectIds.push(eid);
      }
    }

    layers.push({
      tag,
      id: attrs.id ?? '',
      label: attrs.label,
      startTime: num(attrs.startTime, 0),
      endTime: num(attrs.endTime, 0),
      fillType: attrs.fillType,
      blending: attrs.blending,
      speed: optNum(attrs.speed),
      shapeType: attrs.s,
      src: attrs.fillImage ?? attrs.fillVideo ?? attrs.src,
      effectIds,
    });
  }

  return { scene, media, bookmarks, layers };
}
