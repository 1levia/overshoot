import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseProject } from './parseProject.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const samplePath = path.resolve(__dirname, '../../../samples/prstdap-1182.xml');
const hasSample = fs.existsSync(samplePath);

describe('parseProject', () => {
  it('parses minimal synthetic Alight Motion scene and preserves layer order', () => {
    const xml = `<?xml version='1.0' encoding='UTF-8' ?>
<scene title="Demo" width="1080" height="1920" fps="60" totalTime="5000" bgcolor="#ff112233">
  <media uri="content://media/1" type="image/png" width="1080" height="1920" />
  <bookmark t="1000" />
  <audio id="1" startTime="0" endTime="5000" src="content://media/1" />
  <shape id="2" label="Bottom" startTime="0" endTime="2000" fillType="color" s=".rect" />
  <text id="3" label="Top" startTime="500" endTime="4000" fillType="color" />
</scene>`;

    const proj = parseProject(xml);
    expect(proj.scene.title).toBe('Demo');
    expect(proj.scene.width).toBe(1080);
    expect(proj.scene.height).toBe(1920);
    expect(proj.scene.fps).toBe(60);
    expect(proj.scene.totalTime).toBe(5000);
    expect(proj.scene.bgcolor).toBe('#ff112233');
    expect(proj.media).toHaveLength(1);
    expect(proj.bookmarks).toEqual([1000]);
    expect(proj.layers.map((l) => `${l.tag}:${l.id}`)).toEqual(['audio:1', 'shape:2', 'text:3']);
  });

  it.skipIf(!hasSample)('parses sample project prstdap-1182.xml accurately', () => {
    const xml = fs.readFileSync(samplePath, 'utf-8');
    const proj = parseProject(xml);

    expect(proj.scene.width).toBe(1080);
    expect(proj.scene.height).toBe(1920);
    expect(proj.scene.fps).toBe(60);
    expect(proj.scene.totalTime).toBe(17199);
    expect(proj.scene.bgcolor).toBe('#ff000000');
    expect(proj.media).toHaveLength(7);
    expect(proj.bookmarks).toHaveLength(24);
    expect(proj.layers).toHaveLength(38);
    expect(proj.layers[0]?.tag).toBe('audio');
    expect(proj.layers[37]?.tag).toBe('embedScene');
  });
});
