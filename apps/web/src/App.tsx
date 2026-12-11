import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { parseProject, type AmProject } from '@web-motion/am-core';
import { createRenderer, type AmRenderer } from '@web-motion/am-render';

export function App() {
  const [project, setProject] = useState<AmProject | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [error, setError] = useState<string>('');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<AmRenderer | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const renderer = createRenderer(canvas);
      rendererRef.current = renderer;
      renderer.clear('#ff000000');
      return () => {
        renderer.dispose();
        rendererRef.current = null;
      };
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    if (project) {
      renderer.resize(project.scene.width, project.scene.height);
      renderer.clear(project.scene.bgcolor);
    } else {
      renderer.resize(540, 960);
      renderer.clear('#ff000000');
    }
  }, [project]);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseProject(text);
      setProject(parsed);
      setFileName(file.name);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="wm-shell">
      <header className="wm-header">
        <div>
          <h1>Web Motion</h1>
          <p className="wm-sub">Alight Motion XML WebGL2 Player (Scaffold)</p>
        </div>
        <label className="wm-upload">
          Open AM XML
          <input type="file" accept=".xml,text/xml,application/xml" onChange={handleFileChange} />
        </label>
      </header>

      {error && <div className="wm-error">{error}</div>}

      <main className="wm-main">
        <section className="wm-stage">
          <div className="wm-canvas-frame">
            <canvas ref={canvasRef} width={540} height={960} />
          </div>
          {project ? (
            <div className="wm-meta">
              <strong>{project.scene.title || fileName}</strong>
              <span>
                {project.scene.width}×{project.scene.height} · {project.scene.fps} fps ·{' '}
                {(project.scene.totalTime / 1000).toFixed(2)}s · {project.scene.bgcolor}
              </span>
              <span>
                {project.layers.length} layers · {project.media.length} media ·{' '}
                {project.bookmarks.length} bookmarks
              </span>
            </div>
          ) : (
            <p className="wm-hint">Pilih file proyek XML Alight Motion untuk melihat struktur scene dan layer.</p>
          )}
        </section>

        <aside className="wm-panel">
          <h2>Layers {project ? `(${project.layers.length})` : ''}</h2>
          {project ? (
            <ul className="wm-layer-list">
              {[...project.layers].reverse().map((layer, idx) => (
                <li key={`${layer.id}-${idx}`} className="wm-layer-item">
                  <div className="wm-layer-top">
                    <span className="wm-badge">{layer.tag}</span>
                    <span className="wm-layer-name">{layer.label || `#${layer.id}`}</span>
                  </div>
                  <div className="wm-layer-sub">
                    <span>
                      {layer.startTime}–{layer.endTime} ms
                    </span>
                    {layer.blending && <span>blend: {layer.blending}</span>}
                    {layer.effectIds.length > 0 && <span>{layer.effectIds.length} fx</span>}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="wm-empty">Belum ada proyek dimuat.</p>
          )}
        </aside>
      </main>
    </div>
  );
}
