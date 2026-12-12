import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  parseProject,
  serializeProject,
  type AmEffect,
  type AmKeyable,
  type AmLayer,
  type AmProject,
  type AmTransform,
  type SolidColor,
} from '@web-motion/am-core';
import {
  createRenderer,
  type AmSceneRenderer,
  type EffectCatalog,
  type LayerRenderState,
  type MediaAssetEntry,
  type RenderStats,
} from '@web-motion/am-render';
import { ViewportStage } from './components/ViewportStage.js';
import { TimelineBar } from './components/TimelineBar.js';
import { LayerInspector } from './components/LayerInspector.js';
import { MediaRelinkModal } from './components/MediaRelinkModal.js';
import { ExportPanel } from './components/ExportPanel.js';

interface LocalAssetsStatus {
  hasCatalog: boolean;
  hasSample: boolean;
  sampleName?: string;
}

function makeStaticKeyable<T>(value: T): AmKeyable<T> {
  return { value, keyframes: [], keyed: false };
}

function parseHexRgba(hex: string | undefined): SolidColor {
  if (!hex) return { r: 0, g: 0, b: 0, a: 1 };
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 8) {
    return {
      a: parseInt(clean.slice(0, 2), 16) / 255,
      r: parseInt(clean.slice(2, 4), 16) / 255,
      g: parseInt(clean.slice(4, 6), 16) / 255,
      b: parseInt(clean.slice(6, 8), 16) / 255,
    };
  }
  if (clean.length === 6) {
    return {
      r: parseInt(clean.slice(0, 2), 16) / 255,
      g: parseInt(clean.slice(2, 4), 16) / 255,
      b: parseInt(clean.slice(4, 6), 16) / 255,
      a: 1,
    };
  }
  return { r: 0, g: 0, b: 0, a: 1 };
}

function makeDefaultTransform(width: number, height: number): AmTransform {
  return {
    location: makeStaticKeyable({ x: width / 2, y: height / 2, z: 0 }),
    pivot: makeStaticKeyable({ x: 0, y: 0 }),
    rotation: makeStaticKeyable(0),
    scale: makeStaticKeyable({ x: 1, y: 1 }),
    skew: makeStaticKeyable({ x: 0, y: 0 }),
    opacity: makeStaticKeyable(1),
    size: makeStaticKeyable(1),
    orientation: makeStaticKeyable(0),
  };
}

/**
 * Ensures parsed output conforms to the canonical AmProject shape whether
 * parseProject comes from the minimal Wave 1 parser or the full Wave 2 parser.
 */
function normalizeParsedProject(raw: unknown): AmProject {
  const input = raw as {
    scene?: Partial<AmProject['scene']>;
    media?: AmProject['media'];
    bookmarks?: number[];
    layers?: Array<Partial<AmLayer>>;
  };
  const sceneIn: Partial<AmProject['scene']> = input.scene ?? {};
  const width = typeof sceneIn.width === 'number' && sceneIn.width > 0 ? sceneIn.width : 540;
  const height = typeof sceneIn.height === 'number' && sceneIn.height > 0 ? sceneIn.height : 960;
  const fps = typeof sceneIn.fps === 'number' && sceneIn.fps > 0 ? sceneIn.fps : 60;
  const bgcolor = sceneIn.bgcolor ?? '#ff000000';

  const normalizedLayers: AmLayer[] = (input.layers ?? []).map((layer, idx) => {
    const effectIds = Array.isArray(layer.effectIds) ? layer.effectIds : [];
    const effects: AmEffect[] = Array.isArray(layer.effects)
      ? layer.effects
      : effectIds.map((id) => ({ id, properties: {}, propertyList: [] }));

    return {
      ...layer,
      tag: layer.tag ?? 'shape',
      id: layer.id ?? String(idx),
      startTime: typeof layer.startTime === 'number' ? layer.startTime : 0,
      endTime: typeof layer.endTime === 'number' ? layer.endTime : 0,
      transform: layer.transform ?? makeDefaultTransform(width, height),
      effects,
      effectIds: effectIds.length > 0 ? effectIds : effects.map((e) => e.id),
      edgeDecorations: Array.isArray(layer.edgeDecorations) ? layer.edgeDecorations : [],
      shapeProperties: layer.shapeProperties ?? {},
      nestedScene: layer.nestedScene ? normalizeParsedProject(layer.nestedScene) : undefined,
    };
  });

  return {
    scene: {
      ...sceneIn,
      title: sceneIn.title ?? '',
      width,
      height,
      fps,
      fphs: typeof sceneIn.fphs === 'number' ? sceneIn.fphs : Math.round(fps * 100),
      totalTime: typeof sceneIn.totalTime === 'number' ? sceneIn.totalTime : 0,
      bgcolor,
      bgcolorRgba: sceneIn.bgcolorRgba ?? parseHexRgba(bgcolor),
    },
    media: Array.isArray(input.media) ? input.media : [],
    bookmarks: Array.isArray(input.bookmarks) ? input.bookmarks : [],
    layers: normalizedLayers,
  };
}

