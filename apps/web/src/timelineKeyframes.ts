import {
  deleteKeyframeFromKeyable,
  evaluateKeyable,
  findKeyframeIndexNear,
  toggleKeyableKeyframeAtTime,
  type AmKeyable,
  type AmLayer,
  type AmProject,
  type AmPropertyType,
  type AmPropertyValue,
  type EditableTransformValue,
} from '@web-motion/am-core';
import type { TransformPropName } from './editorTypes.js';

const TRANSFORM_LABELS = {
  location: 'Position', pivot: 'Pivot', rotation: 'Rotation', scale: 'Scale', skew: 'Skew', opacity: 'Opacity',
} as const satisfies Record<TransformPropName, string>;

// Only absorb floating-point conversion noise, never merge distinct frames on long clips.
export const TIME_EPSILON_MS = 0.000001;

export type KeyframeChannel = {
  id: string;
  label: string;
  keyable: AmKeyable<AmPropertyValue>;
} & (
  | { kind: 'transform'; propName: TransformPropName }
  | { kind: 'fill' }
  | { kind: 'effect'; effectIndex: number; propertyIndex: number; propName: string }
);

export type TimelineKeyEdit =
  | { kind: 'add'; timeMs: number }
  | { kind: 'remove'; index: number }
  | { kind: 'move'; index: number; timeMs: number };

interface SummaryMarker {
  sceneTimeMs: number;
  pctInClip: number;
  channelId: string;
  count: number;
  effectOnly: boolean;
}

export interface LayerKeyframeTracks {
  channels: KeyframeChannel[];
  markers: SummaryMarker[];
}

export function layerKeyframeTracks(layer: AmLayer, totalTime: number): LayerKeyframeTracks {
  const channels: KeyframeChannel[] = (Object.keys(TRANSFORM_LABELS) as TransformPropName[]).map(propName => ({
    id: propName, kind: 'transform', propName, label: TRANSFORM_LABELS[propName], keyable: layer.transform[propName],
  }));
  if (layer.fillColor) channels.push({ id: 'fill', kind: 'fill', label: 'Fill color', keyable: layer.fillColor });
  layer.effects.forEach((effect, effectIndex) => {
    const props = effect.propertyList.length ? effect.propertyList : Object.values(effect.properties);
    props.forEach((prop, propertyIndex) => channels.push({
      id: `fx:${effectIndex}:${effect.id}:${propertyIndex}:${prop.name}`, kind: 'effect', effectIndex, propertyIndex, propName: prop.name,
      label: `FX ${effectIndex + 1} · ${effect.id.split('.').pop()} / ${prop.name}`, keyable: prop,
    }));
  });

  const byTime = new Map<number, SummaryMarker>();
  const start = Math.max(0, layer.startTime);
  const end = Math.min(totalTime, layer.endTime);
  if (end > start) {
    for (const channel of channels) {
      if (!channel.keyable.keyed) continue;
      for (const key of channel.keyable.keyframes) {
        const ms = keyTimeMs(layer, key.t);
        if (!Number.isFinite(ms) || ms < start || ms > end) continue;
        const marker = byTime.get(key.t);
        if (marker) {
          marker.count++;
          marker.effectOnly &&= channel.kind === 'effect';
        } else {
          byTime.set(key.t, {
            sceneTimeMs: ms, pctInClip: 100 * (ms - start) / (end - start),
            channelId: channel.id, count: 1, effectOnly: channel.kind === 'effect',
          });
        }
      }
    }
  }
  return { channels, markers: [...byTime.values()].sort((a, b) => a.sceneTimeMs - b.sceneTimeMs) };
}

export function keyTimeMs(layer: AmLayer, t: number): number {
  return layer.startTime + t * (layer.endTime - layer.startTime);
}

