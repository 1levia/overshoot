import { useEffect, useRef, useState, type RefObject } from 'react';
import type { AmProject } from '@web-motion/am-core';
import type { AmSceneRenderer } from '@web-motion/am-render';

export interface ExportPanelProps {
  open: boolean;
  project: AmProject | null;
  rawXml: string | null;
  fileName: string;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  rendererRef: RefObject<AmSceneRenderer | null>;
  currentTimeMs: number;
  onClose: () => void;
  onRecordingChange: (recording: boolean) => void;
  onSeek: (timeMs: number) => void;
  onSerializeXml?: (project: AmProject) => string;
}

function makeSafeSlug(name: string): string {
  const cleaned = name
    .replace(/\.xml$/i, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'web-motion-project';
}

function triggerDownloadUrl(url: string, downloadName: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = downloadName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function triggerBlobDownload(blob: Blob, downloadName: string): void {
  const url = URL.createObjectURL(blob);
  triggerDownloadUrl(url, downloadName);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function pickSupportedWebmMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

export function ExportPanel({
  open,
  project,
  rawXml,
  fileName,
  canvasRef,
  rendererRef,
  currentTimeMs,
  onClose,
  onRecordingChange,
  onSeek,
  onSerializeXml,
}: ExportPanelProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [progress, setProgress] = useState(0);
  const [recordTimeMs, setRecordTimeMs] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const rafIdRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cancelledRef = useRef(false);

  const cleanupRecording = () => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    recorderRef.current = null;
  };

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore cleanup stop errors
        }
      }
      cleanupRecording();
      onRecordingChange(false);
    };
  }, [onRecordingChange]);

  if (!open) return null;

  const baseName = makeSafeSlug(project?.scene.title || fileName || 'web-motion');
  const fps = project?.scene.fps && project.scene.fps > 0 ? project.scene.fps : 60;
  const totalTime = project?.scene.totalTime && project.scene.totalTime > 0 ? project.scene.totalTime : 0;
  const currentFrame = Math.max(0, Math.floor((currentTimeMs / 1000) * fps));

  const handleSnapshotPng = () => {
    setErrorMessage('');
    const canvas = canvasRef.current;
    const renderer = rendererRef.current;
    if (!canvas || !project) {
      setErrorMessage('Load a project before capturing a PNG snapshot.');
      return;
    }
    try {
      renderer?.renderFrame(currentTimeMs);
      const dataUrl = canvas.toDataURL('image/png');
      const outName = `${baseName}-frame-${currentFrame}.png`;
      triggerDownloadUrl(dataUrl, outName);
      setStatusMessage(`Downloaded PNG snapshot (${outName}).`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to capture PNG snapshot.');
    }
  };

  const handleCancelRecording = () => {
    cancelledRef.current = true;
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // ignore stop errors
      }
    } else {
      cleanupRecording();
      setIsRecording(false);
      onRecordingChange(false);
    }
    setStatusMessage('WebM recording cancelled.');
  };

  const handleRecordWebm = () => {
    setErrorMessage('');
    setStatusMessage('');

    const canvas = canvasRef.current;
    const renderer = rendererRef.current;
    if (!canvas || !renderer || !project || totalTime <= 0) {
      setErrorMessage('Load a project with a positive duration to record WebM video.');
      return;
    }
    if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
      setErrorMessage('MediaRecorder or canvas.captureStream() is not supported in this browser.');
      return;
    }

    const mimeType = pickSupportedWebmMime();
    const chunks: BlobPart[] = [];
    const stream = canvas.captureStream(fps);
    streamRef.current = stream;

    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 })
        : new MediaRecorder(stream);
    } catch (err) {
      cleanupRecording();
      setErrorMessage(err instanceof Error ? err.message : 'Failed to start MediaRecorder.');
      return;
    }

    recorderRef.current = recorder;
    cancelledRef.current = false;
    setIsRecording(true);
    setProgress(0);
    setRecordTimeMs(0);
    onRecordingChange(true);

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunks.push(event.data);
      }
    };

    recorder.onerror = () => {
      cleanupRecording();
      setIsRecording(false);
      onRecordingChange(false);
      setErrorMessage('MediaRecorder encountered an encoding error.');
    };

    recorder.onstop = () => {
      const wasCancelled = cancelledRef.current;
      cleanupRecording();
      setIsRecording(false);
      onRecordingChange(false);

      if (!wasCancelled && chunks.length > 0) {
        const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
        const outName = `${baseName}.webm`;
        triggerBlobDownload(blob, outName);
        const sizeMb = (blob.size / (1024 * 1024)).toFixed(2);
        setStatusMessage(`Exported ${outName} (${sizeMb} MB).`);
      }

      // Restore playhead preview at user's previous time
      renderer.renderFrame(currentTimeMs);
    };

    const startWallMs = performance.now();
    renderer.renderFrame(0);
    onSeek(0);
    recorder.start(250);

    const step = (now: number) => {
      if (cancelledRef.current) return;
      const elapsed = Math.min(totalTime, Math.max(0, now - startWallMs));
      renderer.renderFrame(elapsed);
      setRecordTimeMs(Math.round(elapsed));
      setProgress(Math.min(100, (elapsed / totalTime) * 100));

      if (elapsed >= totalTime) {
        onSeek(totalTime);
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        return;
      }

      rafIdRef.current = requestAnimationFrame(step);
    };

    rafIdRef.current = requestAnimationFrame(step);
  };

  const handleSaveXml = () => {
    setErrorMessage('');
    if (!project) {
      setErrorMessage('Load a project before exporting XML.');
      return;
    }
    const xmlOutput = onSerializeXml ? onSerializeXml(project) : rawXml;
    if (!xmlOutput) {
      setErrorMessage('No XML source is available to export.');
      return;
    }
    const blob = new Blob([xmlOutput], { type: 'application/xml;charset=utf-8' });
    const outName = `${baseName}.xml`;
    triggerBlobDownload(blob, outName);
    setStatusMessage(`Saved XML project (${outName}).`);
  };

  return (
    <div
      className="wm-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Export Project"
      onClick={() => {
        if (!isRecording) onClose();
      }}
    >
      <div className="wm-modal wm-modal-sm" onClick={(e) => e.stopPropagation()}>
        <div className="wm-modal-header">
          <div className="wm-modal-title-group">
            <h3>Export</h3>
            <span className="wm-modal-sub wm-mono">
              {project
                ? `${project.scene.width}×${project.scene.height} · ${fps} fps · ${(totalTime / 1000).toFixed(2)}s`
                : 'No project loaded'}
            </span>
          </div>
          <button
            type="button"
            className="wm-icon-btn"
            disabled={isRecording}
            onClick={onClose}
            aria-label="Close export panel"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="wm-modal-body">
          {/* Snapshot PNG */}
          <div className="wm-export-card">
            <div className="wm-export-card-top">
              <div>
                <h4>Snapshot PNG</h4>
                <p>
                  Download the current WebGL2 frame (<span className="wm-mono">Frame {currentFrame}</span>)
                  at native project resolution.
                </p>
              </div>
              <button
                type="button"
                className="wm-btn wm-btn-accent-outline"
                disabled={!project || isRecording}
                onClick={handleSnapshotPng}
              >
                Save PNG
              </button>
            </div>
          </div>

          {/* Record WebM Video */}
          <div className="wm-export-card">
            <div className="wm-export-card-top">
              <div>
                <h4>Record WebM Video</h4>
                <p>
                  Captures <span className="wm-mono">canvas.captureStream({fps})</span> from{' '}
                  <span className="wm-mono">0ms</span> to{' '}
                  <span className="wm-mono">{totalTime}ms</span> via MediaRecorder.
                </p>
              </div>
              {isRecording ? (
                <button
                  type="button"
                  className="wm-btn wm-btn-danger"
                  onClick={handleCancelRecording}
                >
                  Cancel
                </button>
              ) : (
                <button
                  type="button"
                  className="wm-btn wm-btn-primary"
                  disabled={!project || totalTime <= 0}
                  onClick={handleRecordWebm}
                >
                  Record WebM
                </button>
              )}
            </div>

            {isRecording && (
              <div className="wm-progress-wrap">
                <div className="wm-progress-track">
                  <div className="wm-progress-fill" style={{ width: `${progress.toFixed(1)}%` }} />
                </div>
                <div className="wm-progress-meta wm-mono">
                  <span>Recording… {progress.toFixed(0)}%</span>
                  <span>
                    {(recordTimeMs / 1000).toFixed(2)}s / {(totalTime / 1000).toFixed(2)}s
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Save XML */}
          <div className="wm-export-card">
            <div className="wm-export-card-top">
              <div>
                <h4>Save Project XML</h4>
                <p>
                  {onSerializeXml
                    ? 'Serialize the current Alight Motion project to a clean XML file.'
                    : 'Export the loaded Alight Motion XML project document.'}
                </p>
              </div>
              <button
                type="button"
                className="wm-btn"
                disabled={!project || (!onSerializeXml && !rawXml) || isRecording}
                onClick={handleSaveXml}
              >
                Save XML
              </button>
            </div>
          </div>

          {statusMessage && <div className="wm-export-note">{statusMessage}</div>}
          {errorMessage && <div className="wm-export-err">{errorMessage}</div>}
        </div>
      </div>
    </div>
  );
}
