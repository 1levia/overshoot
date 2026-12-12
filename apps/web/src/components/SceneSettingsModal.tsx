import { useEffect, useState, type FormEvent } from 'react';
import {
  colorToHex,
  parseAmColor,
  SOLID_BLACK,
  type AmProject,
  type SolidColor,
} from '@web-motion/am-core';
import type { SceneSettingsPatch } from '../editorTypes';
import '../editor-inspector.css';

export interface SceneSettingsModalProps {
  open: boolean;
  project: AmProject | null;
  onApply: (patch: SceneSettingsPatch) => void;
  onClose: () => void;
}

interface AspectPreset {
  id: string;
  ratio: string;
  width: number;
  height: number;
}

const ASPECT_PRESETS: readonly AspectPreset[] = [
  { id: '9:16', ratio: '9:16', width: 1080, height: 1920 },
  { id: '16:9', ratio: '16:9', width: 1920, height: 1080 },
  { id: '1:1', ratio: '1:1', width: 1080, height: 1080 },
  { id: '4:5', ratio: '4:5', width: 1080, height: 1350 },
];

const FPS_PRESETS = [24, 30, 60] as const;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n * 255)));
}

function solidColorToRgbHex(c: SolidColor): string {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `#${toHex(c.r)}${toHex(c.g)}${toHex(c.b)}`;
}

