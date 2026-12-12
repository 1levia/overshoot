import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  EditorHistory,
  SOLID_WHITE,
  addEffectToLayer,
  addLayer,
  createBlankProject,
  deleteEffectPropertyKeyframe,
  deleteLayer,
  deleteTransformKeyframe,
  duplicateLayer,
  frameNumberFromTime,
  layerFractionalTime,
  parseAmColor,
  parseProject,
  removeEffectFromLayer,
  reorderEffectOnLayer,
  reorderLayer,
  serializeProject,
  splitLayerAtTime,
  timeFromFrameNumber,
  toggleBookmark,
  toggleEffectHidden,
  toggleEffectPropertyKeyframeAtTime,
  toggleFillColorKeyframeAtTime,
  toggleTransformKeyframeAtTime,
  updateEffectPropertyAtTime,
  updateEffectPropertyEasing,
  updateFillColorAtTime,
  updateLayerMeta,
  updateLayerText,
  updateLayerTiming,
  updateSceneSettings,
  updateTransformEasing,
  updateTransformPropertyAtTime,
  type AmEffect,
  type AmKeyable,
  type AmLayer,
  type AmProject,
  type AmProperty,
  type AmPropertyType,
  type AmPropertyValue,
  type AmTransform,
  type SolidColor,
} from '@web-motion/am-core';
import {
  createRenderer,
  type AmSceneRenderer,
  type EffectCatalog,
  type EffectCatalogEntry,
  type EffectParamDef,
  type LayerRenderState,
  type MediaAssetEntry,
  type RenderStats,
} from '@web-motion/am-render';
import type {
  CurveEditorTarget,
  NewLayerPreset,
  ProjectEditorActions,
  SceneSettingsPatch,
} from './editorTypes.js';
import { ViewportStage } from './components/ViewportStage.js';
import { TimelineBar } from './components/TimelineBar.js';
import { LayerInspector } from './components/LayerInspector.js';
import { MediaRelinkModal } from './components/MediaRelinkModal.js';
import { ExportPanel } from './components/ExportPanel.js';
import { CurveEditorModal } from './components/CurveEditorModal.js';
import { AddEffectModal } from './components/AddEffectModal.js';
import { SceneSettingsModal } from './components/SceneSettingsModal.js';

