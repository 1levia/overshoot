import { describe, expect, it } from 'vitest';
import { addLayer, createBlankProject, parseProject, serializeProject, type AmLayer, type AmProperty } from '@web-motion/am-core';
import { editTimelineKeyframe, layerKeyframeTracks, nudgedKeyTime } from './timelineKeyframes.js';

function fixture(locked = false) {
  const { project } = addLayer(createBlankProject({ fps: 120, totalTime: 2000 }), 'rect', 100);
  const rect = project.layers[0]!;
  const amount: AmProperty = {
    name: 'amount', type: 'float', rawType: 'float', keyed: true, value: 5,
    keyframes: [{ t: 0.5, value: 5 }, { t: 1, value: 9 }],
  };
  const layer: AmLayer = {
    ...rect, locked, startTime: 100, endTime: 1100,
    transform: {
      ...rect.transform,
      rotation: { keyed: true, value: 90, keyframes: [
        { t: 0.9, value: 90 }, { t: 0.5, value: 4, easing: 'step 0.25 0', rawValue: '4' }, { t: 0.51, value: 6 },
      ] },
    },
    effects: [{ id: 'fx.demo', propertyList: [amount], properties: { amount } }],
  };
  const scene = { ...project, layers: [layer] };
  const { channels, markers } = layerKeyframeTracks(layer, scene.scene.totalTime);
  return { scene, layer, markers, rotation: channels.find(ch => ch.id === 'rotation')!,
    effect: channels.find(ch => ch.kind === 'effect')!, fill: channels.find(ch => ch.kind === 'fill')! };
}

describe('timeline property keyframes', () => {
  it('keeps adjacent keys 10 ms apart selectable and groups only simultaneous keys in the clip summary', () => {
    const { markers } = fixture();
    expect(markers.map(m => [m.sceneTimeMs, m.count])).toEqual([[600, 2], [610, 1], [1000, 1], [1100, 1]]);
  });

  it('retimes the original index in an unsorted property without moving the clip, losing easing, or moving another channel', () => {
    const { scene, layer, rotation } = fixture();
    const next = editTimelineKeyframe(scene, layer, rotation, { kind: 'move', index: 1, timeMs: 375 });
    const edited = next.layers[0]!;
    expect([edited.startTime, edited.endTime]).toEqual([100, 1100]);
    expect(edited.transform.rotation.keyframes[1]).toEqual({ t: 0.275, value: 4, easing: 'step 0.25 0', rawValue: '4' });
    expect(edited.effects).toBe(layer.effects);
    expect(layer.transform.rotation.keyframes[1]!.t).toBe(0.5);
    // A pending pointer-up from before undo/another edit cannot write to the new layer.
    expect(editTimelineKeyframe(next, layer, rotation, { kind: 'remove', index: 1 })).toBe(next);
  });

  it('nudges at fractional FPS without crossing another key or leaving the visible part of the clip', () => {
    const { scene, layer, rotation } = fixture();
    expect(nudgedKeyTime(layer, rotation, 1, -1, 2997, 2000)).toBeCloseTo(600 - 100_000 / 2997, 9);
    expect(nudgedKeyTime(layer, rotation, 1, 10, 12000, 2000)).toBeCloseTo(600 + 1000 / 120, 9);
    expect(nudgedKeyTime(layer, rotation, 1, 1, 3000, 2000)).toBe(600);
    expect(nudgedKeyTime(layer, rotation, 1, -100, 3000, 2000)).toBe(100);
    expect(nudgedKeyTime(layer, rotation, 2, 100, 3000, 700)).toBe(700);
    for (const timeMs of [99, 610, 620, 1101]) {
      expect(editTimelineKeyframe(scene, layer, rotation, { kind: 'move', index: 1, timeMs })).toBe(scene);
    }
  });

  it('adds an interpolated effect key at the playhead, keeping the renderer lookup and XML export in sync', () => {
    const { scene, layer, effect } = fixture();
    const next = editTimelineKeyframe(scene, layer, effect, { kind: 'add', timeMs: 850 });
    const fx = next.layers[0]!.effects[0]!;
    expect(fx.properties.amount).toBe(fx.propertyList[0]);
    const exported = parseProject(serializeProject(next));
    expect(exported.layers[0]!.effects[0]!.properties.amount!.keyframes[1]).toMatchObject({ t: 0.75, value: 7 });
    expect(editTimelineKeyframe(scene, layer, effect, { kind: 'add', timeMs: 600 })).toBe(scene);
  });

  it('removes the last fill key without changing the static color or keyframing other properties', () => {
    const { scene, layer, fill } = fixture();
    const keyed = editTimelineKeyframe(scene, layer, fill, { kind: 'add', timeMs: 400 });
    const keyedLayer = keyed.layers[0]!;
    const channel = layerKeyframeTracks(keyedLayer, 2000).channels.find(ch => ch.kind === 'fill')!;
    expect(keyedLayer.fillColor?.keyframes[0]?.t).toBe(0.3);
    const restored = editTimelineKeyframe(keyed, keyedLayer, channel, { kind: 'remove', index: 0 });
    expect(restored.layers[0]!.fillColor).toEqual(layer.fillColor);
    expect(restored.layers[0]!.transform).toBe(layer.transform);
  });

  it('allows locked-layer markers to be viewed but not added, moved or deleted', () => {
    const { scene, layer, rotation, markers } = fixture(true);
    expect(markers[0]!.sceneTimeMs).toBe(600);
    expect(editTimelineKeyframe(scene, layer, rotation, { kind: 'add', timeMs: 500 })).toBe(scene);
    expect(editTimelineKeyframe(scene, layer, rotation, { kind: 'move', index: 1, timeMs: 500 })).toBe(scene);
    expect(editTimelineKeyframe(scene, layer, rotation, { kind: 'remove', index: 1 })).toBe(scene);
  });
});