function getUriBasename(uri: string): string {
  const withoutScheme = uri.replace(/^[a-z]+:\/\//i, '').replace(/^am:/i, '');
  const parts = withoutScheme.split(/[\\/]/);
  return parts[parts.length - 1] || uri;
}

function inferMediaKind(mimeOrName?: string): 'image' | 'video' | 'audio' | 'unknown' {
  const s = (mimeOrName ?? '').toLowerCase();
  if (s.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/.test(s)) return 'image';
  if (s.startsWith('video/') || /\.(mp4|webm|mov|mkv|m4v)$/.test(s)) return 'video';
  if (s.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|flac)$/.test(s)) return 'audio';
  return 'unknown';
}

function isValidCatalog(data: unknown): data is EffectCatalog {
  if (typeof data !== 'object' || data === null) return false;
  const candidate = data as Record<string, unknown>;
  return Array.isArray(candidate['effects']) && Array.isArray(candidate['shapes']);
}

export function App() {
  const [project, setProject] = useState<AmProject | null>(null);
  const [rawXml, setRawXml] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [catalog, setCatalog] = useState<EffectCatalog | null>(null);
  const [localStatus, setLocalStatus] = useState<LocalAssetsStatus>({
    hasCatalog: false,
    hasSample: false,
  });

  const [currentTimeMs, setCurrentTimeMs] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [loop, setLoop] = useState<boolean>(true);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [muted, setMuted] = useState<boolean>(false);
  const [checkerboard, setCheckerboard] = useState<boolean>(false);
  const [isRecording, setIsRecording] = useState<boolean>(false);

  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [hiddenOverrides, setHiddenOverrides] = useState<Record<string, boolean>>({});
  const [stats, setStats] = useState<RenderStats | null>(null);
  const [layerStates, setLayerStates] = useState<LayerRenderState[]>([]);
  const [mediaAssets, setMediaAssets] = useState<MediaAssetEntry[]>([]);

  const [showMediaModal, setShowMediaModal] = useState<boolean>(false);
  const [showExportPanel, setShowExportPanel] = useState<boolean>(false);
  const [loadingSample, setLoadingSample] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [toastMessage, setToastMessage] = useState<string>('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<AmSceneRenderer | null>(null);
  const xmlInputRef = useRef<HTMLInputElement | null>(null);
  const catalogInputRef = useRef<HTMLInputElement | null>(null);

  const projectRef = useRef<AmProject | null>(null);
  const currentTimeRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(false);
  const loopRef = useRef<boolean>(true);
  const playbackRateRef = useRef<number>(1);
  const isRecordingRef = useRef<boolean>(false);
  const mediaFallbackMapRef = useRef<Map<string, MediaAssetEntry>>(new Map());
  const toastTimerRef = useRef<number | null>(null);

  projectRef.current = project;
  currentTimeRef.current = currentTimeMs;
  isPlayingRef.current = isPlaying;
  loopRef.current = loop;
  playbackRateRef.current = playbackRate;
  isRecordingRef.current = isRecording;

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage('');
      toastTimerRef.current = null;
    }, 3600);
  }, []);

  const syncMediaAssetsFromRenderer = useCallback((proj: AmProject | null) => {
    const renderer = rendererRef.current;
    const merged = new Map<string, MediaAssetEntry>();

    if (proj) {
      for (const item of proj.media) {
        merged.set(item.uri, {
          uri: item.uri,
          meta: item,
          status: 'missing',
          kind: inferMediaKind(item.type || item.filename || item.uri),
          width: item.width ?? 0,
          height: item.height ?? 0,
        });
      }
    }

    for (const [uri, fallbackEntry] of mediaFallbackMapRef.current.entries()) {
      const existing = merged.get(uri);
      merged.set(uri, existing ? { ...existing, ...fallbackEntry, meta: fallbackEntry.meta ?? existing.meta } : fallbackEntry);
    }

    if (renderer) {
      const liveAssets = renderer.getMediaAssets();
      for (const entry of liveAssets) {
        const existing = merged.get(entry.uri);
        merged.set(entry.uri, existing ? { ...existing, ...entry, meta: entry.meta ?? existing.meta } : entry);
      }
    }

    setMediaAssets(Array.from(merged.values()));
  }, []);

  const renderAtTime = useCallback((timeMs: number, playing: boolean) => {
    const renderer = rendererRef.current;
    const proj = projectRef.current;
    if (!renderer || !proj) return;

    const totalTime = Math.max(0, proj.scene.totalTime);
    const clamped = totalTime > 0 ? Math.min(totalTime, Math.max(0, timeMs)) : 0;

    const frameStats = renderer.renderFrame(clamped);
    const states = renderer.getLayerStates(clamped);
    renderer.syncAudio(clamped, playing, playbackRateRef.current);

    setStats(frameStats);
    setLayerStates(states);
  }, []);

  // Initialize WebGL2 renderer once on mount
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    try {
      const renderer = createRenderer(canvas);
      rendererRef.current = renderer;
      renderer.resize(540, 960);
      renderer.clear('#ff000000');
      return () => {
        renderer.dispose();
        rendererRef.current = null;
      };
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  }, []);

  // Auto-discover local dev assets (/ __local/status & effects-catalog.json)
  useEffect(() => {
    let cancelled = false;

    const probeLocalAssets = async () => {
      try {
        const res = await fetch('/__local/status', { cache: 'no-store' });
        if (!res.ok) return;
        const contentType = res.headers.get('content-type') ?? '';
        if (!contentType.includes('application/json')) return;
        const status = (await res.json()) as LocalAssetsStatus;
        if (cancelled) return;

        setLocalStatus({
          hasCatalog: Boolean(status.hasCatalog),
          hasSample: Boolean(status.hasSample),
          sampleName: status.sampleName,
        });

        if (status.hasCatalog) {
          const catRes = await fetch('/__local/effects-catalog.json', { cache: 'no-store' });
          if (!catRes.ok) return;
          const catJson: unknown = await catRes.json();
          if (cancelled || !isValidCatalog(catJson)) return;

          setCatalog(catJson);
          rendererRef.current?.setCatalog(catJson);
          if (projectRef.current) {
            renderAtTime(currentTimeRef.current, isPlayingRef.current);
          }
        }
      } catch {
        // Strictly optional local dev endpoint — ignore silently in production builds
      }
    };

    void probeLocalAssets();
    return () => {
      cancelled = true;
    };
  }, [renderAtTime]);

  const loadXmlText = useCallback(
    (xmlText: string, sourceName: string) => {
      try {
        const parsed = normalizeParsedProject(parseProject(xmlText));
        const renderer = rendererRef.current;

        mediaFallbackMapRef.current.clear();
        setIsPlaying(false);
        setCurrentTimeMs(0);
        currentTimeRef.current = 0;
        setHiddenOverrides({});
        setSelectedLayerId(parsed.layers[parsed.layers.length - 1]?.id ?? null);
        setProject(parsed);
        projectRef.current = parsed;
        setRawXml(xmlText);
        setFileName(sourceName);
        setErrorMessage('');

        if (renderer) {
          if (catalog) {
            renderer.setCatalog(catalog);
          }
          renderer.resize(
            Math.max(1, parsed.scene.width || 540),
            Math.max(1, parsed.scene.height || 960),
          );
          renderer.setProject(parsed);
          renderer.setCheckerboard(checkerboard);
          renderer.setAudioMuted(muted);
          renderer.clear(parsed.scene.bgcolor);
          const initialStats = renderer.renderFrame(0);
          const initialStates = renderer.getLayerStates(0);
          renderer.syncAudio(0, false, playbackRateRef.current);
          setStats(initialStats);
          setLayerStates(initialStates);
        }

        syncMediaAssetsFromRenderer(parsed);
        showToast(
          `Loaded "${parsed.scene.title || sourceName}" (${parsed.layers.length} layers, ${parsed.media.length} media)`,
        );
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [catalog, checkerboard, muted, showToast, syncMediaAssetsFromRenderer],
  );

  const handleOpenXmlFile = useCallback(
    (file: File) => {
      void file
        .text()
        .then((text) => loadXmlText(text, file.name))
        .catch((err) => setErrorMessage(err instanceof Error ? err.message : String(err)));
    },
    [loadXmlText],
  );

  const handleXmlInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      handleOpenXmlFile(file);
    }
  };

  const handleLoadLocalSample = useCallback(async () => {
    setLoadingSample(true);
    setErrorMessage('');
    try {
      const res = await fetch('/__local/sample.xml', { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`Failed to fetch local sample (${res.status})`);
      }
      const text = await res.text();
      loadXmlText(text, localStatus.sampleName ?? 'prstdap-1182.xml');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingSample(false);
    }
  }, [loadXmlText, localStatus.sampleName]);

  const handleCatalogFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      if (!isValidCatalog(parsed)) {
        throw new Error('Selected JSON is not a valid effects-catalog.json (missing effects/shapes arrays).');
      }
      setCatalog(parsed);
      rendererRef.current?.setCatalog(parsed);
      if (projectRef.current) {
        renderAtTime(currentTimeRef.current, isPlayingRef.current);
      }
      setErrorMessage('');
      showToast(
        `Loaded catalog: ${parsed.effects.length} effects & ${parsed.shapes.length} shapes`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  // Playback requestAnimationFrame loop
  useEffect(() => {
    if (!isPlaying || isRecording || !project) return;

    const totalTime = Math.max(0, project.scene.totalTime);
    if (totalTime <= 0) {
      setIsPlaying(false);
      return;
    }

    let rafId = 0;
    let lastTimestamp = performance.now();

    const tick = (now: number) => {
      if (!isPlayingRef.current || isRecordingRef.current) return;
      const dtMs = Math.min(100, Math.max(0, now - lastTimestamp));
      lastTimestamp = now;

      let nextTime = currentTimeRef.current + dtMs * playbackRateRef.current;

      if (nextTime >= totalTime) {
        if (loopRef.current) {
          nextTime = totalTime > 0 ? nextTime % totalTime : 0;
        } else {
          nextTime = totalTime;
          currentTimeRef.current = nextTime;
          setCurrentTimeMs(nextTime);
          renderAtTime(nextTime, false);
          setIsPlaying(false);
          return;
        }
      }

      currentTimeRef.current = nextTime;
      setCurrentTimeMs(nextTime);
      renderAtTime(nextTime, true);

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      rendererRef.current?.syncAudio(currentTimeRef.current, false, playbackRateRef.current);
    };
  }, [isPlaying, isRecording, project, renderAtTime]);

  const handleSeek = useCallback(
    (timeMs: number) => {
      const proj = projectRef.current;
      if (!proj) return;
      const total = Math.max(0, proj.scene.totalTime);
      const clamped = Math.min(total, Math.max(0, timeMs));
      currentTimeRef.current = clamped;
      setCurrentTimeMs(clamped);
      renderAtTime(clamped, isPlayingRef.current);
    },
    [renderAtTime],
  );

  const handleTogglePlay = useCallback(() => {
    const proj = projectRef.current;
    if (!proj || isRecordingRef.current) return;
    if (!isPlayingRef.current && proj.scene.totalTime > 0 && currentTimeRef.current >= proj.scene.totalTime) {
      currentTimeRef.current = 0;
      setCurrentTimeMs(0);
    }
    setIsPlaying((prev) => !prev);
  }, []);

  const handleStepFrame = useCallback(
    (deltaFrames: number) => {
      const proj = projectRef.current;
      if (!proj || isRecordingRef.current) return;
      setIsPlaying(false);
      const fps = proj.scene.fps > 0 ? proj.scene.fps : 60;
      const frameDuration = 1000 / fps;
      const currentFrame = Math.round(currentTimeRef.current / frameDuration);
      const nextTime = Math.round((currentFrame + deltaFrames) * frameDuration);
      handleSeek(nextTime);
    },
    [handleSeek],
  );

  const handleJumpStart = useCallback(() => {
    if (isRecordingRef.current) return;
    handleSeek(0);
  }, [handleSeek]);

  const handleJumpEnd = useCallback(() => {
    const proj = projectRef.current;
    if (!proj || isRecordingRef.current) return;
    setIsPlaying(false);
    handleSeek(proj.scene.totalTime);
  }, [handleSeek]);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      rendererRef.current?.setAudioMuted(next);
      return next;
    });
  }, []);

  const handleToggleCheckerboard = useCallback(() => {
    setCheckerboard((prev) => {
      const next = !prev;
      rendererRef.current?.setCheckerboard(next);
      if (projectRef.current) {
        renderAtTime(currentTimeRef.current, isPlayingRef.current);
      }
      return next;
    });
  }, [renderAtTime]);

  const handleToggleLayerVisibility = useCallback(
    (layer: AmLayer) => {
      setHiddenOverrides((prev) => {
        const currentHidden = prev[layer.id] !== undefined ? prev[layer.id] : Boolean(layer.hidden);
        const nextHidden = !currentHidden;
        rendererRef.current?.setLayerVisibilityOverride(layer.id, nextHidden);
        if (projectRef.current) {
          renderAtTime(currentTimeRef.current, isPlayingRef.current);
        }
        return {
          ...prev,
          [layer.id]: nextHidden,
        };
      });
    },
    [renderAtTime],
  );

  const handleLinkFile = useCallback(
    async (uri: string, file: File) => {
      const renderer = rendererRef.current;
      if (!renderer) return;
      const entry = await renderer.linkMediaFile(uri, file, file.name);
      // Ensure UI updates cleanly both with real renderer and stub
      const normalizedEntry: MediaAssetEntry = {
        ...entry,
        status: entry.status === 'missing' ? 'linked' : entry.status,
        fileName: entry.fileName || file.name,
        kind: entry.kind !== 'unknown' ? entry.kind : inferMediaKind(file.type || file.name),
      };
      mediaFallbackMapRef.current.set(uri, normalizedEntry);
      syncMediaAssetsFromRenderer(projectRef.current);
      if (projectRef.current) {
        renderAtTime(currentTimeRef.current, isPlayingRef.current);
      }
    },
    [renderAtTime, syncMediaAssetsFromRenderer],
  );

  const handleAutoMatchFiles = useCallback(
    async (files: File[]): Promise<{ matched: number; unmatched: string[] }> => {
      const proj = projectRef.current;
      const renderer = rendererRef.current;
      if (!proj || !renderer || files.length === 0) {
        return { matched: 0, unmatched: files.map((f) => f.name) };
      }

      // Build case-insensitive lookup table: normalized key -> matching URIs
      const keyToUris = new Map<string, string[]>();
      const registerKey = (rawKey: string | undefined, uri: string) => {
        if (!rawKey) return;
        const key = rawKey.trim().toLowerCase();
        if (!key) return;
        const list = keyToUris.get(key) ?? [];
        if (!list.includes(uri)) {
          list.push(uri);
          keyToUris.set(key, list);
        }
      };

      for (const item of proj.media) {
        registerKey(item.filename, item.uri);
        registerKey(item.title, item.uri);
        registerKey(getUriBasename(item.uri), item.uri);
      }

      let matched = 0;
      const unmatched: string[] = [];

      for (const file of files) {
        const lowerName = file.name.trim().toLowerCase();
        const targetUris = keyToUris.get(lowerName);
        if (!targetUris || targetUris.length === 0) {
          unmatched.push(file.name);
          continue;
        }
        for (const uri of targetUris) {
          const entry = await renderer.linkMediaFile(uri, file, file.name);
          mediaFallbackMapRef.current.set(uri, {
            ...entry,
            status: entry.status === 'missing' ? 'linked' : entry.status,
            fileName: entry.fileName || file.name,
            kind: entry.kind !== 'unknown' ? entry.kind : inferMediaKind(file.type || file.name),
          });
        }
        matched += 1;
      }

      syncMediaAssetsFromRenderer(proj);
      renderAtTime(currentTimeRef.current, isPlayingRef.current);
      return { matched, unmatched };
    },
    [renderAtTime, syncMediaAssetsFromRenderer],
  );

  const handleDropMediaFilesOnStage = useCallback(
    (files: File[]) => {
      if (!projectRef.current) {
        showToast('Open an Alight Motion XML project first before dropping media files.');
        return;
      }
      void handleAutoMatchFiles(files).then(({ matched, unmatched }) => {
        if (matched > 0 && unmatched.length === 0) {
          showToast(`Auto-linked ${matched} media file(s).`);
        } else if (matched > 0) {
          showToast(`Auto-linked ${matched} file(s); ${unmatched.length} unmatched — open Media Relink to bind manually.`);
        } else {
          showToast(`No filename match for ${files.length} file(s). Opening Media Relinker…`);
          setShowMediaModal(true);
        }
      });
    },
    [handleAutoMatchFiles, showToast],
  );

  const handleGenerateSyntheticOne = useCallback(
    (uri: string, label?: string) => {
      const renderer = rendererRef.current;
      if (!renderer) return;
      const entry = renderer.generateSyntheticMedia(uri, label);
      mediaFallbackMapRef.current.set(uri, entry);
      syncMediaAssetsFromRenderer(projectRef.current);
      if (projectRef.current) {
        renderAtTime(currentTimeRef.current, isPlayingRef.current);
      }
    },
    [renderAtTime, syncMediaAssetsFromRenderer],
  );

  const handleGenerateSyntheticMissing = useCallback(() => {
    const renderer = rendererRef.current;
    const proj = projectRef.current;
    if (!renderer || !proj) return;

    for (const asset of mediaAssets) {
      if (asset.status === 'missing') {
        const label =
          asset.meta?.filename || asset.meta?.title || getUriBasename(asset.uri);
        const entry = renderer.generateSyntheticMedia(asset.uri, label);
        mediaFallbackMapRef.current.set(asset.uri, entry);
      }
    }

    syncMediaAssetsFromRenderer(proj);
    renderAtTime(currentTimeRef.current, isPlayingRef.current);
  }, [mediaAssets, renderAtTime, syncMediaAssetsFromRenderer]);

  const handleRecordingChange = useCallback((recording: boolean) => {
    setIsRecording(recording);
    if (recording) {
      setIsPlaying(false);
    }
  }, []);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (showMediaModal) {
          setShowMediaModal(false);
          return;
        }
        if (showExportPanel && !isRecordingRef.current) {
          setShowExportPanel(false);
          return;
        }
      }

      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (showMediaModal || showExportPanel || isRecordingRef.current) return;
      if (!projectRef.current) return;

      if (event.code === 'Space') {
        event.preventDefault();
        handleTogglePlay();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        handleStepFrame(event.shiftKey ? -10 : -1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        handleStepFrame(event.shiftKey ? 10 : 1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        handleJumpStart();
      } else if (event.key === 'End') {
        event.preventDefault();
        handleJumpEnd();
      } else if (event.key === 'm' || event.key === 'M') {
        event.preventDefault();
        handleToggleMute();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    showMediaModal,
    showExportPanel,
    handleTogglePlay,
    handleStepFrame,
    handleJumpStart,
    handleJumpEnd,
    handleToggleMute,
  ]);

  const mediaSummary = useMemo(() => {
    let linked = 0;
    let synthetic = 0;
    let missing = 0;
    for (const item of mediaAssets) {
      if (item.status === 'linked') linked += 1;
      else if (item.status === 'synthetic') synthetic += 1;
      else missing += 1;
    }
    return {
      linked,
      synthetic,
      missing,
      resolved: linked + synthetic,
      total: mediaAssets.length,
    };
  }, [mediaAssets]);

  const mediaPillClass =
    mediaSummary.total === 0
      ? ''
      : mediaSummary.missing > 0
        ? 'is-warn'
        : mediaSummary.synthetic > 0 && mediaSummary.linked < mediaSummary.total
          ? 'is-cyan'
          : 'is-ok';

  return (
    <div className="wm-shell">
      {/* Top Studio Toolbar */}
      <header className="wm-toolbar">
        <div className="wm-toolbar-left">
          <div className="wm-brand">
            <span className="wm-brand-mark">WM</span>
            <span className="wm-brand-name">Web Motion</span>
            <span className="wm-brand-tag">WebGL2</span>
          </div>

          {project && (
            <>
              <div className="wm-divider" />
              <div className="wm-project-crumb">
                <span
                  className="wm-project-title"
                  title={project.scene.title || fileName}
                >
                  {project.scene.title || fileName}
                </span>
                <span className="wm-project-specs wm-mono">
                  {project.scene.width}×{project.scene.height} · {project.scene.fps}fps
                </span>
              </div>
            </>
          )}
        </div>

        <div className="wm-toolbar-right">
          <button
            type="button"
            className="wm-btn wm-btn-primary"
            onClick={() => xmlInputRef.current?.click()}
          >
            Open XML
          </button>
          <input
            ref={xmlInputRef}
            type="file"
            accept=".xml,text/xml,application/xml"
            className="wm-hidden-input"
            onChange={handleXmlInputChange}
          />

          {localStatus.hasSample && (
            <button
              type="button"
              className="wm-btn wm-btn-accent-outline"
              disabled={loadingSample}
              onClick={() => void handleLoadLocalSample()}
              title={`Load local sample ${localStatus.sampleName ?? 'prstdap-1182.xml'}`}
            >
              {loadingSample ? 'Loading…' : 'Load Local Sample'}
            </button>
          )}

          <button
            type="button"
            className={`wm-pill wm-mono ${catalog ? 'is-ok' : 'is-warn'}`}
            onClick={() => catalogInputRef.current?.click()}
            title={
              catalog
                ? `${catalog.effects.length} effects & ${catalog.shapes.length} shapes loaded — click to load another effects-catalog.json`
                : 'No effect catalog loaded — click to load local effects-catalog.json'
            }
          >
            <span className="wm-status-dot" />
            {catalog ? `${catalog.effects.length} FX Ready` : 'No Catalog'}
          </button>
          <input
            ref={catalogInputRef}
            type="file"
            accept=".json,application/json"
            className="wm-hidden-input"
            onChange={(e) => void handleCatalogFileChange(e)}
          />

          <button
            type="button"
            className={`wm-pill wm-mono ${mediaPillClass}`}
            disabled={!project}
            onClick={() => setShowMediaModal(true)}
            title="Manage and relink project media assets"
          >
            <span
              className={`wm-status-dot ${mediaSummary.missing > 0 ? 'is-pulse' : ''}`}
            />
            {project
              ? mediaSummary.total === 0
                ? '0 Media'
                : `${mediaSummary.resolved}/${mediaSummary.total} linked`
              : 'Media'}
          </button>

          <button
            type="button"
            className="wm-btn"
            disabled={!project}
            onClick={() => setShowExportPanel(true)}
            title="Export PNG snapshot, WebM video, or project XML"
          >
            Export
          </button>
        </div>
      </header>

      {/* Center Viewport + Right Inspector */}
      <main className="wm-workspace">
        <ViewportStage
          canvasRef={canvasRef}
          project={project}
          projectName={project?.scene.title || fileName}
          stats={stats}
          currentTimeMs={currentTimeMs}
          checkerboard={checkerboard}
          hasLocalSample={localStatus.hasSample}
          sampleName={localStatus.sampleName}
          isRecording={isRecording}
          onToggleCheckerboard={handleToggleCheckerboard}
          onOpenXmlFile={handleOpenXmlFile}
          onDropMediaFiles={handleDropMediaFilesOnStage}
          onLoadLocalSample={() => void handleLoadLocalSample()}
        />

        <LayerInspector
          project={project}
          catalog={catalog}
          layerStates={layerStates}
          currentTimeMs={currentTimeMs}
          selectedLayerId={selectedLayerId}
          hiddenOverrides={hiddenOverrides}
          onSelectLayer={setSelectedLayerId}
          onToggleVisibility={handleToggleLayerVisibility}
          onSeek={handleSeek}
        />
      </main>

      {/* Bottom NLE Timeline Dock */}
      <TimelineBar
        project={project}
        currentTimeMs={currentTimeMs}
        isPlaying={isPlaying}
        loop={loop}
        playbackRate={playbackRate}
        muted={muted}
        selectedLayerId={selectedLayerId}
        hiddenOverrides={hiddenOverrides}
        onSeek={handleSeek}
        onTogglePlay={handleTogglePlay}
        onStepFrame={handleStepFrame}
        onJumpStart={handleJumpStart}
        onJumpEnd={handleJumpEnd}
        onToggleLoop={() => setLoop((prev) => !prev)}
        onChangePlaybackRate={setPlaybackRate}
        onToggleMute={handleToggleMute}
        onSelectLayer={setSelectedLayerId}
      />

      {/* Media Relinker Modal */}
      <MediaRelinkModal
        open={showMediaModal}
        project={project}
        mediaAssets={mediaAssets}
        onClose={() => setShowMediaModal(false)}
        onLinkFile={handleLinkFile}
        onAutoMatchFiles={handleAutoMatchFiles}
        onGenerateSyntheticMissing={handleGenerateSyntheticMissing}
        onGenerateSyntheticOne={handleGenerateSyntheticOne}
      />

      {/* Export Modal Panel */}
      <ExportPanel
        open={showExportPanel}
        project={project}
        rawXml={rawXml}
        fileName={fileName}
        canvasRef={canvasRef}
        rendererRef={rendererRef}
        currentTimeMs={currentTimeMs}
        onClose={() => setShowExportPanel(false)}
        onRecordingChange={handleRecordingChange}
        onSeek={handleSeek}
        onSerializeXml={serializeProject}
      />

      {/* Floating Toasts / Errors */}
      {(errorMessage || toastMessage) && (
        <div className="wm-toast-stack" role="status" aria-live="polite">
          {errorMessage && (
            <div className="wm-toast is-error">
              <span>{errorMessage}</span>
              <button
                type="button"
                className="wm-icon-btn"
                onClick={() => setErrorMessage('')}
                aria-label="Dismiss error"
              >
                ✕
              </button>
            </div>
          )}
          {toastMessage && (
            <div className="wm-toast is-info">
              <span>{toastMessage}</span>
              <button
                type="button"
                className="wm-icon-btn"
                onClick={() => setToastMessage('')}
                aria-label="Dismiss message"
              >
                ✕
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
