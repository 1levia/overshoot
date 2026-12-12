import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  colorAtop,
  colorLuma,
  colorToHex,
  colorToInt,
  mixColor,
  parseAmColor,
  premultiplyColor,
  SOLID_BLACK,
  SOLID_TRANSPARENT,
  SOLID_WHITE,
} from '../color.js';
import {
  fractionalTime,
  frameEndTimeFromFrameNumber,
  frameNumberFromStartTime,
  frameNumberFromTime,
  frameStartTimeFromFrameNumber,
  isLayerActiveAtTime,
  quantizeTime,
  roundToFrame,
  sceneTimeFromLocalTime,
  timeFromFrameNumber,
} from '../time.js';
import type { AmKeyable, AmLayer, AmProject } from '../types.js';
import { parseProject, parsePropertyValue } from './parseProject.js';
import { serializeProject } from './serializeProject.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const samplePath = path.resolve(__dirname, '../../../../samples/prstdap-1182.xml');
const hasSample = fs.existsSync(samplePath);

function stripRawValues<T>(obj: T): T {
  if (Array.isArray(obj)) {
    return obj.map((item) => stripRawValues(item)) as T;
  }
  if (obj !== null && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (k === 'rawValue') continue;
      out[k] = stripRawValues(v);
    }
    return out as T;
  }
  return obj;
}

function collectProjectStats(proj: AmProject): {
  keyframes: Array<{ t: number; easing?: string }>;
  effects: Array<{ id: string; hidden?: boolean; locallyApplied?: boolean }>;
} {
  const keyframes: Array<{ t: number; easing?: string }> = [];
  const effects: Array<{ id: string; hidden?: boolean; locallyApplied?: boolean }> = [];

  const collectKeyable = (k: AmKeyable<unknown> | undefined) => {
    if (!k) return;
    for (const kf of k.keyframes) {
      keyframes.push({ t: kf.t, easing: kf.easing });
    }
  };

  const visitLayers = (layers: AmLayer[]) => {
    for (const layer of layers) {
      collectKeyable(layer.transform.location);
      collectKeyable(layer.transform.pivot);
      collectKeyable(layer.transform.rotation);
      collectKeyable(layer.transform.scale);
      collectKeyable(layer.transform.skew);
      collectKeyable(layer.transform.opacity);
      collectKeyable(layer.transform.size);
      collectKeyable(layer.transform.orientation);
      collectKeyable(layer.transform.quat);
      collectKeyable(layer.fillColor);
      collectKeyable(layer.gain);
      collectKeyable(layer.speedMap);

      for (const eff of layer.effects) {
        effects.push({
          id: eff.id,
          hidden: eff.hidden,
          locallyApplied: eff.locallyApplied,
        });
        for (const prop of eff.propertyList) {
          for (const kf of prop.keyframes) {
            keyframes.push({ t: kf.t, easing: kf.easing });
          }
        }
      }

      for (const prop of Object.values(layer.shapeProperties)) {
        for (const kf of prop.keyframes) {
          keyframes.push({ t: kf.t, easing: kf.easing });
        }
      }

      for (const deco of layer.edgeDecorations) {
        collectKeyable(deco.size);
        collectKeyable(deco.color);
        collectKeyable(deco.alpha);
        collectKeyable(deco.offset);
      }

      if (layer.stroke) {
        collectKeyable(layer.stroke.size);
        collectKeyable(layer.stroke.color);
      }

      if (layer.camera) {
        collectKeyable(layer.camera.fov);
        collectKeyable(layer.camera.focusDistance);
        collectKeyable(layer.camera.focusDepthOfField);
        collectKeyable(layer.camera.focusBlurStrength);
        collectKeyable(layer.camera.fogColor);
        collectKeyable(layer.camera.fogNearZ);
        collectKeyable(layer.camera.fogFarZ);
      }

      if (layer.path) {
        for (const contour of layer.path.contours) {
          for (const knot of contour.knots) {
            collectKeyable(knot.p);
            collectKeyable(knot.curveIn);
            collectKeyable(knot.curveOut);
          }
        }
      }

      if (layer.nestedScene) {
        visitLayers(layer.nestedScene.layers);
      }
    }
  };

  visitLayers(proj.layers);
  return { keyframes, effects };
}

