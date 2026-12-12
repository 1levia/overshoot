import { useMemo, useRef, useState, type PointerEvent } from 'react';
import type { AmLayer, AmProject } from '@web-motion/am-core';

export interface TimelineBarProps {
  project: AmProject | null;
  currentTimeMs: number;
  isPlaying: boolean;
  loop: boolean;
  playbackRate: number;
  muted: boolean;
  selectedLayerId: string | null;
  hiddenOverrides: Record<string, boolean>;
  onSeek: (timeMs: number) => void;
  onTogglePlay: () => void;
  onStepFrame: (deltaFrames: number) => void;
  onJumpStart: () => void;
  onJumpEnd: () => void;
  onToggleLoop: () => void;
  onChangePlaybackRate: (rate: number) => void;
  onToggleMute: () => void;
  onSelectLayer: (layerId: string) => void;
}

const SPEED_OPTIONS = [0.25, 0.5, 1, 2] as const;
const ZOOM_OPTIONS = [1, 2, 4] as const;

function formatSmpte(ms: number, fps: number): string {
  const safeMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const safeFps = fps > 0 ? fps : 60;
  const totalSec = Math.floor(safeMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const maxFrame = Math.max(0, Math.round(safeFps) - 1);
  const frameInSec = Math.min(maxFrame, Math.floor(((safeMs % 1000) / 1000) * safeFps));
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}:${String(frameInSec).padStart(2, '0')}`;
}

function formatTickLabel(ms: number): string {
  if (ms === 0) return '0s';
  const secs = ms / 1000;
  if (secs < 60) {
    return Number.isInteger(secs) ? `${secs}s` : `${secs.toFixed(1)}s`;
  }
  const m = Math.floor(secs / 60);
  const rem = secs % 60;
  const remStr = Number.isInteger(rem) ? String(rem).padStart(2, '0') : rem.toFixed(1).padStart(4, '0');
  return `${m}:${remStr}`;
}

function getTagClipClass(tag: string): string {
  switch (tag) {
    case 'shape':
    case 'embedScene':
    case 'text':
    case 'audio':
    case 'camera':
    case 'nullobj':
    case 'image':
    case 'video':
    case 'drawing':
      return `clip-${tag}`;
    default:
      return 'clip-default';
  }
}

function getTagColor(tag: string): string {
  switch (tag) {
    case 'shape':
      return '#14d8a3';
    case 'embedScene':
      return '#a78bfa';
    case 'text':
      return '#38bdf8';
    case 'audio':
      return '#f59e0b';
    case 'camera':
      return '#f43f5e';
    case 'nullobj':
      return '#94a3b8';
    case 'image':
    case 'video':
      return '#60a5fa';
    case 'drawing':
      return '#f472b6';
    default:
      return '#94a3b8';
  }
}

function isLayerHidden(layer: AmLayer, hiddenOverrides: Record<string, boolean>): boolean {
  const override = hiddenOverrides[layer.id];
  if (override !== undefined) return override;
  return Boolean(layer.hidden);
}

export function TimelineBar({
  project,
  currentTimeMs,
  isPlaying,
  loop,
  playbackRate,
  muted,
  selectedLayerId,
  hiddenOverrides,
  onSeek,
  onTogglePlay,
  onStepFrame,
  onJumpStart,
  onJumpEnd,
  onToggleLoop,
  onChangePlaybackRate,
  onToggleMute,
  onSelectLayer,
}: TimelineBarProps) {
  const [timelineZoom, setTimelineZoom] = useState<number>(1);
  const scrubbingRef = useRef(false);
  const rulerTrackRef = useRef<HTMLDivElement | null>(null);

  const totalTime = project?.scene.totalTime && project.scene.totalTime > 0 ? project.scene.totalTime : 0;
  const fps = project?.scene.fps && project.scene.fps > 0 ? project.scene.fps : 60;
  const totalFrames = totalTime > 0 ? Math.max(0, Math.floor((totalTime / 1000) * fps)) : 0;
  const currentFrame = totalTime > 0 ? Math.min(totalFrames, Math.max(0, Math.floor((currentTimeMs / 1000) * fps))) : 0;

  const reversedLayers = useMemo(() => {
    if (!project) return [];
    return [...project.layers].reverse();
  }, [project]);

  const sortedBookmarks = useMemo(() => {
    if (!project) return [];
    return [...project.bookmarks].filter((t) => Number.isFinite(t) && t >= 0).sort((a, b) => a - b);
  }, [project]);

  const ticks = useMemo(() => {
    if (totalTime <= 0) return [];
    const visibleSpanMs = totalTime / timelineZoom;
    let majorStep = 5000;
    if (visibleSpanMs <= 4000) majorStep = 500;
    else if (visibleSpanMs <= 10000) majorStep = 1000;
    else if (visibleSpanMs <= 25000) majorStep = 2000;
    else if (visibleSpanMs <= 60000) majorStep = 5000;
    else majorStep = 10000;

    const minorStep = majorStep / 4;
    const result: Array<{ timeMs: number; pct: number; major: boolean }> = [];
    for (let t = 0; t <= totalTime; t += minorStep) {
      const rounded = Math.round(t);
      const isMajor = Math.abs(rounded % majorStep) < 1;
      result.push({
        timeMs: rounded,
        pct: (rounded / totalTime) * 100,
        major: isMajor,
      });
    }
    return result;
  }, [totalTime, timelineZoom]);

  const playheadPct = totalTime > 0 ? Math.min(100, Math.max(0, (currentTimeMs / totalTime) * 100)) : 0;

  const seekFromClientX = (clientX: number, targetEl: HTMLElement | null) => {
    if (!project || totalTime <= 0) return;
    const rectEl = rulerTrackRef.current ?? targetEl;
    if (!rectEl) return;
    const rect = rectEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    onSeek(Math.round(ratio * totalTime));
  };

  const handleScrubPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!project || totalTime <= 0) return;
    if (event.button !== 0) return;
    scrubbingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    seekFromClientX(event.clientX, event.currentTarget);
  };

  const handleScrubPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    seekFromClientX(event.clientX, event.currentTarget);
  };

  const handleScrubPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    scrubbingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <footer className="wm-timeline">
      <div className="wm-transport">
        <div className="wm-transport-group">
          <button
            type="button"
            className="wm-icon-btn"
            onClick={onJumpStart}
            disabled={!project}
            title="Jump to start (Home)"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="4" y="5" width="2.5" height="14" rx="1" />
              <polygon points="19 5 9 12 19 19 19 5" />
            </svg>
          </button>

          <button
            type="button"
            className="wm-icon-btn"
            onClick={() => onStepFrame(-1)}
            disabled={!project}
            title="Previous frame (Left Arrow)"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polygon points="19 20 9 12 19 4 19 20" fill="currentColor" />
              <line x1="5" y1="19" x2="5" y2="5" />
            </svg>
          </button>

          <button
            type="button"
            className="wm-play-btn"
            onClick={onTogglePlay}
            disabled={!project}
            title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
          >
            {isPlaying ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="6" y="4" width="4.5" height="16" rx="1" />
                <rect x="13.5" y="4" width="4.5" height="16" rx="1" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <polygon points="6 4 20 12 6 20 6 4" />
              </svg>
            )}
          </button>

          <button
            type="button"
            className="wm-icon-btn"
            onClick={() => onStepFrame(1)}
            disabled={!project}
            title="Next frame (Right Arrow)"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polygon points="5 4 15 12 5 20 5 4" fill="currentColor" />
              <line x1="19" y1="5" x2="19" y2="19" />
            </svg>
          </button>

          <button
            type="button"
            className="wm-icon-btn"
            onClick={onJumpEnd}
            disabled={!project}
            title="Jump to end (End)"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <polygon points="5 5 15 12 5 19 5 5" />
              <rect x="17.5" y="5" width="2.5" height="14" rx="1" />
            </svg>
          </button>

          <div className="wm-divider" style={{ margin: '0 4px' }} />

          <button
            type="button"
            className={`wm-icon-btn ${loop ? 'is-active' : ''}`}
            onClick={onToggleLoop}
            disabled={!project}
            title={loop ? 'Loop enabled' : 'Loop disabled'}
            aria-pressed={loop}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polyline points="17 1 21 5 17 9" />
              <path d="M3 11V9a4 4 0 0 1 4-4h14" />
              <polyline points="7 23 3 19 7 15" />
              <path d="M21 13v2a4 4 0 0 1-4 4H3" />
            </svg>
          </button>

          <select
            className="wm-speed-select"
            value={playbackRate}
            onChange={(e) => onChangePlaybackRate(Number(e.target.value))}
            disabled={!project}
            aria-label="Playback speed"
            title="Playback speed"
          >
            {SPEED_OPTIONS.map((rate) => (
              <option key={rate} value={rate}>
                {rate}x
              </option>
            ))}
          </select>

          <button
            type="button"
            className={`wm-icon-btn ${muted ? 'is-active' : ''}`}
            onClick={onToggleMute}
            disabled={!project}
            title={muted ? 'Unmute audio (M)' : 'Mute audio (M)'}
            aria-pressed={muted}
          >
            {muted ? (
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <line x1="23" y1="9" x2="17" y2="15" />
                <line x1="17" y1="9" x2="23" y2="15" />
              </svg>
            ) : (
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
              </svg>
            )}
          </button>
        </div>

        <div className="wm-timecode wm-mono">
          <span>
            <span className="wm-timecode-now">{formatSmpte(currentTimeMs, fps)}</span>
            <span className="wm-timecode-sep"> / </span>
            <span>{formatSmpte(totalTime, fps)}</span>
          </span>
          <span className="wm-timecode-sep">·</span>
          <span>
            Frame {currentFrame} / {totalFrames} ({fps} fps)
          </span>
        </div>

        <div className="wm-transport-group">
          {sortedBookmarks.length > 0 && (
            <span className="wm-chip wm-mono" title="Clickable beat bookmarks on ruler">
              ◆ {sortedBookmarks.length} Marks
            </span>
          )}
          <div className="wm-segmented" role="group" aria-label="Timeline horizontal zoom">
            {ZOOM_OPTIONS.map((z) => (
              <button
                key={z}
                type="button"
                className={timelineZoom === z ? 'is-active' : ''}
                onClick={() => setTimelineZoom(z)}
                title={`Timeline zoom ${z}x`}
              >
                {z}x
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="wm-timeline-scroll">
        {project ? (
          <div
            className="wm-timeline-grid"
            style={{ width: `${timelineZoom * 100}%` }}
          >
            {/* Sticky Ruler */}
            <div className="wm-ruler-row">
              <div className="wm-gutter-head">
                <span>Tracks ({reversedLayers.length})</span>
                <span className="wm-mono">{(totalTime / 1000).toFixed(2)}s</span>
              </div>

              <div
                ref={rulerTrackRef}
                className="wm-ruler-track"
                onPointerDown={handleScrubPointerDown}
                onPointerMove={handleScrubPointerMove}
                onPointerUp={handleScrubPointerUp}
              >
                {ticks.map((tick) => (
                  <div
                    key={tick.timeMs}
                    className={`wm-ruler-tick ${tick.major ? 'is-major' : 'is-minor'}`}
                    style={{ left: `${tick.pct}%` }}
                  >
                    {tick.major && (
                      <span className="wm-ruler-tick-label wm-mono">
                        {formatTickLabel(tick.timeMs)}
                      </span>
                    )}
                  </div>
                ))}

                {sortedBookmarks.map((bmMs, idx) => {
                  const pct = totalTime > 0 ? Math.min(100, Math.max(0, (bmMs / totalTime) * 100)) : 0;
                  return (
                    <button
                      key={`${bmMs}-${idx}`}
                      type="button"
                      className="wm-bookmark-pin"
                      style={{ left: `${pct}%` }}
                      title={`Bookmark #${idx + 1} · ${formatSmpte(bmMs, fps)} (${bmMs} ms)`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSeek(Math.min(totalTime, Math.max(0, bmMs)));
                      }}
                    >
                      <span className="wm-bookmark-diamond" />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Multi-Track Layer Clip Bars */}
            <div className="wm-tracks-wrap">
              {reversedLayers.map((layer, idx) => {
                const startPct = totalTime > 0 ? Math.max(0, Math.min(100, (layer.startTime / totalTime) * 100)) : 0;
                const endPct = totalTime > 0 ? Math.max(startPct, Math.min(100, (layer.endTime / totalTime) * 100)) : 0;
                const widthPct = Math.max(0.35, endPct - startPct);
                const selected = selectedLayerId === layer.id;
                const hidden = isLayerHidden(layer, hiddenOverrides);
                const displayName = layer.label || `#${layer.id}`;

                return (
                  <div
                    key={`${layer.id}-${idx}`}
                    className={`wm-track-row ${selected ? 'is-selected' : ''} ${hidden ? 'is-hidden' : ''}`}
                  >
                    <div
                      className="wm-track-label"
                      onClick={() => onSelectLayer(layer.id)}
                      title={`${displayName} (${layer.tag})`}
                    >
                      <span
                        className="wm-track-dot"
                        style={{ backgroundColor: getTagColor(layer.tag) }}
                      />
                      <span className="wm-track-name">{displayName}</span>
                    </div>

                    <div
                      className="wm-track-lane"
                      onPointerDown={handleScrubPointerDown}
                      onPointerMove={handleScrubPointerMove}
                      onPointerUp={handleScrubPointerUp}
                    >
                      <div
                        className={`wm-clip-bar ${getTagClipClass(layer.tag)} ${selected ? 'is-selected' : ''}`}
                        style={{
                          left: `${startPct}%`,
                          width: `${widthPct}%`,
                        }}
                        title={`${displayName} · ${layer.startTime}–${layer.endTime} ms${layer.effects.length > 0 ? ` · ${layer.effects.length} fx` : ''}`}
                        onPointerDown={(e) => {
                          onSelectLayer(layer.id);
                          // Allow scrubbing from anywhere on the lane while also selecting the clip
                          if (e.button === 0) {
                            scrubbingRef.current = true;
                            const lane = e.currentTarget.parentElement;
                            if (lane) {
                              lane.setPointerCapture(e.pointerId);
                              seekFromClientX(e.clientX, lane);
                            }
                          }
                          e.stopPropagation();
                        }}
                      >
                        <span className="wm-clip-bar-text">{displayName}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Synchronized Bookmark Vertical Guides + Playhead */}
            <div className="wm-timeline-overlay">
              {sortedBookmarks.map((bmMs, idx) => {
                const pct = totalTime > 0 ? Math.min(100, Math.max(0, (bmMs / totalTime) * 100)) : 0;
                return (
                  <div
                    key={`guide-${bmMs}-${idx}`}
                    className="wm-bookmark-guide"
                    style={{ left: `${pct}%` }}
                  />
                );
              })}
              <div className="wm-playhead-line" style={{ left: `${playheadPct}%` }}>
                <div className="wm-playhead-head" />
              </div>
            </div>
          </div>
        ) : (
          <div className="wm-panel-empty">
            Load an Alight Motion XML project to scrub the timeline, inspect tracks, and jump to
            beat bookmarks.
          </div>
        )}
      </div>
    </footer>
  );
}
