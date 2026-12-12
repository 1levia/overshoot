import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type RefObject,
} from 'react';
import type { AmProject } from '@web-motion/am-core';
import type { RenderStats } from '@web-motion/am-render';

export type ViewportZoom = 'fit' | 0.5 | 1;

export interface ViewportStageProps {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  project: AmProject | null;
  projectName: string;
  stats: RenderStats | null;
  currentTimeMs: number;
  checkerboard: boolean;
  hasLocalSample: boolean;
  sampleName?: string;
  isRecording: boolean;
  onToggleCheckerboard: () => void;
  onOpenXmlFile: (file: File) => void;
  onDropMediaFiles: (files: File[]) => void;
  onLoadLocalSample: () => void;
}

function formatHudTimecode(ms: number, fps: number): string {
  const safeMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const safeFps = fps > 0 ? fps : 60;
  const totalSec = Math.floor(safeMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const frameInSec = Math.min(
    Math.max(0, Math.round(safeFps) - 1),
    Math.floor(((safeMs % 1000) / 1000) * safeFps),
  );
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(frameInSec).padStart(2, '0')}`;
}

export function ViewportStage({
  canvasRef,
  project,
  projectName,
  stats,
  currentTimeMs,
  checkerboard,
  hasLocalSample,
  sampleName,
  isRecording,
  onToggleCheckerboard,
  onOpenXmlFile,
  onDropMediaFiles,
  onLoadLocalSample,
}: ViewportStageProps) {
  const [zoom, setZoom] = useState<ViewportZoom>('fit');
  const [showHud, setShowHud] = useState(true);
  const [showWarnings, setShowWarnings] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [areaSize, setAreaSize] = useState<{ width: number; height: number }>({
    width: 640,
    height: 480,
  });

  const areaRef = useRef<HTMLDivElement | null>(null);
  const dragDepthRef = useRef(0);
  const emptyFileInputRef = useRef<HTMLInputElement | null>(null);

  const sceneWidth = project?.scene.width && project.scene.width > 0 ? project.scene.width : 540;
  const sceneHeight = project?.scene.height && project.scene.height > 0 ? project.scene.height : 960;
  const sceneFps = project?.scene.fps && project.scene.fps > 0 ? project.scene.fps : 60;

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      setAreaSize({
        width: Math.max(120, rect.width - 40),
        height: Math.max(120, rect.height - 40),
      });
    };

    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const displayDimensions = useMemo(() => {
    if (zoom === 'fit') {
      const scale = Math.min(areaSize.width / sceneWidth, areaSize.height / sceneHeight);
      const clampedScale = Math.max(0.05, scale);
      return {
        width: Math.max(1, Math.round(sceneWidth * clampedScale)),
        height: Math.max(1, Math.round(sceneHeight * clampedScale)),
        scalePct: Math.round(clampedScale * 100),
      };
    }
    return {
      width: Math.max(1, Math.round(sceneWidth * zoom)),
      height: Math.max(1, Math.round(sceneHeight * zoom)),
      scalePct: Math.round(zoom * 100),
    };
  }, [zoom, areaSize.width, areaSize.height, sceneWidth, sceneHeight]);

  const missingCount = stats?.missingEffects.length ?? 0;
  const warningCount = stats?.warnings.length ?? 0;
  const totalIssues = missingCount + warningCount;

  const handleDragEnter = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);

    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;

    const xmlFiles: File[] = [];
    const mediaFiles: File[] = [];
    for (const file of files) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.xml') || file.type === 'text/xml' || file.type === 'application/xml') {
        xmlFiles.push(file);
      } else {
        mediaFiles.push(file);
      }
    }

    const firstXml = xmlFiles[0];
    if (firstXml) {
      onOpenXmlFile(firstXml);
    }
    if (mediaFiles.length > 0) {
      onDropMediaFiles(mediaFiles);
    }
  };

  const handleEmptyXmlChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onOpenXmlFile(file);
    }
    event.target.value = '';
  };

  const frameNumber = stats?.frame ?? Math.max(0, Math.floor((currentTimeMs / 1000) * sceneFps));

  return (
    <section
      className="wm-viewport"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="wm-viewport-bar">
        <div className="wm-viewport-bar-group">
          <div className="wm-segmented" role="group" aria-label="Viewport zoom">
            <button
              type="button"
              className={zoom === 'fit' ? 'is-active' : ''}
              onClick={() => setZoom('fit')}
              title="Fit viewport"
            >
              Fit
            </button>
            <button
              type="button"
              className={zoom === 0.5 ? 'is-active' : ''}
              onClick={() => setZoom(0.5)}
              title="50% actual size"
            >
              50%
            </button>
            <button
              type="button"
              className={zoom === 1 ? 'is-active' : ''}
              onClick={() => setZoom(1)}
              title="100% actual size"
            >
              100%
            </button>
          </div>
          <span className="wm-viewport-info wm-mono">
            {sceneWidth}×{sceneHeight} · {displayDimensions.scalePct}%
          </span>
          {isRecording && (
            <span className="wm-rec-badge wm-mono">
              <span className="wm-rec-dot" />
              REC
            </span>
          )}
        </div>

        <div className="wm-viewport-bar-group">
          <button
            type="button"
            className={`wm-icon-btn ${checkerboard ? 'is-active' : ''}`}
            onClick={onToggleCheckerboard}
            title="Toggle transparency checkerboard"
            aria-pressed={checkerboard}
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <rect x="1" y="1" width="5" height="5" opacity="0.9" />
              <rect x="6" y="6" width="5" height="5" opacity="0.9" />
              <rect x="11" y="1" width="4" height="5" opacity="0.9" />
              <rect x="1" y="11" width="5" height="4" opacity="0.9" />
              <rect x="11" y="11" width="4" height="4" opacity="0.9" />
              <rect x="6" y="1" width="5" height="5" opacity="0.25" />
              <rect x="1" y="6" width="5" height="5" opacity="0.25" />
              <rect x="11" y="6" width="4" height="5" opacity="0.25" />
              <rect x="6" y="11" width="5" height="4" opacity="0.25" />
            </svg>
          </button>

          <button
            type="button"
            className={`wm-icon-btn ${showHud ? 'is-active' : ''}`}
            onClick={() => setShowHud((prev) => !prev)}
            title="Toggle real-time render HUD"
            aria-pressed={showHud}
          >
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
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M7 9h4M7 13h10M7 17h6" />
            </svg>
          </button>
        </div>
      </div>

      {showHud && project && (
        <div className="wm-hud">
          <div className="wm-hud-strip wm-mono">
            <span className="wm-hud-metric is-accent">
              F <strong>{frameNumber}</strong>
            </span>
            <span className="wm-hud-metric">
              <strong>{formatHudTimecode(currentTimeMs, sceneFps)}</strong>
            </span>
            <span className="wm-hud-metric">
              Layers <strong>{stats?.activeLayers ?? 0}</strong>/{project.layers.length}
            </span>
            <span className="wm-hud-metric">
              Draws <strong>{stats?.drawCalls ?? 0}</strong>
            </span>
            <span className="wm-hud-metric">
              FX <strong>{stats?.effectsExecuted ?? 0}</strong>
            </span>
            <span className="wm-hud-metric">
              <strong>{(stats?.renderMs ?? 0).toFixed(2)} ms</strong>
            </span>
          </div>

          {totalIssues > 0 && (
            <div className="wm-hud-warn-wrap">
              <button
                type="button"
                className="wm-hud-warn-btn wm-mono"
                onClick={() => setShowWarnings((prev) => !prev)}
                title="Inspect missing effects and renderer warnings"
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                  <line x1="12" y1="9" x2="12" y2="13" />
                  <line x1="12" y1="17" x2="12.01" y2="17" />
                </svg>
                {missingCount > 0 ? `${missingCount} Missing FX` : `${warningCount} Warn`}
              </button>

              {showWarnings && (
                <div className="wm-hud-warn-popover">
                  {missingCount > 0 && (
                    <>
                      <h4>Missing Effects ({missingCount})</h4>
                      <ul className="wm-mono">
                        {stats?.missingEffects.map((id) => (
                          <li key={id}>{id}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  {warningCount > 0 && (
                    <>
                      <h4 style={{ marginTop: missingCount > 0 ? 10 : 0 }}>
                        Renderer Warnings ({warningCount})
                      </h4>
                      <ul>
                        {stats?.warnings.map((w, idx) => (
                          <li key={`${idx}-${w}`}>{w}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div
        ref={areaRef}
        className={`wm-viewport-canvas-area ${zoom !== 'fit' ? 'is-zoomed' : ''}`}
      >
        <div className="wm-canvas-center-pad">
          <div
            className={`wm-canvas-shell ${checkerboard ? 'is-checkerboard' : ''}`}
            style={{
              width: `${displayDimensions.width}px`,
              height: `${displayDimensions.height}px`,
            }}
          >
            <canvas
              ref={canvasRef}
              width={sceneWidth}
              height={sceneHeight}
              aria-label={project ? `Web Motion canvas for ${projectName}` : 'Web Motion WebGL2 canvas'}
            />
          </div>
        </div>
      </div>

      {!project && (
        <div className="wm-empty-stage">
          <div className="wm-empty-card">
            <div className="wm-empty-emblem">
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polygon points="5 3 19 12 5 21 5 3" />
              </svg>
            </div>
            <h2>Web Motion Studio</h2>
            <p>
              Drop an Alight Motion <span className="wm-mono">.xml</span> project or image, video,
              and audio assets onto the viewport to start real-time WebGL2 playback.
            </p>
            <div className="wm-empty-actions">
              <button
                type="button"
                className="wm-btn wm-btn-primary"
                onClick={() => emptyFileInputRef.current?.click()}
              >
                Open AM XML
              </button>
              {hasLocalSample && (
                <button
                  type="button"
                  className="wm-btn wm-btn-accent-outline"
                  onClick={onLoadLocalSample}
                >
                  Load {sampleName ?? 'Local Sample'}
                </button>
              )}
              <input
                ref={emptyFileInputRef}
                type="file"
                accept=".xml,text/xml,application/xml"
                className="wm-hidden-input"
                onChange={handleEmptyXmlChange}
              />
            </div>
          </div>
        </div>
      )}

      {isDragging && (
        <div className="wm-drop-overlay">
          <strong>Drop Project XML or Media Files</strong>
          <span>.xml loads a new scene · images, video &amp; audio auto-match project media</span>
        </div>
      )}
    </section>
  );
}