describe('color utilities', () => {
  it('defines canonical SOLID constants', () => {
    expect(SOLID_BLACK).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    expect(SOLID_WHITE).toEqual({ r: 1, g: 1, b: 1, a: 1 });
    expect(SOLID_TRANSPARENT).toEqual({ r: 0, g: 0, b: 0, a: 0 });
  });

  it('parses #AARRGGBB, #RRGGBB, and falls back safely', () => {
    expect(parseAmColor('#80ff0080')).toEqual({
      r: 1,
      g: 0,
      b: 0x80 / 255,
      a: 0x80 / 255,
    });
    expect(parseAmColor('#336699')).toEqual({
      r: 0x33 / 255,
      g: 0x66 / 255,
      b: 0x99 / 255,
      a: 1,
    });
    expect(parseAmColor('ff112233')).toEqual({
      r: 0x11 / 255,
      g: 0x22 / 255,
      b: 0x33 / 255,
      a: 1,
    });
    expect(parseAmColor(undefined)).toEqual(SOLID_BLACK);
    expect(parseAmColor('not-a-color', SOLID_WHITE)).toEqual(SOLID_WHITE);
    // Ensure fallback copy is not shared reference
    const parsed = parseAmColor(undefined, SOLID_WHITE);
    parsed.r = 0.25;
    expect(SOLID_WHITE.r).toBe(1);
  });

  it('packs colorToInt with AM truncation (not rounding) and formats colorToHex', () => {
    // 0.5 * 255 = 127.5 -> truncates to 127 (0x7f), NOT 128 (0x80)
    expect(colorToInt({ r: 0.5, g: 0.5, b: 0.5, a: 0.5 })).toBe(0x7f7f7f7f);
    expect(colorToHex({ r: 0.5, g: 0.5, b: 0.5, a: 0.5 })).toBe('#7f7f7f7f');
    expect(colorToInt(SOLID_WHITE)).toBe(0xffffffff);
    expect(colorToHex(SOLID_WHITE)).toBe('#ffffffff');
    expect(colorToInt(SOLID_TRANSPARENT)).toBe(0x00000000);
    expect(colorToHex(SOLID_TRANSPARENT)).toBe('#00000000');

    // Clamp out-of-range overshoot safely
    expect(colorToHex({ r: 1.5, g: -0.2, b: 1, a: 2 })).toBe('#ffff00ff');

    // Every 8-bit byte round-trips cleanly
    for (let i = 0; i <= 255; i++) {
      const hex = `#${i.toString(16).padStart(2, '0')}${i.toString(16).padStart(2, '0')}${(255 - i).toString(16).padStart(2, '0')}ff`;
      expect(colorToHex(parseAmColor(hex))).toBe(hex);
    }
  });

  it('computes premultiplyColor, colorAtop, colorLuma, and mixColor accurately', () => {
    expect(premultiplyColor({ r: 0.8, g: 0.4, b: 0.2, a: 0.5 })).toEqual({
      r: 0.4,
      g: 0.2,
      b: 0.1,
      a: 0.5,
    });

    // colorAtop: premultiply(src) + dst * (1 - src.a)
    const atop = colorAtop({ r: 1, g: 0, b: 0, a: 0.25 }, { r: 0, g: 0, b: 1, a: 1 });
    expect(atop.r).toBeCloseTo(0.25, 6);
    expect(atop.g).toBeCloseTo(0, 6);
    expect(atop.b).toBeCloseTo(0.75, 6);
    expect(atop.a).toBeCloseTo(1, 6);

    expect(colorLuma(SOLID_WHITE)).toBeCloseTo(1, 6);
    expect(colorLuma(SOLID_BLACK)).toBeCloseTo(0, 6);
    expect(colorLuma({ r: 1, g: 0, b: 0, a: 1 })).toBeCloseTo(0.2126, 6);
    expect(colorLuma({ r: 0, g: 1, b: 0, a: 1 })).toBeCloseTo(0.7152, 6);
    expect(colorLuma({ r: 0, g: 0, b: 1, a: 1 })).toBeCloseTo(0.0722, 6);

    expect(mixColor(SOLID_BLACK, SOLID_WHITE, 0.25)).toEqual({
      r: 0.25,
      g: 0.25,
      b: 0.25,
      a: 1,
    });
  });
});