function solidColorToCss(c: SolidColor): string {
  return `rgba(${clampByte(c.r)}, ${clampByte(c.g)}, ${clampByte(c.b)}, ${clamp(c.a, 0, 1).toFixed(3)})`;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

export function SceneSettingsModal({
  open,
  project,
  onApply,
  onClose,
}: SceneSettingsModalProps) {
  const [title, setTitle] = useState('Untitled Project');
  const [width, setWidth] = useState(1080);
  const [height, setHeight] = useState(1920);
  const [fps, setFps] = useState(60);
  const [totalTimeMs, setTotalTimeMs] = useState(5000);
  const [bgColor, setBgColor] = useState<SolidColor>({ ...SOLID_BLACK });
  const [hexDraft, setHexDraft] = useState('#ff000000');

  useEffect(() => {
    if (!open || !project) return;
    const s = project.scene;
    setTitle(s.title || 'Untitled Project');
    setWidth(s.width || 1080);
    setHeight(s.height || 1920);
    setFps(s.fps || 60);
    setTotalTimeMs(s.totalTime || 5000);
    const parsedBg = parseAmColor(s.bgcolor, s.bgcolorRgba ?? SOLID_BLACK);
    setBgColor(parsedBg);
    setHexDraft(colorToHex(parsedBg));
  }, [open, project]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !project) return null;

  const safeW = Number.isFinite(width) && width >= 16 ? Math.round(width) : 1080;
  const safeH = Number.isFinite(height) && height >= 16 ? Math.round(height) : 1920;
  const safeFps = Number.isFinite(fps) && fps >= 1 ? Math.round(fps) : 60;
  const safeDurationMs = Number.isFinite(totalTimeMs) && totalTimeMs >= 100 ? Math.round(totalTimeMs) : 100;
  const ratioDiv = gcd(safeW, safeH);
  const totalFrames = Math.max(1, Math.round((safeDurationMs / 1000) * safeFps));

  const updateBgColor = (next: SolidColor) => {
    setBgColor(next);
    setHexDraft(colorToHex(next));
  };

  const handleHexInputChange = (raw: string) => {
    setHexDraft(raw);
    const cleaned = raw.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(cleaned) || /^[0-9a-fA-F]{8}$/.test(cleaned)) {
      setBgColor(parseAmColor(raw, bgColor));
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onApply({
      title: title.trim() || 'Untitled Project',
      width: clamp(safeW, 16, 7680),
      height: clamp(safeH, 16, 7680),
      fps: clamp(safeFps, 1, 240),
      totalTime: Math.max(100, safeDurationMs),
      bgcolor: colorToHex(bgColor),
    });
    onClose();
  };

  return (
    <div
      className="wm-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Scene Settings"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form className="wm-modal wme-scene-modal" onSubmit={handleSubmit}>
        <div className="wm-modal-header">
          <div className="wm-modal-title-group">
            <h3>Scene Settings</h3>
            <span className="wm-modal-sub wm-mono">
              {safeW}×{safeH} ({safeW / ratioDiv}:{safeH / ratioDiv}) · {safeFps} fps · {totalFrames} frames
            </span>
          </div>
          <button
            type="button"
            className="wm-icon-btn"
            onClick={onClose}
            aria-label="Close Scene Settings"
          >
            ✕
          </button>
        </div>

        <div className="wm-modal-body">
          <div className="wme-form-grid">
            {/* Title */}
            <div className="wme-field">
              <label className="wme-field-label" htmlFor="wme-scene-title">
                Project Title
              </label>
              <input
                id="wme-scene-title"
                type="text"
                className="wme-text-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="My Motion Project"
              />
            </div>

            {/* Aspect Ratio Presets + Dimensions */}
            <div className="wme-field">
              <span className="wme-field-label">Canvas Resolution &amp; Aspect Presets</span>
              <div className="wme-aspect-presets">
                {ASPECT_PRESETS.map((preset) => {
                  const isActive = safeW === preset.width && safeH === preset.height;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`wme-aspect-btn ${isActive ? 'is-active' : ''}`}
                      onClick={() => {
                        setWidth(preset.width);
                        setHeight(preset.height);
                      }}
                    >
                      <strong>{preset.ratio}</strong>
                      <span className="wm-mono">
                        {preset.width}×{preset.height}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="wme-dim-row" style={{ marginTop: 4 }}>
                <div className="wme-num-wrap" style={{ height: 28 }}>
                  <span className="wme-axis-tag">W</span>
                  <input
                    type="number"
                    className="wme-num-input"
                    min={16}
                    max={7680}
                    step={2}
                    value={width}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) setWidth(v);
                    }}
                    aria-label="Scene Width"
                  />
                  <span className="wme-num-suffix wm-mono">px</span>
                </div>

                <span className="wme-dim-x">×</span>

                <div className="wme-num-wrap" style={{ height: 28 }}>
                  <span className="wme-axis-tag">H</span>
                  <input
                    type="number"
                    className="wme-num-input"
                    min={16}
                    max={7680}
                    step={2}
                    value={height}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) setHeight(v);
                    }}
                    aria-label="Scene Height"
                  />
                  <span className="wme-num-suffix wm-mono">px</span>
                </div>
              </div>
            </div>

            {/* Frame Rate */}
            <div className="wme-field">
              <span className="wme-field-label">Frame Rate (FPS)</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div className="wm-segmented">
                  {FPS_PRESETS.map((presetFps) => (
                    <button
                      key={presetFps}
                      type="button"
                      className={safeFps === presetFps ? 'is-active' : ''}
                      onClick={() => setFps(presetFps)}
                    >
                      {presetFps} fps
                    </button>
                  ))}
                </div>
                <div className="wme-num-wrap" style={{ width: 92, height: 26 }}>
                  <input
                    type="number"
                    className="wme-num-input"
                    min={1}
                    max={240}
                    step={1}
                    value={fps}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) setFps(v);
                    }}
                    aria-label="Custom FPS"
                  />
                  <span className="wme-num-suffix wm-mono">fps</span>
                </div>
              </div>
            </div>

            {/* Duration (seconds & ms synced) */}
            <div className="wme-field">
              <span className="wme-field-label">Duration</span>
              <div className="wme-form-row-2">
                <div className="wme-num-wrap" style={{ height: 28 }}>
                  <span className="wme-axis-tag">S</span>
                  <input
                    type="number"
                    className="wme-num-input"
                    min={0.1}
                    max={3600}
                    step={0.1}
                    value={Number((totalTimeMs / 1000).toFixed(3))}
                    onChange={(e) => {
                      const sec = Number(e.target.value);
                      if (Number.isFinite(sec) && sec >= 0) {
                        setTotalTimeMs(Math.round(sec * 1000));
                      }
                    }}
                    aria-label="Duration in seconds"
                  />
                  <span className="wme-num-suffix wm-mono">sec</span>
                </div>

                <div className="wme-num-wrap" style={{ height: 28 }}>
                  <span className="wme-axis-tag">MS</span>
                  <input
                    type="number"
                    className="wme-num-input"
                    min={100}
                    max={3600000}
                    step={100}
                    value={Math.round(totalTimeMs)}
                    onChange={(e) => {
                      const ms = Number(e.target.value);
                      if (Number.isFinite(ms) && ms >= 0) {
                        setTotalTimeMs(Math.round(ms));
                      }
                    }}
                    aria-label="Duration in milliseconds"
                  />
                  <span className="wme-num-suffix wm-mono">ms</span>
                </div>
              </div>
            </div>

            {/* Background Color */}
            <div className="wme-field">
              <span className="wme-field-label">Background Color</span>
              <div className="wme-color-row">
                <div className="wme-bg-swatch-lg" title="Pick scene background color">
                  <div
                    className="wme-color-preview-fill"
                    style={{ background: solidColorToCss(bgColor) }}
                  />
                  <input
                    type="color"
                    className="wme-color-native"
                    value={solidColorToRgbHex(bgColor)}
                    onChange={(e) => {
                      const rgb = parseAmColor(e.target.value, SOLID_BLACK);
                      updateBgColor({ r: rgb.r, g: rgb.g, b: rgb.b, a: bgColor.a });
                    }}
                    aria-label="Scene Background Color"
                  />
                </div>

                <input
                  type="text"
                  className="wme-text-input wm-mono"
                  style={{ width: 102, flexShrink: 0 }}
                  value={hexDraft}
                  onChange={(e) => handleHexInputChange(e.target.value)}
                  onBlur={() => setHexDraft(colorToHex(bgColor))}
                  spellCheck={false}
                  aria-label="Background Hex ARGB"
                />

                <div className="wme-alpha-wrap">
                  <input
                    type="range"
                    className="wme-range"
                    min={0}
                    max={100}
                    step={1}
                    value={Math.round(clamp(bgColor.a, 0, 1) * 100)}
                    onChange={(e) => {
                      const alpha = clamp(Number(e.target.value) / 100, 0, 1);
                      updateBgColor({ ...bgColor, a: alpha });
                    }}
                    aria-label="Background Alpha"
                  />
                  <span className="wme-alpha-pct wm-mono">
                    {Math.round(clamp(bgColor.a, 0, 1) * 100)}%
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="wme-modal-footer">
          <span className="wme-hint wm-mono">AM Hex: {colorToHex(bgColor)}</span>
          <div className="wme-modal-footer-right">
            <button type="button" className="wm-btn wm-btn-sm" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="wm-btn wm-btn-sm wm-btn-primary">
              Apply Settings
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