/** Preserve imported sub-frame offsets. Stop at clip/scene edges and never cross a sibling key. */
export function nudgedKeyTime(layer: AmLayer, channel: KeyframeChannel, index: number, frames: number, fphs: number, totalTime: number): number {
  const keys = channel.keyable.keyframes;
  const origin = keyTimeMs(layer, keys[index]!.t);
  const step = 100_000 / fphs;
  const direction = Math.sign(frames);
  let target = Math.max(0, layer.startTime, Math.min(totalTime, layer.endTime, origin + frames * step));
  for (const key of keys) {
    const distance = (keyTimeMs(layer, key.t) - origin) * direction;
    if (distance > 0 && distance <= (target - origin) * direction + TIME_EPSILON_MS) {
      const stepsBefore = Math.max(0, Math.ceil((distance - TIME_EPSILON_MS) / step) - 1);
      target = origin + direction * stepsBefore * step;
    }
  }
  return target;
}

/** Apply one gesture to the active scene, not to the root of a nested project. */
export function editTimelineKeyframe(project: AmProject, layer: AmLayer, channel: KeyframeChannel, edit: TimelineKeyEdit): AmProject {
  const layerIndex = project.layers.indexOf(layer);
  const duration = layer.endTime - layer.startTime;
  if (layerIndex < 0 || layer.locked || duration <= 0) return project;
  if (edit.kind !== 'remove' && (!Number.isFinite(edit.timeMs) || edit.timeMs < Math.max(0, layer.startTime) || edit.timeMs > Math.min(project.scene.totalTime, layer.endTime))) return project;

  function apply<T extends AmPropertyValue>(source: AmKeyable<T>, valueType?: AmPropertyType): AmKeyable<T> {
    if (source !== channel.keyable) return source;
    if (edit.kind === 'remove') return deleteKeyframeFromKeyable(source, edit.index);
    const t = (edit.timeMs - layer.startTime) / duration;
    const epsilon = TIME_EPSILON_MS / duration;
    if (edit.kind === 'add') {
      if (findKeyframeIndexNear(source.keyframes, t, epsilon) >= 0) return source;
      return toggleKeyableKeyframeAtTime(source, t, evaluateKeyable(source, t, { valueType }), epsilon);
    }
    const key = source.keyframes[edit.index];
    if (!key || Math.abs(t - key.t) <= epsilon) return source;
    const direction = Math.sign(t - key.t);
    if (source.keyframes.some(other => (other.t - key.t) * direction > 0 && (other.t - t) * direction <= epsilon)) return source;
    const keyframes = source.keyframes.slice();
    keyframes[edit.index] = { ...key, t };
    return { ...source, keyframes };
  }

  let nextLayer: AmLayer;
  if (channel.kind === 'transform') {
    const source = layer.transform[channel.propName];
    const updated = apply<EditableTransformValue>(source);
    if (updated === source) return project;
    nextLayer = {
      ...layer,
      transform: {
        ...layer.transform,
        [channel.propName]: updated,
        ...(channel.propName === 'location' && { hasExplicitLocation: true }),
      },
    };
  } else if (channel.kind === 'fill') {
    if (!layer.fillColor) return project;
    const fillColor = apply(layer.fillColor);
    if (fillColor === layer.fillColor) return project;
    nextLayer = { ...layer, fillColor };
  } else {
    const effect = layer.effects[channel.effectIndex]!;
    const list = effect.propertyList.length ? effect.propertyList : Object.values(effect.properties);
    const prop = list[channel.propertyIndex]!;
    const updated = apply(prop, prop.type);
    if (updated === prop) return project;
    const propertyList = list.slice();
    propertyList[channel.propertyIndex] = { ...prop, ...updated };
    const effects = layer.effects.slice();
    const properties = { ...effect.properties, [prop.name]: propertyList[channel.propertyIndex]! };
    effects[channel.effectIndex] = { ...effect, propertyList, properties };
    nextLayer = { ...layer, effects };
  }
  const layers = project.layers.slice();
  layers[layerIndex] = nextLayer;
  return { ...project, layers };
}