describe('time utilities (TimeKt parity)', () => {
  it('computes exact frameNumberFromTime and frameNumberFromStartTime', () => {
    // 60 fps -> fphs = 6000
    expect(frameNumberFromTime(0, 6000)).toBe(0);
    expect(frameNumberFromTime(16, 6000)).toBe(0); // 96000 / 100000 -> 0
    expect(frameNumberFromTime(17, 6000)).toBe(1); // 102000 / 100000 -> 1
    expect(frameNumberFromTime(1000, 6000)).toBe(60);
    expect(frameNumberFromTime(-17, 6000)).toBe(-1);
    expect(frameNumberFromTime(-10, 6000)).toBe(0); // avoids -0

    // Round-half-away-from-zero
    expect(frameNumberFromStartTime(0, 6000)).toBe(0);
    expect(frameNumberFromStartTime(8, 6000)).toBe(0); // (48000+50000)/100000 = 0.98 -> 0
    expect(frameNumberFromStartTime(9, 6000)).toBe(1); // (54000+50000)/100000 = 1.04 -> 1
    expect(frameNumberFromStartTime(-8, 6000)).toBe(0); // (-48000-50000)/100000 = -0.98 -> 0
    expect(frameNumberFromStartTime(-9, 6000)).toBe(-1); // (-54000-50000)/100000 = -1.04 -> -1
  });

  it('computes exact timeFromFrameNumber, start/end boundaries, and roundToFrame', () => {
    // 60 fps (fphs = 6000)
    expect(timeFromFrameNumber(0, 6000)).toBe(8);
    expect(timeFromFrameNumber(1, 6000)).toBe(25);
    expect(timeFromFrameNumber(60, 6000)).toBe(1008);

    // 29.97 fps (fphs = 2997)
    expect(frameStartTimeFromFrameNumber(0, 2997)).toBe(0);
    expect(frameEndTimeFromFrameNumber(0, 2997)).toBe(32);
    expect(frameStartTimeFromFrameNumber(1, 2997)).toBe(33);
    expect(frameEndTimeFromFrameNumber(1, 2997)).toBe(65);
    expect(frameStartTimeFromFrameNumber(2, 2997)).toBe(66);

    // Contiguous frame intervals with zero gaps/overlaps
    for (let f = 0; f < 120; f++) {
      expect(frameEndTimeFromFrameNumber(f, 6000) + 1).toBe(
        frameStartTimeFromFrameNumber(f + 1, 6000),
      );
      expect(frameEndTimeFromFrameNumber(f, 2997) + 1).toBe(
        frameStartTimeFromFrameNumber(f + 1, 2997),
      );
    }

    // fphs <= 0 guarded safely with Math.max(1, fphs)
    expect(frameStartTimeFromFrameNumber(1, 0)).toBe(100000);

    expect(roundToFrame(16, 6000)).toBe(8);
    expect(roundToFrame(17, 6000)).toBe(25);
  });

  it('computes quantizeTime, fractionalTime, sceneTimeFromLocalTime, and isLayerActiveAtTime', () => {
    // quantizeTime: duration 2s, 4 steps/sec -> stepDuration = 0.25s
    // t = 0.1 -> tSec = 0.2 -> (0.2 + 0.125 - 0.2) / 2 = 0.0625
    expect(quantizeTime(0.1, 2, 4)).toBeCloseTo(0.0625, 6);
    // t = 0.2 -> tSec = 0.4 -> tSec % 0.25 = 0.15 -> (0.4 + 0.125 - 0.15) / 2 = 0.1875
    expect(quantizeTime(0.2, 2, 4)).toBeCloseTo(0.1875, 6);
    // Edge guards
    expect(quantizeTime(0.5, 0, 4)).toBe(0.5);
    expect(quantizeTime(0.5, 2, 0)).toBe(0.5);

    // fractionalTime
    expect(fractionalTime(1000, 3000, 2000)).toBe(0.5);
    expect(fractionalTime(1000, 3000, 500)).toBe(-0.25);
    expect(fractionalTime(1000, 3000, 4000)).toBe(1.5);
    expect(fractionalTime(1000, 1000, 1000)).toBe(0);

    // sceneTimeFromLocalTime
    expect(sceneTimeFromLocalTime(1000, 3000, 0.5)).toBe(2000);
    expect(sceneTimeFromLocalTime(1000, 1005, 0.5)).toBe(1002); // truncates 1002.5 -> 1002

    // isLayerActiveAtTime: half-open [startTime, endTime)
    expect(isLayerActiveAtTime(100, 500, 99)).toBe(false);
    expect(isLayerActiveAtTime(100, 500, 100)).toBe(true);
    expect(isLayerActiveAtTime(100, 500, 499)).toBe(true);
    expect(isLayerActiveAtTime(100, 500, 500)).toBe(false);
    expect(isLayerActiveAtTime(100, 100, 100)).toBe(false);
  });
});

describe('parsePropertyValue', () => {
  it('parses all AM property types accurately', () => {
    expect(parsePropertyValue('float', '3.14')).toBeCloseTo(3.14, 6);
    expect(parsePropertyValue('int', '42')).toBe(42);
    expect(parsePropertyValue('bool', 'true')).toBe(true);
    expect(parsePropertyValue('bool', 'false')).toBe(false);
    expect(parsePropertyValue('color', '#80112233')).toEqual(parseAmColor('#80112233'));
    expect(parsePropertyValue('vec2', '10.5,-20.25')).toEqual({ x: 10.5, y: -20.25 });
    expect(parsePropertyValue('vec3', '1,2,3')).toEqual({ x: 1, y: 2, z: 3 });
    expect(parsePropertyValue('vec4', '1,2,3,4')).toEqual({ x: 1, y: 2, z: 3, w: 4 });
    // Quaternion order is x,y,z,w per QuaternionKt
    expect(parsePropertyValue('quat', '0.1,0.2,0.3,0.9')).toEqual({
      x: 0.1,
      y: 0.2,
      z: 0.3,
      w: 0.9,
    });
    expect(parsePropertyValue('quat', 'bad')).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(parsePropertyValue('string', 'hello')).toBe('hello');
    expect(parsePropertyValue('uri', 'content://media/1')).toBe('content://media/1');
  });
});

