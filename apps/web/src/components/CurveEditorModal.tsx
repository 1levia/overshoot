import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { evaluateEasing } from '@web-motion/am-core';
import type { CurveEditorTarget } from '../editorTypes';
import '../editor-inspector.css';

export interface CurveEditorModalProps {
  open: boolean;
  target: CurveEditorTarget | null;
  copiedCurve?: string | null;
  onCopyCurve?: (easing: string) => void;
  onApply: (easing: string) => void;
  onClose: () => void;
}

interface CubicBezierParams {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface EasingPreset {
  id: string;
  label: string;
  spec: string;
}

const AM_EASING_PRESETS: readonly EasingPreset[] = [
  { id: 'linear', label: 'Linear', spec: 'linear' },
  { id: 'easeOut', label: 'Ease Out', spec: 'cubicBezier 0 0 0.58 1' },
  { id: 'easeIn', label: 'Ease In', spec: 'cubicBezier 0.42 0 1 1' },
  { id: 'easeInOut', label: 'Ease In-Out', spec: 'cubicBezier 0.42 0 0.58 1' },
  { id: 'snappy', label: 'Snappy', spec: 'cubicBezier 0.16 1 0.3 1' },
  { id: 'overshoot', label: 'Overshoot', spec: 'cubicBezier 0.34 1.56 0.64 1' },
  { id: 'backOut', label: 'Back Out', spec: 'cubicBezier 0.18 0.89 0.32 1.28' },
  { id: 'bounce', label: 'Bounce', spec: 'bounce 0.3 0.75' },
  { id: 'elastic', label: 'Elastic', spec: 'elastic 0.25 1 0.5 1' },
  { id: 'revElastic', label: 'Reverse Elastic', spec: 'reverse elastic 0.25 1 0.5 1' },
  { id: 'step', label: 'Step', spec: 'step 0.25 0' },
];

const SVG_WIDTH = 280;
const SVG_HEIGHT = 220;
const PAD_LEFT = 34;
const PAD_RIGHT = 14;
const PAD_TOP = 14;
const PAD_BOTTOM = 22;
const PLOT_W = SVG_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_H = SVG_HEIGHT - PAD_TOP - PAD_BOTTOM;
const DEFAULT_Y_MIN = -0.6;
const DEFAULT_Y_MAX = 1.6;
const SAMPLE_STEPS = 64;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function round2(v: number): number {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

function formatBezierSpec(p: CubicBezierParams): string {
  return `cubicBezier ${round2(p.x1)} ${round2(p.y1)} ${round2(p.x2)} ${round2(p.y2)}`;
}

function parseCubicBezierSpec(spec: string): CubicBezierParams | null {
  const parts = spec.trim().split(/\s+/);
  if (parts[0] !== 'cubicBezier' || parts.length < 5) {
    return null;
  }
  const x1 = Number(parts[1]);
  const y1 = Number(parts[2]);
  const x2 = Number(parts[3]);
  const y2 = Number(parts[4]);
  if (![x1, y1, x2, y2].every(Number.isFinite)) {
    return null;
  }
  return { x1, y1, x2, y2 };
}

function normalizeSpec(spec: string): string {
  return spec.trim().replace(/\s+/g, ' ');
}

function parsePastedEasing(raw: string): string {
  const cleaned = normalizeSpec(raw);
  if (!cleaned) return 'linear';
  const cssMatch = cleaned.match(
    /^cubic-bezier\(\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*\)$/i,
  );
  if (cssMatch) {
    return `cubicBezier ${cssMatch[1]} ${cssMatch[2]} ${cssMatch[3]} ${cssMatch[4]}`;
  }
  return cleaned;
}

export function CurveEditorModal({
  open,
  target,
  copiedCurve,
  onCopyCurve,
  onApply,
  onClose,
}: CurveEditorModalProps) {
  const [draftEasing, setDraftEasing] = useState<string>('linear');
  const [draggingHandle, setDraggingHandle] = useState<'p1' | 'p2' | null>(null);
  const [justCopied, setJustCopied] = useState(false);
  const [previewState, setPreviewState] = useState<{ t: number; v: number; forward: boolean }>({
    t: 0,
    v: 0,
    forward: true,
  });

  const svgRef = useRef<SVGSVGElement | null>(null);
  const draftRef = useRef<string>(draftEasing);
  const copyTimerRef = useRef<number | null>(null);
  draftRef.current = draftEasing;

  // Cleanup copy feedback timer on unmount
  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Sync draft easing when modal opens or switches target
  useEffect(() => {
    if (open && target) {
      setDraftEasing(target.currentEasing?.trim() || 'linear');
    }
    setJustCopied(false);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [open, target]);

  // Escape key closes modal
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

  // Animated bouncing preview loop
  useEffect(() => {
    if (!open) return;
    let rafId = 0;
    let startTs: number | null = null;
    const LEG_MS = 1050;
    const HOLD_MS = 280;
    const CYCLE_MS = (LEG_MS + HOLD_MS) * 2;

    const tick = (now: number) => {
      if (startTs === null) startTs = now;
      const elapsed = (now - startTs) % CYCLE_MS;
      const easing = draftRef.current;

      let t = 0;
      let v = 0;
      let forward = true;

      if (elapsed < LEG_MS) {
        t = elapsed / LEG_MS;
        v = evaluateEasing(easing, t);
        forward = true;
      } else if (elapsed < LEG_MS + HOLD_MS) {
        t = 1;
        v = evaluateEasing(easing, 1);
        forward = true;
      } else if (elapsed < LEG_MS * 2 + HOLD_MS) {
        const backU = (elapsed - (LEG_MS + HOLD_MS)) / LEG_MS;
        t = 1 - backU;
        v = 1 - evaluateEasing(easing, backU);
        forward = false;
      } else {
        t = 0;
        v = evaluateEasing(easing, 0);
        forward = false;
      }

      if (!Number.isFinite(v)) v = t;
      setPreviewState({ t, v, forward });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [open]);

  const bezier = useMemo(() => parseCubicBezierSpec(draftEasing), [draftEasing]);

  // Sample 64 points + compute viewport Y range (guaranteed at least [-0.6, 1.6])
  const graphData = useMemo(() => {
    const samples: Array<{ t: number; y: number }> = [];
    let yMin = DEFAULT_Y_MIN;
    let yMax = DEFAULT_Y_MAX;

    for (let i = 0; i <= SAMPLE_STEPS; i++) {
      const t = i / SAMPLE_STEPS;
      const rawY = evaluateEasing(draftEasing, t);
      const y = Number.isFinite(rawY) ? clamp(rawY, -3.5, 4.5) : t;
      samples.push({ t, y });
      if (y < yMin) yMin = Math.floor(y * 10) / 10 - 0.1;
      if (y > yMax) yMax = Math.ceil(y * 10) / 10 + 0.1;
    }

    if (bezier) {
      const hyMin = Math.min(bezier.y1, bezier.y2);
      const hyMax = Math.max(bezier.y1, bezier.y2);
      if (hyMin < yMin) yMin = Math.max(-3.5, hyMin - 0.1);
      if (hyMax > yMax) yMax = Math.min(4.5, hyMax + 0.1);
    }

    const ySpan = Math.max(0.1, yMax - yMin);
    const toSvgX = (x: number) => PAD_LEFT + x * PLOT_W;
    const toSvgY = (y: number) => PAD_TOP + ((yMax - y) / ySpan) * PLOT_H;

    let pathD = '';
    for (let i = 0; i < samples.length; i++) {
      const pt = samples[i]!;
      const sx = toSvgX(pt.t).toFixed(2);
      const sy = toSvgY(pt.y).toFixed(2);
      pathD += i === 0 ? `M ${sx} ${sy}` : ` L ${sx} ${sy}`;
    }

    return { yMin, yMax, ySpan, toSvgX, toSvgY, pathD };
  }, [draftEasing, bezier]);

  if (!open || !target) return null;

  const clientToGraphCoords = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const svgX = ((clientX - rect.left) / rect.width) * SVG_WIDTH;
    const svgY = ((clientY - rect.top) / rect.height) * SVG_HEIGHT;

    const x = clamp((svgX - PAD_LEFT) / PLOT_W, 0, 1);
    const y = clamp(
      graphData.yMax - ((svgY - PAD_TOP) / PLOT_H) * graphData.ySpan,
      Math.min(DEFAULT_Y_MIN, graphData.yMin),
      Math.max(DEFAULT_Y_MAX, graphData.yMax),
    );
    return { x, y };
  };

  const handlePointerDown = (handle: 'p1' | 'p2', e: ReactPointerEvent<SVGCircleElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingHandle(handle);
  };

  const handlePointerMove = (handle: 'p1' | 'p2', e: ReactPointerEvent<SVGCircleElement>) => {
    if (draggingHandle !== handle || !bezier) return;
    const coords = clientToGraphCoords(e.clientX, e.clientY);
    if (!coords) return;

    const next: CubicBezierParams =
      handle === 'p1'
        ? { ...bezier, x1: coords.x, y1: coords.y }
        : { ...bezier, x2: coords.x, y2: coords.y };
    setDraftEasing(formatBezierSpec(next));
  };

  const handlePointerUp = (e: ReactPointerEvent<SVGCircleElement>) => {
    if (draggingHandle) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if capture already released
      }
      setDraggingHandle(null);
    }
  };

  const y0Svg = graphData.toSvgY(0);
  const y1Svg = graphData.toSvgY(1);
  const x0Svg = graphData.toSvgX(0);
  const x1Svg = graphData.toSvgX(1);

  const normalizedDraft = normalizeSpec(draftEasing);

  // Preview track maps [-0.35 .. 1.35] into [0% .. 100%] so overshoot visibly goes past 0 & 1 ticks
  const TRACK_MIN = -0.35;
  const TRACK_MAX = 1.35;
  const trackPct = (val: number) =>
    clamp(((val - TRACK_MIN) / (TRACK_MAX - TRACK_MIN)) * 100, 2, 98);
  const bound0Pct = trackPct(0);
  const bound1Pct = trackPct(1);
  const dotPct = trackPct(previewState.v);
  const barLeftPct = Math.min(bound0Pct, dotPct);
  const barWidthPct = Math.abs(dotPct - bound0Pct);

  const trimmedCopiedCurve = copiedCurve?.trim() || '';

  const handleCopyCurve = () => {
    const serializedEasing = normalizeSpec(draftEasing) || 'linear';
    onCopyCurve?.(serializedEasing);
    setJustCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setJustCopied(false);
      copyTimerRef.current = null;
    }, 1400);
  };