function catalogParamToProperty(def: EffectParamDef): AmProperty | null {
  if (def.kind === 'texture' || def.kind === 'tip' || def.kind === 'section' || !def.id) {
    return null;
  }
  const raw = (def.default ?? def.value ?? '').trim();
  let type: AmPropertyType = 'float';
  let rawType = 'float';
  let value: AmPropertyValue = 0;

  if (def.kind === 'switch') {
    type = 'bool';
    rawType = 'bool';
    value = raw === 'true' || raw === '1';
  } else if (def.kind === 'selector') {
    type = 'int';
    rawType = 'int';
    const n = Number(raw);
    value = Number.isFinite(n) ? Math.round(n) : 0;
  } else if (def.kind === 'color') {
    type = 'color';
    rawType = 'color';
    value = parseAmColor(raw || '#ffffffff', SOLID_WHITE);
  } else if (def.kind === 'point') {
    type = 'vec2';
    rawType = 'vec2';
    const parts = raw.split(',').map((s) => Number(s.trim()));
    value = {
      x: Number.isFinite(parts[0]) ? parts[0]! : 0,
      y: Number.isFinite(parts[1]) ? parts[1]! : 0,
    };
  } else if (def.kind === 'xyz' || def.kind === 'hue-disc') {
    type = 'vec3';
    rawType = 'vec3';
    const parts = raw.split(',').map((s) => Number(s.trim()));
    value = {
      x: Number.isFinite(parts[0]) ? parts[0]! : 0,
      y: Number.isFinite(parts[1]) ? parts[1]! : 0,
      z: Number.isFinite(parts[2]) ? parts[2]! : 0,
    };
  } else if (def.kind === 'orient') {
    type = 'quat';
    rawType = 'quat';
    const parts = raw.split(',').map((s) => Number(s.trim()));
    value = {
      x: Number.isFinite(parts[0]) ? parts[0]! : 0,
      y: Number.isFinite(parts[1]) ? parts[1]! : 0,
      z: Number.isFinite(parts[2]) ? parts[2]! : 0,
      w: Number.isFinite(parts[3]) ? parts[3]! : 1,
    };
  } else {
    const n = Number(raw);
    value = Number.isFinite(n) ? n : 0;
  }

  return {
    name: def.id,
    type,
    rawType,
    value,
    rawValue: raw || undefined,
    keyframes: [],
    keyed: false,
  };
}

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
  const [showSceneSettings, setShowSceneSettings] = useState<boolean>(false);
  const [addEffectLayerId, setAddEffectLayerId] = useState<string | null>(null);
  const [curveTarget, setCurveTarget] = useState<CurveEditorTarget | null>(null);
  const [hasEdits, setHasEdits] = useState<boolean>(false);
  const [historyMeta, setHistoryMeta] = useState<{ canUndo: boolean; canRedo: boolean }>({
    canUndo: false,
    canRedo: false,
  });
  const [loadingSample, setLoadingSample] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [toastMessage, setToastMessage] = useState<string>('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<AmSceneRenderer | null>(null);
  const historyRef = useRef<EditorHistory<AmProject> | null>(null);
  const xmlInputRef = useRef<HTMLInputElement | null>(null);
  const catalogInputRef = useRef<HTMLInputElement | null>(null);

  const projectRef = useRef<AmProject | null>(null);
  const currentTimeRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(false);
  const loopRef = useRef<boolean>(true);
  const playbackRateRef = useRef<number>(1);
  const isRecordingRef = useRef<boolean>(false);
  const checkerboardRef = useRef<boolean>(false);
  const hiddenOverridesRef = useRef<Record<string, boolean>>({});
  const mediaFallbackMapRef = useRef<Map<string, MediaAssetEntry>>(new Map());
  const toastTimerRef = useRef<number | null>(null);

  projectRef.current = project;
  currentTimeRef.current = currentTimeMs;
  isPlayingRef.current = isPlaying;
  loopRef.current = loop;
  playbackRateRef.current = playbackRate;
  isRecordingRef.current = isRecording;
  checkerboardRef.current = checkerboard;
  hiddenOverridesRef.current = hiddenOverrides;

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
      const renderer = createRenderer(canvas, {
        onAsyncFrameReady: (frameStats) => {
          setStats(frameStats);
        },
      });
      rendererRef.current = renderer;
      renderer.resize(540, 960);
      renderer.clear('#ff000000');

      const handleVisibilityChange = () => {
        if (document.hidden || !projectRef.current || isPlayingRef.current || isRecordingRef.current) {
          return;
        }
        const refreshed = renderer.renderFrame(currentTimeRef.current);
        setStats(refreshed);
      };
      document.addEventListener('visibilitychange', handleVisibilityChange);

      return () => {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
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
        historyRef.current = new EditorHistory<AmProject>(parsed, 120);
        setHistoryMeta({ canUndo: false, canRedo: false });
        setHasEdits(false);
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
      const fphs = proj.scene.fphs > 0 ? proj.scene.fphs : Math.round(fps * 100);
      const currentFrame = frameNumberFromTime(currentTimeRef.current, fphs);
      const targetFrame = Math.max(0, currentFrame + deltaFrames);
      const nextTime = timeFromFrameNumber(targetFrame, fphs);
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
    const next = !checkerboardRef.current;
    checkerboardRef.current = next;
    setCheckerboard(next);
    rendererRef.current?.setCheckerboard(next);
    if (projectRef.current) {
      renderAtTime(currentTimeRef.current, isPlayingRef.current);
    }
  }, [renderAtTime]);

  const handleToggleLayerVisibility = useCallback(
    (layer: AmLayer) => {
      const prevMap = hiddenOverridesRef.current;
      const currentHidden = prevMap[layer.id] !== undefined ? prevMap[layer.id] : Boolean(layer.hidden);
      const nextHidden = !currentHidden;
      const nextMap = { ...prevMap, [layer.id]: nextHidden };
      hiddenOverridesRef.current = nextMap;
      setHiddenOverrides(nextMap);
      rendererRef.current?.setLayerVisibilityOverride(layer.id, nextHidden);
      if (projectRef.current) {
        renderAtTime(currentTimeRef.current, isPlayingRef.current);
      }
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

  const syncHistoryMeta = useCallback(() => {
    const h = historyRef.current;
    setHistoryMeta({
      canUndo: Boolean(h?.canUndo),
      canRedo: Boolean(h?.canRedo),
    });
  }, []);

  const applyEditedProject = useCallback(
    (next: AmProject, recordHistory: boolean, txKey?: string) => {
      if (recordHistory) {
        if (!historyRef.current) {
          historyRef.current = new EditorHistory<AmProject>(next, 120);
        } else {
          historyRef.current.push(next, txKey);
        }
        syncHistoryMeta();
      }
      setHasEdits(true);
      setProject(next);
      projectRef.current = next;

      const renderer = rendererRef.current;
      if (renderer) {
        renderer.updateProject(next);
        const clamped =
          next.scene.totalTime > 0
            ? Math.min(next.scene.totalTime, Math.max(0, currentTimeRef.current))
            : 0;
        if (clamped !== currentTimeRef.current) {
          currentTimeRef.current = clamped;
          setCurrentTimeMs(clamped);
        }
        const frameStats = renderer.renderFrame(clamped);
        const states = renderer.getLayerStates(clamped);
        renderer.syncAudio(clamped, isPlayingRef.current, playbackRateRef.current);
        setStats(frameStats);
        setLayerStates(states);
      }
    },
    [syncHistoryMeta],
  );

  const commitProjectEdit = useCallback(
    (next: AmProject, txKey?: string) => {
      applyEditedProject(next, true, txKey);
    },
    [applyEditedProject],
  );

  const handleUndo = useCallback(() => {
    const h = historyRef.current;
    if (!h || !h.canUndo) return;
    const prev = h.undo();
    if (prev) {
      syncHistoryMeta();
      applyEditedProject(prev, false);
      showToast('Undo');
    }
  }, [applyEditedProject, showToast, syncHistoryMeta]);

  const handleRedo = useCallback(() => {
    const h = historyRef.current;
    if (!h || !h.canRedo) return;
    const next = h.redo();
    if (next) {
      syncHistoryMeta();
      applyEditedProject(next, false);
      showToast('Redo');
    }
  }, [applyEditedProject, showToast, syncHistoryMeta]);

  const handleCreateBlankProject = useCallback(() => {
    const blank = createBlankProject({
      title: 'Untitled Project',
      width: 1080,
      height: 1920,
      fps: 60,
      totalTime: 5000,
      bgcolor: '#ff0b0e14',
    });
    const withStarter = addLayer(blank, 'text', 0);
    const proj = updateLayerText(withStarter.project, withStarter.layerId, {
      content: 'Web Motion',
      fontSize: 36,
    });
    const renderer = rendererRef.current;

    mediaFallbackMapRef.current.clear();
    setIsPlaying(false);
    setCurrentTimeMs(0);
    currentTimeRef.current = 0;
    setHiddenOverrides({});
    setSelectedLayerId(withStarter.layerId);
    historyRef.current = new EditorHistory<AmProject>(proj, 120);
    setHistoryMeta({ canUndo: false, canRedo: false });
    setHasEdits(true);
    setProject(proj);
    projectRef.current = proj;
    setRawXml(null);
    setFileName('untitled.xml');
    setErrorMessage('');

    if (renderer) {
      if (catalog) renderer.setCatalog(catalog);
      renderer.setProject(proj);
      renderer.setCheckerboard(checkerboard);
      renderer.setAudioMuted(muted);
      const initialStats = renderer.renderFrame(0);
      const initialStates = renderer.getLayerStates(0);
      setStats(initialStats);
      setLayerStates(initialStates);
    }

    syncMediaAssetsFromRenderer(proj);
    showToast('Created blank 1080×1920 · 60fps project');
  }, [catalog, checkerboard, muted, showToast, syncMediaAssetsFromRenderer]);

  const editorActions = useMemo<ProjectEditorActions>(
    () => ({
      addLayer(preset: NewLayerPreset) {
        const proj = projectRef.current;
        if (!proj) return;
        const { project: next, layerId } = addLayer(proj, preset, Math.round(currentTimeRef.current));
        commitProjectEdit(next);
        setSelectedLayerId(layerId);
        showToast(`Added ${preset} layer`);
      },
      duplicateLayer(layerId: string) {
        const proj = projectRef.current;
        if (!proj) return;
        const res = duplicateLayer(proj, layerId);
        if (!res) return;
        commitProjectEdit(res.project);
        setSelectedLayerId(res.layerId);
        showToast('Duplicated layer');
      },
      deleteLayer(layerId: string) {
        const proj = projectRef.current;
        if (!proj) return;
        const next = deleteLayer(proj, layerId);
        commitProjectEdit(next);
        setSelectedLayerId((cur) =>
          cur === layerId ? (next.layers[next.layers.length - 1]?.id ?? null) : cur,
        );
        showToast('Deleted layer');
      },
      reorderLayer(layerId: string, direction) {
        const proj = projectRef.current;
        if (!proj) return;
        const next = reorderLayer(proj, layerId, direction);
        commitProjectEdit(next);
      },
      updateLayerMeta(layerId, patch, txKey) {
        const proj = projectRef.current;
        if (!proj) return;
        commitProjectEdit(updateLayerMeta(proj, layerId, patch), txKey);
      },
      updateLayerText(layerId, patch, txKey) {
        const proj = projectRef.current;
        if (!proj) return;
        commitProjectEdit(updateLayerText(proj, layerId, patch), txKey);
      },
      updateLayerTiming(layerId, startTime, endTime, preserveKeyframesInSceneTime, txKey) {
        const proj = projectRef.current;
        if (!proj) return;
        commitProjectEdit(
          updateLayerTiming(proj, layerId, startTime, endTime, preserveKeyframesInSceneTime),
          txKey,
        );
      },
      splitLayerAtTime(layerId, splitTimeMs) {
        const proj = projectRef.current;
        if (!proj) return;
        const res = splitLayerAtTime(proj, layerId, splitTimeMs);
        if (!res) {
          showToast('Move playhead strictly inside layer bounds to split');
          return;
        }
        commitProjectEdit(res.project);
        setSelectedLayerId(res.secondLayerId);
        showToast(`Split layer at ${Math.round(splitTimeMs)} ms`);
      },
      updateTransformProp(layerId, prop, value, txKey) {
        const proj = projectRef.current;
        if (!proj) return;
        const layer = proj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitProjectEdit(updateTransformPropertyAtTime(proj, layerId, prop, t, value), txKey);
      },
      toggleTransformKeyframe(layerId, prop, evaluatedValue) {
        const proj = projectRef.current;
        if (!proj) return;
        const layer = proj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitProjectEdit(toggleTransformKeyframeAtTime(proj, layerId, prop, t, evaluatedValue));
      },
      updateFillColor(layerId, color, txKey) {
        const proj = projectRef.current;
        if (!proj) return;
        const layer = proj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitProjectEdit(updateFillColorAtTime(proj, layerId, t, color), txKey);
      },
      toggleFillColorKeyframe(layerId, evaluatedColor) {
        const proj = projectRef.current;
        if (!proj) return;
        const layer = proj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitProjectEdit(toggleFillColorKeyframeAtTime(proj, layerId, t, evaluatedColor));
      },
      openAddEffectModal(layerId) {
        setAddEffectLayerId(layerId);
      },
      removeEffect(layerId, effectIndex) {
        const proj = projectRef.current;
        if (!proj) return;
        commitProjectEdit(removeEffectFromLayer(proj, layerId, effectIndex));
      },
      toggleEffectHidden(layerId, effectIndex) {
        const proj = projectRef.current;
        if (!proj) return;
        commitProjectEdit(toggleEffectHidden(proj, layerId, effectIndex));
      },
      reorderEffect(layerId, fromIndex, toIndex) {
        const proj = projectRef.current;
        if (!proj) return;
        commitProjectEdit(reorderEffectOnLayer(proj, layerId, fromIndex, toIndex));
      },
      updateEffectParam(layerId, effectIndex, propName, rawType, value, txKey) {
        const proj = projectRef.current;
        if (!proj) return;
        const layer = proj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitProjectEdit(
          updateEffectPropertyAtTime(proj, layerId, effectIndex, propName, rawType, t, value),
          txKey,
        );
      },
      toggleEffectParamKeyframe(layerId, effectIndex, propName, rawType, evaluatedValue) {
        const proj = projectRef.current;
        if (!proj) return;
        const layer = proj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitProjectEdit(
          toggleEffectPropertyKeyframeAtTime(
            proj,
            layerId,
            effectIndex,
            propName,
            rawType,
            t,
            evaluatedValue,
          ),
        );
      },
      openCurveEditor(target) {
        setCurveTarget(target);
      },
      deleteKeyframe(layerId, targetKind, propName, kfIndex, effectIndex) {
        const proj = projectRef.current;
        if (!proj) return;
        if (targetKind === 'transform') {
          if (
            propName === 'location' ||
            propName === 'pivot' ||
            propName === 'rotation' ||
            propName === 'scale' ||
            propName === 'skew' ||
            propName === 'opacity'
          ) {
            commitProjectEdit(deleteTransformKeyframe(proj, layerId, propName, kfIndex));
          }
        } else if (effectIndex !== undefined) {
          commitProjectEdit(
            deleteEffectPropertyKeyframe(proj, layerId, effectIndex, propName, kfIndex),
          );
        }
      },
      toggleBookmarkAtTime(timeMs) {
        const proj = projectRef.current;
        if (!proj) return;
        commitProjectEdit(toggleBookmark(proj, timeMs));
      },
      openSceneSettings() {
        setShowSceneSettings(true);
      },
    }),
    [commitProjectEdit, showToast],
  );

  const handleApplyCurveEasing = useCallback(
    (easing: string) => {
      const proj = projectRef.current;
      const target = curveTarget;
      if (!proj || !target) return;
      if (target.targetKind === 'transform') {
        const p = target.propName;
        if (
          p === 'location' ||
          p === 'pivot' ||
          p === 'rotation' ||
          p === 'scale' ||
          p === 'skew' ||
          p === 'opacity'
        ) {
          commitProjectEdit(updateTransformEasing(proj, target.layerId, p, target.kfIndex, easing));
        }
      } else if (target.effectIndex !== undefined) {
        commitProjectEdit(
          updateEffectPropertyEasing(
            proj,
            target.layerId,
            target.effectIndex,
            target.propName,
            target.kfIndex,
            easing,
          ),
        );
      }
      setCurveTarget(null);
      showToast(`Updated easing curve`);
    },
    [commitProjectEdit, curveTarget, showToast],
  );

  const handleSelectAddEffect = useCallback(
    (entry: EffectCatalogEntry) => {
      const proj = projectRef.current;
      const layerId = addEffectLayerId;
      if (!proj || !layerId) return;
      const defaultProps = entry.params
        .map(catalogParamToProperty)
        .filter((p): p is AmProperty => p !== null);
      commitProjectEdit(addEffectToLayer(proj, layerId, entry.id, defaultProps));
      setAddEffectLayerId(null);
      showToast(`Added "${entry.name || entry.id}"`);
    },
    [addEffectLayerId, commitProjectEdit, showToast],
  );

  const handleApplySceneSettings = useCallback(
    (patch: SceneSettingsPatch) => {
      const proj = projectRef.current;
      if (!proj) return;
      commitProjectEdit(updateSceneSettings(proj, patch));
      setShowSceneSettings(false);
      showToast('Updated scene settings');
    },
    [commitProjectEdit, showToast],
  );

  const selectedLayerState = useMemo(
    () => (selectedLayerId ? layerStates.find((s) => s.id === selectedLayerId) ?? null : null),
    [layerStates, selectedLayerId],
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (curveTarget) {
          setCurveTarget(null);
          return;
        }
        if (addEffectLayerId) {
          setAddEffectLayerId(null);
          return;
        }
        if (showSceneSettings) {
          setShowSceneSettings(false);
          return;
        }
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

      if (
        curveTarget ||
        addEffectLayerId ||
        showSceneSettings ||
        showMediaModal ||
        showExportPanel ||
        isRecordingRef.current
      ) {
        return;
      }
      if (!projectRef.current) return;

      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }
      if (mod && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        handleRedo();
        return;
      }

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
    curveTarget,
    addEffectLayerId,
    showSceneSettings,
    showMediaModal,
    showExportPanel,
    handleUndo,
    handleRedo,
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
              <button
                type="button"
                className="wm-project-crumb"
                onClick={() => setShowSceneSettings(true)}
                title="Click to edit Scene Settings (resolution, FPS, duration, background)"
              >
                <span
                  className="wm-project-title"
                  title={project.scene.title || fileName}
                >
                  {project.scene.title || fileName}
                </span>
                <span className="wm-project-specs wm-mono">
                  {project.scene.width}×{project.scene.height} · {project.scene.fps}fps
                </span>
              </button>
            </>
          )}
        </div>

        <div className="wm-toolbar-right">
          {project && (
            <>
              <button
                type="button"
                className="wm-btn"
                disabled={!historyMeta.canUndo}
                onClick={handleUndo}
                title="Undo (Ctrl+Z)"
                aria-label="Undo"
              >
                ↶
              </button>
              <button
                type="button"
                className="wm-btn"
                disabled={!historyMeta.canRedo}
                onClick={handleRedo}
                title="Redo (Ctrl+Shift+Z)"
                aria-label="Redo"
              >
                ↷
              </button>
            </>
          )}

          <button
            type="button"
            className="wm-btn"
            onClick={handleCreateBlankProject}
            title="Create a new blank Alight Motion project"
          >
            + New
          </button>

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
          selectedLayerId={selectedLayerId}
          selectedLayerState={selectedLayerState}
          editor={editorActions}
          onSelectLayer={setSelectedLayerId}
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
          editor={editorActions}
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
        editor={editorActions}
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
        rawXml={hasEdits ? null : rawXml}
        fileName={fileName}
        canvasRef={canvasRef}
        rendererRef={rendererRef}
        currentTimeMs={currentTimeMs}
        onClose={() => setShowExportPanel(false)}
        onRecordingChange={handleRecordingChange}
        onSeek={handleSeek}
        onSerializeXml={serializeProject}
      />

      {/* Easing & Cubic Bezier Curve Graph Editor */}
      <CurveEditorModal
        open={curveTarget !== null}
        target={curveTarget}
        onApply={handleApplyCurveEasing}
        onClose={() => setCurveTarget(null)}
      />

      {/* Searchable 315-Effect Browser */}
      <AddEffectModal
        open={addEffectLayerId !== null}
        catalog={catalog}
        onSelectEffect={handleSelectAddEffect}
        onClose={() => setAddEffectLayerId(null)}
      />

      {/* Scene Settings Modal */}
      <SceneSettingsModal
        open={showSceneSettings}
        project={project}
        onApply={handleApplySceneSettings}
        onClose={() => setShowSceneSettings(false)}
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