describe('parseProject & serializeProject (synthetic scenes)', () => {
  it('throws on XML missing root <scene>', () => {
    expect(() => parseProject('<notScene />')).toThrow(/missing root <scene>/i);
  });

  it('applies AM defaults when scene attributes are omitted', () => {
    const proj = parseProject('<scene><shape id="1" startTime="0" endTime="2500" /></scene>');
    expect(proj.scene.width).toBe(1280);
    expect(proj.scene.height).toBe(720);
    expect(proj.scene.fps).toBe(30);
    expect(proj.scene.fphs).toBe(3000);
    expect(proj.scene.totalTime).toBe(2500);
    expect(proj.scene.bgcolor).toBe('#ffd8d8d8');
    expect(proj.layers[0]?.fillType).toBe('color');
    expect(proj.layers[0]?.transform.hasExplicitLocation).toBe(false);
  });

  it('parses all layer types, keyable subtags, paths, edge decorations, cameras, drawings, nested scenes, and round-trips losslessly', () => {
    const xml = `<?xml version='1.0' encoding='UTF-8' ?>
<scene title="Full Test &amp; Check" width="1080" height="1920" exportWidth="1080" exportHeight="1920" precompose="fixedResolution" bgcolor="#ff112233" totalTime="5000" fps="29.97" amver="1028425" ffver="108" am="com.alightcreative.motion/5.0" amplatform="android" retime="loop-stretch" retimeIn="100" retimeOut="4500" retimeAdaptFPS="true" modifiedTime="123456">
  <media uri="content://media/video/1" filename="clip.mp4" title="Clip" type="video/mp4" duration="5000000" size="999" fps="29.97" sig="ABCDEF" orientation="90" width="1920" height="1080" />
  <bookmark t="500" />
  <bookmark t="2500" />
  <audio id="10" startTime="0" endTime="5000" src="content://media/video/1" inTime="100" outTime="4900" loop="true">
    <gain>
      <kf t="0" v="0.5" />
      <kf t="1" v="1.0" e="cubicBezier 0.42 0.0 0.58 1.0" />
    </gain>
    <speedMap>
      <kf t="0" v="1.0" />
      <kf t="0.5" v="2.0" e="cubicBezier 0.25 0.1 0.25 1.0" />
    </speedMap>
  </audio>
  <shape id="20" label="LiveRect" startTime="0" endTime="4000" fillType="gradient" blending="multiply" mediaFillMode="fill" s=".rect" tag="+red">
    <transform orientation="15" size="1.5">
      <location>
        <kf t="1.25" v="600,1000,10" e="cubicBezier 0.32 -0.6 0.73 -0.35" s="auto" />
        <kf t="-0.5" v="400,800,-10" e="reverse elastic 0.375 1.0 0.0 1.0" s="auto" />
        <kf t="0.5" v="540,960,0" s="auto" />
      </location>
      <pivot value="12,-18" />
      <scale value="2,0.75" />
      <skew value="0.1,-0.2" />
      <rotation value="45" />
      <opacity value="0.8" />
      <quat value="0,0,0.707107,0.707107" />
    </transform>
    <fillColor value="#ffaa5500" />
    <gradient type="radial" startColor="#ffff0000" endColor="#ff0000ff" start="0.2,0.3" end="0.8,0.9" />
    <effect id="com.alightcreative.effects.custom" hidden="true" locallyApplied="true">
      <property name="amount" type="float">
        <animator type="random" freq="2" />
        <kf t="0" v="0" />
        <kf t="1" v="100" e="step 0.25 0.0" />
      </property>
      <property name="labelText" type="string">Hello &lt;AM&gt; World</property>
      <property name="texUri" type="uri" value="am:12345.png" />
      <property name="vec4p" type="vec4" value="1,2,3,4" />
    </effect>
    <border direction="outside">
      <color value="#ff00ff00" />
      <size value="8" />
    </border>
    <shadow direction="outside" enabled="false">
      <color value="#80000000" />
      <opacity value="0.6" />
      <size value="12" />
      <offset value="4,6" />
    </shadow>
    <glow direction="centered">
      <color value="#ffffff00" />
      <opacity value="0.75" />
      <size value="10" />
    </glow>
    <path-stroke direction="centered" cap="square" join="miter" start="t-line" end="teardrop-filled" end-size="2.25">
      <color value="#ff00ffff" />
      <size value="6" />
    </path-stroke>
    <property name="size" type="vec2" value="200,300" />
  </shape>
  <shape id="21" label="SvgPath" startTime="0" endTime="2000" fillType="color">
    <location value="100,200,0" />
    <path d="M 0 0 L 100 0 L 100 100 Z" />
  </shape>
  <shape id="22" label="MultiContourPath" startTime="0" endTime="2000" fillType="color">
    <path>
      <contour closed="true">
        <knot>
          <in value="-10,0" />
          <p value="0,0" />
          <out value="10,0" />
        </knot>
        <knot>
          <p value="100,100" />
        </knot>
      </contour>
      <contour closed="true" exclude="true">
        <knot>
          <p value="20,20" />
        </knot>
        <knot>
          <p value="40,40" />
        </knot>
      </contour>
    </path>
  </shape>
  <drawing id="30" startTime="0" endTime="3000">
    <transform>
      <location value="540,960,0" />
    </transform>
    <stroke color="#ffff00ff" width="12" type="brush" points="0,0,0.5;10,20,0.9;30,40,1" />
    <stroke color="#ff000000" width="20" type="eraser" points="5,5,1;15,15,1" />
  </drawing>
  <text id="40" startTime="100" endTime="4000" size="24" font="googlefonts?name=Inter&amp;weight=700" wrapWidth="600" align="right">
    <transform>
      <location value="540,400,0" />
    </transform>
    <content>Line 1 &amp; more
Line 2 &lt;ok&gt;</content>
  </text>
  <camera id="50" startTime="0" endTime="5000" type="orthographic">
    <transform>
      <location value="540,960,-1000" />
    </transform>
    <fov value="45" />
    <focus-blur enabled="true">
      <strength value="0.8" />
      <depth-of-field value="150" />
      <distance value="750" />
    </focus-blur>
    <fog enabled="true">
      <color value="#ff223344" />
      <near-z value="50" />
      <far-z value="900" />
    </fog>
  </camera>
  <nullobj id="60" parent="50" startTime="0" endTime="5000" locked="true" clippingMask="true">
    <transform>
      <location value="10,20,30" />
    </transform>
  </nullobj>
  <image id="70" startTime="0" endTime="1000" src="content://img/1" />
  <video id="80" startTime="0" endTime="1000" src="content://vid/1" />
  <embedScene id="90" startTime="0" endTime="5000" speed="1.25" link="00000000-0000-0000-0000-000000000001">
    <transform>
      <location value="540,960,0" />
    </transform>
    <property name="customTitle" type="string">Override</property>
    <scene title="Nested" width="540" height="960" fps="60" totalTime="2000" bgcolor="#00000000" retime="off">
      <shape id="91" startTime="0" endTime="2000" s=".circle" />
    </scene>
  </embedScene>
</scene>`;

    const proj = parseProject(xml);

    // Scene metadata
    expect(proj.scene.title).toBe('Full Test & Check');
    expect(proj.scene.fps).toBe(29.97);
    expect(proj.scene.fphs).toBe(2997);
    expect(proj.scene.bgcolor).toBe('#ff112233');
    expect(proj.scene.retime).toBe('loop-stretch');
    expect(proj.scene.retimeInMark).toBe(100);
    expect(proj.scene.retimeOutMark).toBe(4500);
    expect(proj.scene.retimeAdaptFPS).toBe(true);
    expect(proj.scene.ffver).toBe(108);
    expect(proj.scene.extraAttrs?.modifiedTime).toBe('123456');

    // Exact layer order preserved
    expect(proj.layers.map((l) => `${l.tag}:${l.id}`)).toEqual([
      'audio:10',
      'shape:20',
      'shape:21',
      'shape:22',
      'drawing:30',
      'text:40',
      'camera:50',
      'nullobj:60',
      'image:70',
      'video:80',
      'embedScene:90',
    ]);

    // Audio
    const audio = proj.layers[0]!;
    expect(audio.fillType).toBeUndefined();
    expect(audio.loop).toBe(true);
    expect(audio.gain?.keyed).toBe(true);
    expect(audio.gain?.keyframes).toHaveLength(2);
    expect(audio.speedMap?.keyframes).toHaveLength(2);

    // Shape 20: transform, unsorted out-of-range keyframes, easing, animator, gradient, effects, decorations, stroke
    const shape = proj.layers[1]!;
    expect(shape.shapeType).toBe('.rect');
    expect(shape.blending).toBe('multiply');
    expect(shape.transform.hasExplicitLocation).toBe(true);
    expect(shape.transform.location.keyed).toBe(true);
    expect(shape.transform.location.smoothing).toBe('auto');
    expect(shape.transform.location.keyframes.map((k) => k.t)).toEqual([1.25, -0.5, 0.5]);
    expect(shape.transform.location.keyframes[0]?.easing).toBe('cubicBezier 0.32 -0.6 0.73 -0.35');
    expect(shape.transform.location.keyframes[1]?.easing).toBe('reverse elastic 0.375 1.0 0.0 1.0');
    expect(shape.transform.orientation.value).toBe(15);
    expect(shape.transform.size.value).toBe(1.5);
    expect(shape.transform.pivot.value).toEqual({ x: 12, y: -18 });
    expect(shape.transform.skew.value).toEqual({ x: 0.1, y: -0.2 });
    expect(shape.transform.quat?.value).toEqual({ x: 0, y: 0, z: 0.707107, w: 0.707107 });
    expect(shape.fillGradient?.type).toBe('radial');
    expect(shape.effects[0]?.hidden).toBe(true);
    expect(shape.effects[0]?.locallyApplied).toBe(true);
    expect(shape.effects[0]?.properties.amount?.animators).toEqual([
      { type: 'random', params: { freq: '2' } },
    ]);
    expect(shape.effects[0]?.properties.labelText?.value).toBe('Hello <AM> World');
    expect(shape.effects[0]?.properties.texUri?.rawType).toBe('uri');
    expect(shape.effects[0]?.properties.texUri?.value).toBe('am:12345.png');
    expect(shape.edgeDecorations).toHaveLength(3);
    expect(shape.edgeDecorations[0]?.kind).toBe('border');
    expect(shape.edgeDecorations[1]?.kind).toBe('shadow');
    expect(shape.edgeDecorations[1]?.enabled).toBe(false);
    expect(shape.edgeDecorations[1]?.offset.value).toEqual({ x: 4, y: 6 });
    expect(shape.edgeDecorations[2]?.kind).toBe('glow');
    expect(shape.stroke?.cap).toBe('square');
    expect(shape.stroke?.join).toBe('miter');
    expect(shape.stroke?.startStyle).toBe('tline');
    expect(shape.stroke?.endStyle).toBe('filledTeardrop');
    expect(shape.stroke?.endSize).toBe(2.25);
    expect(shape.shapeProperties.size?.value).toEqual({ x: 200, y: 300 });

    // Shape 21: direct <location> outside <transform> + SVG path
    const svgShape = proj.layers[2]!;
    expect(svgShape.transform.hasExplicitLocation).toBe(true);
    expect(svgShape.transform.location.value).toEqual({ x: 100, y: 200, z: 0 });
    expect(svgShape.path?.svgPath).toBe('M 0 0 L 100 0 L 100 100 Z');

    // Shape 22: multi-contour path with exclude
    const multiPath = proj.layers[3]!;
    expect(multiPath.path?.contours).toHaveLength(2);
    expect(multiPath.path?.contours[0]?.knots[0]?.curveIn?.value).toEqual({ x: -10, y: 0 });
    expect(multiPath.path?.contours[0]?.knots[0]?.curveOut?.value).toEqual({ x: 10, y: 0 });
    expect(multiPath.path?.contours[1]?.exclude).toBe(true);

    // Drawing 30
    const drawing = proj.layers[4]!;
    expect(drawing.fillType).toBe('intrinsic');
    expect(drawing.drawingStrokes).toHaveLength(2);
    expect(drawing.drawingStrokes?.[0]?.brushType).toBe('brush');
    expect(drawing.drawingStrokes?.[0]?.points).toEqual([
      { x: 0, y: 0, pressure: 0.5 },
      { x: 10, y: 20, pressure: 0.9 },
      { x: 30, y: 40, pressure: 1 },
    ]);

    // Text 40
    const text = proj.layers[5]!;
    expect(text.fillType).toBe('color');
    expect(text.text).toEqual({
      content: 'Line 1 & more\nLine 2 <ok>',
      fontSize: 24,
      font: 'googlefonts?name=Inter&weight=700',
      wrapWidth: 600,
      align: 'right',
    });

    // Camera 50
    const cam = proj.layers[6]!;
    expect(cam.camera?.type).toBe('orthographic');
    expect(cam.camera?.fov.value).toBe(45);
    expect(cam.camera?.focusBlurEnabled).toBe(true);
    expect(cam.camera?.focusDistance.value).toBe(750);
    expect(cam.camera?.fogEnabled).toBe(true);
    expect(cam.camera?.fogNearZ.value).toBe(50);
    expect(cam.camera?.fogFarZ.value).toBe(900);

    // NullObj 60
    const nullObj = proj.layers[7]!;
    expect(nullObj.parent).toBe('50');
    expect(nullObj.locked).toBe(true);
    expect(nullObj.clippingMask).toBe(true);

    // Image 70 & Video 80
    expect(proj.layers[8]?.fillType).toBe('media');
    expect(proj.layers[9]?.fillType).toBe('media');

    // EmbedScene 90
    const embed = proj.layers[10]!;
    expect(embed.fillType).toBe('intrinsic');
    expect(embed.nestedSceneSpeedFactor).toBe(1.25);
    expect(embed.shapeProperties.customTitle?.value).toBe('Override');
    expect(embed.nestedScene?.scene.title).toBe('Nested');
    expect(embed.nestedScene?.layers[0]?.shapeType).toBe('.circle');

    // Round-trip: parseProject(serializeProject(proj)) must match semantically!
    const serialized = serializeProject(proj);
    const reparsed = parseProject(serialized);
    expect(stripRawValues(reparsed)).toEqual(stripRawValues(proj));
  });

  it('handles keyframed path knots, contour SVG d strings, gradient stops, direct transform children, and whitespace text content', () => {
    const xml = `<?xml version='1.0' encoding='UTF-8' ?>
<scene title="EdgeCases" width="720" height="1280" fps="60" totalTime="1000" bgcolor="#ff000000">
  <shape id="1" startTime="0" endTime="1000" fillType="gradient">
    <location value="10,20,30" />
    <scale value="2,3" />
    <rotation value="90" />
    <opacity value="0.5" />
    <gradient type="sweep" startColor="#ffff0000" endColor="#ff00ff00" start="0.5,0.5" end="1,0.5">
      <stop offset="0" color="#ffff0000" />
      <stop offset="0.5" color="#ffffff00" />
      <stop offset="1" color="#ff00ff00" />
    </gradient>
    <path closed="true">
      <knot>
        <p>
          <kf t="0" v="0,0" />
          <kf t="1" v="50,25" e="cubicBezier 0.42 0 0.58 1" />
        </p>
        <out value="20,0" />
      </knot>
      <knot>
        <in value="-20,0" />
        <p value="100,0" />
      </knot>
    </path>
    <effect id="com.alightcreative.effects.colorize">
      <property name="tint" type="color">
        <kf t="0" v="#ffff0000" />
        <kf t="1" v="#ff0000ff" />
      </property>
    </effect>
  </shape>
  <shape id="2" startTime="0" endTime="1000" fillType="color">
    <path>
      <contour d="M 0 0 C 10 0 20 10 30 30 L 0 30 Z" exclude="true" />
    </path>
  </shape>
  <text id="3" startTime="0" endTime="1000" size="18" wrapWidth="400" align="center">
    <content>  12345  </content>
  </text>
</scene>`;

    const proj = parseProject(xml);
    const s1 = proj.layers[0]!;
    expect(s1.transform.hasExplicitLocation).toBe(true);
    expect(s1.transform.location.value).toEqual({ x: 10, y: 20, z: 30 });
    expect(s1.transform.scale.value).toEqual({ x: 2, y: 3 });
    expect(s1.transform.rotation.value).toBe(90);
    expect(s1.transform.opacity.value).toBe(0.5);
    expect(s1.fillGradient?.type).toBe('sweep');
    expect(s1.fillGradient?.stops).toHaveLength(3);
    expect(s1.path?.contours).toHaveLength(1);
    expect(s1.path?.contours[0]?.closed).toBe(true);
    expect(s1.path?.contours[0]?.knots[0]?.p.keyed).toBe(true);
    expect(s1.path?.contours[0]?.knots[0]?.p.keyframes).toHaveLength(2);
    expect(s1.effects[0]?.properties.tint?.keyed).toBe(true);
    expect(s1.effects[0]?.properties.tint?.keyframes).toHaveLength(2);

    // SVG <contour d="..."> converted into relative-handle knots
    const s2 = proj.layers[1]!;
    expect(s2.path?.contours).toHaveLength(1);
    expect(s2.path?.contours[0]?.closed).toBe(true);
    expect(s2.path?.contours[0]?.exclude).toBe(true);
    expect(s2.path?.contours[0]?.knots[0]?.p.value).toEqual({ x: 0, y: 0 });
    expect(s2.path?.contours[0]?.knots[0]?.curveOut?.value).toEqual({ x: 10, y: 0 });
    expect(s2.path?.contours[0]?.knots[1]?.p.value).toEqual({ x: 30, y: 30 });
    expect(s2.path?.contours[0]?.knots[1]?.curveIn?.value).toEqual({ x: -10, y: -20 });

    // Whitespace & numeric content preserved without trimming or number coercion
    const t3 = proj.layers[2]!;
    expect(t3.text?.content).toBe('  12345  ');

    // Round-trip
    const reparsed = parseProject(serializeProject(proj));
    expect(stripRawValues(reparsed)).toEqual(stripRawValues(proj));
  });
});