  const handlePasteCurve = () => {
    if (!trimmedCopiedCurve) return;
    setDraftEasing(parsePastedEasing(trimmedCopiedCurve));
  };

  const handleApply = () => {
    onApply(draftEasing.trim() || 'linear');
    onClose();
  };

  return (
    <div
      className="wm-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Easing Curve Editor"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="wm-modal wme-curve-modal">
        <div className="wm-modal-header">
          <div className="wm-modal-title-group">
            <h3>Curve Editor · {target.label}</h3>
            <span className="wm-modal-sub wm-mono">
              Segment t={target.prevKfT.toFixed(3)} → {target.nextKfT.toFixed(3)} (KF #{target.kfIndex + 1} easing)
            </span>
          </div>
          <button
            type="button"
            className="wm-icon-btn"
            onClick={onClose}
            aria-label="Close Curve Editor"
          >
            ✕
          </button>
        </div>

        <div className="wm-modal-body">
          <div className="wme-curve-layout">
            {/* Left: Interactive 280x220 SVG Graph + Live Preview */}
            <div className="wme-curve-stage">
              <div className="wme-curve-svg-box">
                <svg
                  ref={svgRef}
                  className="wme-curve-svg"
                  width={SVG_WIDTH}
                  height={SVG_HEIGHT}
                  viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
                >
                  <defs>
                    <linearGradient id="wmeCurveGrad" x1="0%" y1="100%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#14d8a3" />
                      <stop offset="100%" stopColor="#38bdf8" />
                    </linearGradient>
                  </defs>

                  {/* Overshoot background bands */}
                  <rect
                    x={PAD_LEFT}
                    y={PAD_TOP}
                    width={PLOT_W}
                    height={PLOT_H}
                    fill="rgba(255,255,255,0.015)"
                    stroke="rgba(255,255,255,0.08)"
                    strokeWidth="1"
                    rx="4"
                  />

                  {/* Standard [0..1] unit square highlight */}
                  <rect
                    x={x0Svg}
                    y={y1Svg}
                    width={PLOT_W}
                    height={Math.max(0, y0Svg - y1Svg)}
                    fill="rgba(20, 216, 163, 0.045)"
                  />

                  {/* Vertical grid lines */}
                  {[0.25, 0.5, 0.75].map((gx) => {
                    const sx = graphData.toSvgX(gx);
                    return (
                      <line
                        key={gx}
                        x1={sx}
                        y1={PAD_TOP}
                        x2={sx}
                        y2={PAD_TOP + PLOT_H}
                        stroke="rgba(255,255,255,0.06)"
                        strokeWidth="1"
                      />
                    );
                  })}

                  {/* Horizontal grid lines (-0.5, 0, 0.5, 1, 1.5) */}
                  {[-0.5, 0, 0.5, 1, 1.5].map((gy) => {
                    if (gy < graphData.yMin - 0.01 || gy > graphData.yMax + 0.01) return null;
                    const sy = graphData.toSvgY(gy);
                    const isPrimary = gy === 0 || gy === 1;
                    return (
                      <g key={gy}>
                        <line
                          x1={PAD_LEFT}
                          y1={sy}
                          x2={PAD_LEFT + PLOT_W}
                          y2={sy}
                          stroke={isPrimary ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.07)'}
                          strokeWidth={isPrimary ? 1 : 0.8}
                          strokeDasharray={isPrimary ? '4 3' : undefined}
                        />
                        <text
                          x={PAD_LEFT - 5}
                          y={sy + 3}
                          textAnchor="end"
                          fill={isPrimary ? '#98a6bd' : '#64748b'}
                          fontSize="9"
                          fontFamily="var(--font-mono)"
                        >
                          {gy.toFixed(1)}
                        </text>
                      </g>
                    );
                  })}

                  {/* X axis labels */}
                  {[0, 0.5, 1].map((gx) => (
                    <text
                      key={gx}
                      x={graphData.toSvgX(gx)}
                      y={SVG_HEIGHT - 6}
                      textAnchor="middle"
                      fill="#64748b"
                      fontSize="9"
                      fontFamily="var(--font-mono)"
                    >
                      {gx}
                    </text>
                  ))}

                  {/* Diagonal linear reference */}
                  <line
                    x1={x0Svg}
                    y1={y0Svg}
                    x2={x1Svg}
                    y2={y1Svg}
                    stroke="rgba(255,255,255,0.12)"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />

                  {/* Cubic Bezier handle tangent arms */}
                  {bezier && (
                    <>
                      <line
                        x1={x0Svg}
                        y1={y0Svg}
                        x2={graphData.toSvgX(bezier.x1)}
                        y2={graphData.toSvgY(bezier.y1)}
                        stroke="rgba(56, 189, 248, 0.65)"
                        strokeWidth="1.25"
                      />
                      <line
                        x1={x1Svg}
                        y1={y1Svg}
                        x2={graphData.toSvgX(bezier.x2)}
                        y2={graphData.toSvgY(bezier.y2)}
                        stroke="rgba(245, 158, 11, 0.65)"
                        strokeWidth="1.25"
                      />
                    </>
                  )}

                  {/* Soft glow underlay */}
                  <path
                    d={graphData.pathD}
                    fill="none"
                    stroke="rgba(20, 216, 163, 0.28)"
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />

                  {/* Main sampled easing curve (64 points) */}
                  <path
                    d={graphData.pathD}
                    fill="none"
                    stroke="url(#wmeCurveGrad)"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />

                  {/* Fixed curve endpoints */}
                  <circle cx={x0Svg} cy={y0Svg} r="3.5" fill="#14d8a3" stroke="#090d14" strokeWidth="1.5" />
                  <circle cx={x1Svg} cy={y1Svg} r="3.5" fill="#38bdf8" stroke="#090d14" strokeWidth="1.5" />

                  {/* Live animated dot riding the curve on forward leg */}
                  {previewState.forward && (
                    <circle
                      cx={graphData.toSvgX(previewState.t)}
                      cy={graphData.toSvgY(clamp(previewState.v, graphData.yMin, graphData.yMax))}
                      r="4"
                      fill="#ffffff"
                      stroke="#14d8a3"
                      strokeWidth="2"
                      pointerEvents="none"
                    />
                  )}

                  {/* Draggable Bezier handles P1 & P2 */}
                  {bezier && (
                    <>
                      <circle
                        cx={graphData.toSvgX(bezier.x1)}
                        cy={graphData.toSvgY(bezier.y1)}
                        r={draggingHandle === 'p1' ? 7 : 5.5}
                        fill="#38bdf8"
                        stroke="#090d14"
                        strokeWidth="2"
                        className="wme-curve-handle"
                        onPointerDown={(e) => handlePointerDown('p1', e)}
                        onPointerMove={(e) => handlePointerMove('p1', e)}
                        onPointerUp={handlePointerUp}
                        onPointerCancel={handlePointerUp}
                      >
                        <title>
                          P1 ({round2(bezier.x1)}, {round2(bezier.y1)}) — drag to adjust
                        </title>
                      </circle>

                      <circle
                        cx={graphData.toSvgX(bezier.x2)}
                        cy={graphData.toSvgY(bezier.y2)}
                        r={draggingHandle === 'p2' ? 7 : 5.5}
                        fill="#f59e0b"
                        stroke="#090d14"
                        strokeWidth="2"
                        className="wme-curve-handle"
                        onPointerDown={(e) => handlePointerDown('p2', e)}
                        onPointerMove={(e) => handlePointerMove('p2', e)}
                        onPointerUp={handlePointerUp}
                        onPointerCancel={handlePointerUp}
                      >
                        <title>
                          P2 ({round2(bezier.x2)}, {round2(bezier.y2)}) — drag to adjust
                        </title>
                      </circle>
                    </>
                  )}
                </svg>

                <div className="wme-curve-coords wm-mono">
                  {bezier ? (
                    <>
                      <span className="wme-coord-p1">
                        P1({round2(bezier.x1)}, {round2(bezier.y1)})
                      </span>
                      <span className="wme-coord-p2">
                        P2({round2(bezier.x2)}, {round2(bezier.y2)})
                      </span>
                    </>
                  ) : (
                    <>
                      <span>Parametric easing</span>
                      <button
                        type="button"
                        className="wm-btn wm-btn-sm wm-btn-ghost"
                        style={{ height: 19, padding: '0 6px', fontSize: 10 }}
                        onClick={() => setDraftEasing('cubicBezier 0.25 0.1 0.25 1')}
                      >
                        Switch to Bezier
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Animated Bouncing Preview */}
              <div className="wme-preview-card">
                <div className="wme-preview-head wm-mono">
                  <span>Motion Preview</span>
                  <span>v = {previewState.v.toFixed(2)}</span>
                </div>
                <div className="wme-preview-track" aria-hidden="true">
                  <div className="wme-preview-bound" style={{ left: `${bound0Pct}%` }} />
                  <div className="wme-preview-bound" style={{ left: `${bound1Pct}%` }} />
                  <div
                    className="wme-preview-bar"
                    style={{
                      left: `${barLeftPct}%`,
                      width: `${Math.max(1.5, barWidthPct)}%`,
                    }}
                  />
                  <div className="wme-preview-dot" style={{ left: `${dotPct}%` }} />
                </div>
              </div>
            </div>

            {/* Right: Presets + Raw Easing String */}
            <div className="wme-curve-presets-panel">
              <div className="wme-field">
                <span className="wme-field-label">Alight Motion Presets</span>
                <div className="wme-preset-grid">
                  {AM_EASING_PRESETS.map((preset) => {
                    const isActive = normalizedDraft === normalizeSpec(preset.spec);
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`wme-preset-btn ${isActive ? 'is-active' : ''}`}
                        onClick={() => setDraftEasing(preset.spec)}
                        title={preset.spec}
                      >
                        <span>{preset.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="wme-field">
                <label className="wme-field-label" htmlFor="wme-raw-easing">
                  Raw AM Easing String
                </label>
                <input
                  id="wme-raw-easing"
                  type="text"
                  className="wme-text-input wm-mono"
                  value={draftEasing}
                  onChange={(e) => setDraftEasing(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleApply();
                    }
                  }}
                  placeholder="cubicBezier 0.32 -0.6 0.73 -0.35"
                  spellCheck={false}
                />
                <span className="wme-hint">
                  Supports <code className="wm-mono">cubicBezier</code>,{' '}
                  <code className="wm-mono">elastic</code>, <code className="wm-mono">bounce</code>,{' '}
                  <code className="wm-mono">step</code>, <code className="wm-mono">cyclic</code>,{' '}
                  <code className="wm-mono">random</code>, and{' '}
                  <code className="wm-mono">reverse ...</code>.
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="wme-modal-footer">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="wm-btn wm-btn-sm wm-btn-ghost"
              onClick={() => setDraftEasing('linear')}
            >
              Reset (Linear)
            </button>
            <button
              type="button"
              className={`wm-btn wm-btn-sm ${justCopied ? 'wm-btn-accent-outline' : ''}`}
              onClick={handleCopyCurve}
              title="Copy current easing curve"
            >
              {justCopied ? 'Copied!' : 'Copy Curve'}
            </button>
            <button
              type="button"
              className={`wm-btn wm-btn-sm ${trimmedCopiedCurve ? 'wm-btn-cyan' : ''}`}
              disabled={!trimmedCopiedCurve}
              onClick={handlePasteCurve}
              title={
                trimmedCopiedCurve
                  ? `Paste curve (${trimmedCopiedCurve})`
                  : 'Copy a curve first to paste'
              }
            >
              Paste Curve
            </button>
          </div>
          <div className="wme-modal-footer-right">
            <button type="button" className="wm-btn wm-btn-sm" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="wm-btn wm-btn-sm wm-btn-primary" onClick={handleApply}>
              Apply Curve
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