describe.skipIf(!hasSample)('sample project prstdap-1182.xml deep validation & round-trip', () => {
  it('parses all layers, media, bookmarks, keyframes, effects, easings, and nested embedScene accurately', () => {
    const xml = fs.readFileSync(samplePath, 'utf-8');
    const proj = parseProject(xml);

    expect(proj.scene.title).toBe('𝙋𝙧𝙨𝙩𝙙𝙖𝙥 || 1182');
    expect(proj.scene.width).toBe(1080);
    expect(proj.scene.height).toBe(1920);
    expect(proj.scene.fps).toBe(60);
    expect(proj.scene.fphs).toBe(6000);
    expect(proj.scene.totalTime).toBe(17199);
    expect(proj.scene.bgcolor).toBe('#ff000000');
    expect(proj.scene.bgcolorRgba).toEqual(SOLID_BLACK);
    expect(proj.scene.ffver).toBe(106);
    expect(proj.scene.precompose).toBe('dynamicResolution');
    expect(proj.scene.retime).toBe('freeze');
    expect(proj.scene.retimeAdaptFPS).toBe(false);

    expect(proj.media).toHaveLength(7);
    expect(proj.media[0]?.fps).toBe(0.6);
    expect(proj.bookmarks).toHaveLength(24);
    expect(proj.layers).toHaveLength(38);
    expect(proj.layers[0]?.tag).toBe('audio');
    expect(proj.layers[37]?.tag).toBe('embedScene');

    const stats = collectProjectStats(proj);
    expect(stats.keyframes.length).toBeGreaterThanOrEqual(629);
    expect(stats.effects.length).toBeGreaterThanOrEqual(154);

    const uniqueEffectIds = new Set(stats.effects.map((e) => e.id));
    expect(uniqueEffectIds.size).toBe(23);

    // Out-of-range keyframes (t < 0 or t > 1) preserved without clamping/dropping
    const outOfRangeKfs = stats.keyframes.filter((kf) => kf.t < 0 || kf.t > 1);
    expect(outOfRangeKfs.length).toBeGreaterThan(300);

    // Unsorted keyframes preserved in original document order (layer index 1 scale)
    const layer1ScaleKfs = proj.layers[1]!.transform.scale.keyframes;
    expect(layer1ScaleKfs.map((k) => k.t)).toEqual([0.998987, 0.697303, 0.859729]);

    // Reverse elastic and overshoot cubicBezier strings preserved verbatim
    const reverseElasticKfs = stats.keyframes.filter((kf) =>
      kf.easing?.startsWith('reverse elastic'),
    );
    expect(reverseElasticKfs.length).toBe(1);
    expect(reverseElasticKfs[0]?.easing).toBe('reverse elastic 0.3759995 1.0 0.0 1.0');

    const overshootCubicKfs = stats.keyframes.filter((kf) => {
      if (!kf.easing?.startsWith('cubicBezier')) return false;
      const nums = kf.easing.split(/\s+/).slice(1).map(Number);
      return nums.some((n) => n < 0 || n > 1);
    });
    expect(overshootCubicKfs.length).toBe(50);

    // Hidden effect preserved
    expect(stats.effects.some((e) => e.id === 'com.alightcreative.effects.tile' && e.hidden)).toBe(
      true,
    );

    // Shape properties on .rect
    expect(proj.layers[1]?.shapeProperties.size?.value).toEqual({ x: 540, y: 960 });

    // Nested embedScene with text and shadow
    const embedLayer = proj.layers[37]!;
    expect(embedLayer.nestedScene).toBeDefined();
    expect(embedLayer.nestedScene?.scene.retime).toBe('off');
    expect(embedLayer.nestedScene?.scene.bgcolor).toBe('#00000000');
    expect(embedLayer.nestedScene?.layers).toHaveLength(1);
    const textLayer = embedLayer.nestedScene!.layers[0]!;
    expect(textLayer.tag).toBe('text');
    expect(textLayer.text?.font).toBe('googlefonts?name=Lato&weight=900');
    expect(textLayer.text?.wrapWidth).toBe(864);
    expect(textLayer.text?.align).toBe('center');
    expect(textLayer.text?.content).toContain('https://linktr.ee/prstdap');
    expect(textLayer.edgeDecorations).toHaveLength(1);
    expect(textLayer.edgeDecorations[0]?.kind).toBe('shadow');
    expect(textLayer.edgeDecorations[0]?.direction).toBe('outside');
    expect(textLayer.edgeDecorations[0]?.size.value).toBe(15);
  });

  it('round-trips prstdap-1182.xml cleanly through serializeProject -> parseProject', () => {
    const xml = fs.readFileSync(samplePath, 'utf-8');
    const original = parseProject(xml);
    const serialized = serializeProject(original);
    const reparsed = parseProject(serialized);

    expect(stripRawValues(reparsed)).toEqual(stripRawValues(original));
  });
});
