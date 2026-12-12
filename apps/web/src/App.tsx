import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  EditorHistory,
  SOLID_WHITE,
  addEffectToLayer,
  addLayer,
  addMediaLayer,
  createBlankProject,
  createEmbedSceneGroup,
  deleteEffectPropertyKeyframe,
  deleteLayer,
  deleteTransformKeyframe,
  duplicateLayer,
  frameNumberFromTime,
  getSceneAtPath,
  layerFractionalTime,
  parseAmColor,
  parseProject,
  pasteEffectToLayer,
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
  ungroupEmbedScene,
  updateEffectPropertyAtTime,
  updateEffectPropertyEasing,
  updateFillColorAtTime,
  updateLayerMeta,
  updateLayerText,
  updateLayerTiming,
  updateSceneAtPath,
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
  CustomFontOption,
  NewLayerPreset,
  ProjectEditorActions,
  SceneSettingsPatch,
} from './editorTypes.js';
import { ViewportStage } from './components/ViewportStage.js';
import { TimelineBar } from './components/TimelineBar.js';
import { editTimelineKeyframe } from './timelineKeyframes.js';
import { LayerInspector } from './components/LayerInspector.js';
import { MediaRelinkModal } from './components/MediaRelinkModal.js';
import { ExportPanel } from './components/ExportPanel.js';
import { CurveEditorModal } from './components/CurveEditorModal.js';
import { AddEffectModal } from './components/AddEffectModal.js';
import { SceneSettingsModal } from './components/SceneSettingsModal.js';
import { ProjectLibraryModal } from './components/ProjectLibraryModal.js';
import {
  deleteCustomFont,
  deleteSavedProject,
  generateLibraryId,
  listCustomFonts,
  listProjectMediaBlobs,
  listSavedProjects,
  saveCustomFont,
  saveProjectMediaBlob,
  saveProjectRecord,
  type SavedFontRecord,
  type SavedProjectRecord,
} from './storage/projectLibraryDb.js';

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

function captureCanvasThumbnail(canvas: HTMLCanvasElement | null): string | undefined {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return undefined;
  try {
    const maxDim = 256;
    const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
    const thumb = document.createElement('canvas');
    thumb.width = Math.max(2, Math.round(canvas.width * scale));
    thumb.height = Math.max(2, Math.round(canvas.height * scale));
    const ctx = thumb.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(canvas, 0, 0, thumb.width, thumb.height);
    return thumb.toDataURL('image/jpeg', 0.72);
  } catch {
    return undefined;
  }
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
  const [showLibraryModal, setShowLibraryModal] = useState<boolean>(false);
  const [addEffectLayerId, setAddEffectLayerId] = useState<string | null>(null);
  const [curveTarget, setCurveTarget] = useState<CurveEditorTarget | null>(null);
  const [scenePath, setScenePath] = useState<string[]>([]);
  const [copiedEffect, setCopiedEffect] = useState<AmEffect | null>(null);
  const [copiedCurve, setCopiedCurve] = useState<string | null>(null);
  const [waveformRevision, setWaveformRevision] = useState<number>(0);

  const [savedProjects, setSavedProjects] = useState<SavedProjectRecord[]>([]);
  const [savedFonts, setSavedFonts] = useState<SavedFontRecord[]>([]);
  const [activeLibraryId, setActiveLibraryId] = useState<string | null>(null);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);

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
  const activeProjectRef = useRef<AmProject | null>(null);
  const scenePathRef = useRef<string[]>([]);
  const activeLibraryIdRef = useRef<string | null>(null);
  const fileNameRef = useRef<string>('');
  const copiedEffectRef = useRef<AmEffect | null>(null);
  const currentTimeRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(false);
  const loopRef = useRef<boolean>(true);
  const playbackRateRef = useRef<number>(1);
  const isRecordingRef = useRef<boolean>(false);
  const checkerboardRef = useRef<boolean>(false);
  const hiddenOverridesRef = useRef<Record<string, boolean>>({});
  const mediaFallbackMapRef = useRef<Map<string, MediaAssetEntry>>(new Map());
  const toastTimerRef = useRef<number | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);

  const activeSceneInfo = useMemo(
    () => (project ? getSceneAtPath(project, scenePath) : null),
    [project, scenePath],
  );
  const activeProject = activeSceneInfo?.project ?? project;
  const sceneBreadcrumbs = activeSceneInfo?.breadcrumbs ?? [];

  projectRef.current = project;
  activeProjectRef.current = activeProject;
  scenePathRef.current = scenePath;
  activeLibraryIdRef.current = activeLibraryId;
  fileNameRef.current = fileName;
  copiedEffectRef.current = copiedEffect;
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
    const proj = activeProjectRef.current;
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
        onAudioDecoded: () => {
          setWaveformRevision((rev) => rev + 1);
        },
      });
      rendererRef.current = renderer;
      renderer.resize(540, 960);
      renderer.clear('#ff000000');

      const handleVisibilityChange = () => {
        if (document.hidden || !activeProjectRef.current || isPlayingRef.current || isRecordingRef.current) {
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

  // Load saved projects & register persisted custom fonts from IndexedDB on boot
  useEffect(() => {
    let cancelled = false;
    const hydrateLibrary = async () => {
      try {
        const [projectsList, fontsList] = await Promise.all([
          listSavedProjects(),
          listCustomFonts(),
        ]);
        if (cancelled) return;
        setSavedProjects(projectsList);
        setSavedFonts(fontsList);

        const renderer = rendererRef.current;
        if (renderer) {
          for (const font of fontsList) {
            await renderer.registerImportedFont(font.fileName, font.data);
          }
        }
      } catch {
        // IndexedDB unavailable in private mode; ignore gracefully
      }
    };
    void hydrateLibrary();
    return () => {
      cancelled = true;
    };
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

  const ensureActiveLibraryId = useCallback((): string => {
    if (activeLibraryIdRef.current) return activeLibraryIdRef.current;
    const id = generateLibraryId('proj');
    activeLibraryIdRef.current = id;
    setActiveLibraryId(id);
    return id;
  }, []);

  const persistCurrentProjectToLibrary = useCallback(
    async (opts?: { silent?: boolean }) => {
      const rootProj = projectRef.current;
      if (!rootProj) return;
      setAutoSaveStatus('saving');
      try {
        const id = ensureActiveLibraryId();
        const now = Date.now();
        const existing = savedProjects.find((p) => p.id === id);
        const xml = serializeProject(rootProj);
        const title = rootProj.scene.title || fileNameRef.current || 'Untitled Project';
        const record: SavedProjectRecord = {
          id,
          title,
          fileName: fileNameRef.current || `${title}.xml`,
          xml,
          width: rootProj.scene.width,
          height: rootProj.scene.height,
          fps: rootProj.scene.fps,
          totalTime: rootProj.scene.totalTime,
          layerCount: rootProj.layers.length,
          mediaCount: rootProj.media.length,
          thumbnailDataUrl: captureCanvasThumbnail(canvasRef.current) ?? existing?.thumbnailDataUrl,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        await saveProjectRecord(record);
        const refreshed = await listSavedProjects();
        setSavedProjects(refreshed);
        setLastSavedAt(now);
        setAutoSaveStatus('saved');
        if (!opts?.silent) {
          showToast(`Saved "${title}" to Library`);
        }
      } catch {
        setAutoSaveStatus('error');
        if (!opts?.silent) {
          showToast('Failed to save project to browser Library');
        }
      }
    },
    [ensureActiveLibraryId, savedProjects, showToast],
  );

  // Debounced auto-save to IndexedDB whenever project edits occur
  useEffect(() => {
    if (!project || !hasEdits) return;
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      void persistCurrentProjectToLibrary({ silent: true });
    }, 1800);
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [project, hasEdits, persistCurrentProjectToLibrary]);

  const loadXmlText = useCallback(
    (xmlText: string, sourceName: string, libraryId?: string) => {
      try {
        const parsed = normalizeParsedProject(parseProject(xmlText));
        const renderer = rendererRef.current;

        mediaFallbackMapRef.current.clear();
        setIsPlaying(false);
        setCurrentTimeMs(0);
        currentTimeRef.current = 0;
        setScenePath([]);
        scenePathRef.current = [];
        setHiddenOverrides({});
        hiddenOverridesRef.current = {};
        setSelectedLayerId(parsed.layers[parsed.layers.length - 1]?.id ?? null);
        historyRef.current = new EditorHistory<AmProject>(parsed, 120);
        setHistoryMeta({ canUndo: false, canRedo: false });
        setHasEdits(false);
        setProject(parsed);
        projectRef.current = parsed;
        activeProjectRef.current = parsed;
        setRawXml(xmlText);
        setFileName(sourceName);
        fileNameRef.current = sourceName;
        const resolvedId = libraryId ?? generateLibraryId('proj');
        setActiveLibraryId(resolvedId);
        activeLibraryIdRef.current = resolvedId;
        setAutoSaveStatus(libraryId ? 'saved' : 'idle');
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
    if (!isPlaying || isRecording || !activeProject) return;

    const totalTime = Math.max(0, activeProject.scene.totalTime);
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
  }, [isPlaying, isRecording, activeProject, renderAtTime]);

  const handleSeek = useCallback(
    (timeMs: number) => {
      const proj = activeProjectRef.current;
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
    const proj = activeProjectRef.current;
    if (!proj || isRecordingRef.current) return;
    if (!isPlayingRef.current && proj.scene.totalTime > 0 && currentTimeRef.current >= proj.scene.totalTime) {
      currentTimeRef.current = 0;
      setCurrentTimeMs(0);
    }
    setIsPlaying((prev) => !prev);
  }, []);

  const handleStepFrame = useCallback(
    (deltaFrames: number) => {
      const proj = activeProjectRef.current;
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
    const proj = activeProjectRef.current;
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
      // Persist user-linked media blob to IndexedDB for auto-relink on reload
      if (projectRef.current) {
        const projId = ensureActiveLibraryId();
        void saveProjectMediaBlob(projId, uri, file.name, file).catch(() => {});
        setHasEdits(true);
      }
      // Ensure UI updates cleanly both with real renderer and stub
      const normalizedEntry: MediaAssetEntry = {
        ...entry,
        status: entry.status === 'missing' ? 'linked' : entry.status,
        fileName: entry.fileName || file.name,
        kind: entry.kind !== 'unknown' ? entry.kind : inferMediaKind(file.type || file.name),
      };
      mediaFallbackMapRef.current.set(uri, normalizedEntry);
      syncMediaAssetsFromRenderer(projectRef.current);
      if (activeProjectRef.current) {
        renderAtTime(currentTimeRef.current, isPlayingRef.current);
      }
    },
    [ensureActiveLibraryId, renderAtTime, syncMediaAssetsFromRenderer],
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
      const projId = ensureActiveLibraryId();

      for (const file of files) {
        const lowerName = file.name.trim().toLowerCase();
        const targetUris = keyToUris.get(lowerName);
        if (!targetUris || targetUris.length === 0) {
          unmatched.push(file.name);
          continue;
        }
        for (const uri of targetUris) {
          const entry = await renderer.linkMediaFile(uri, file, file.name);
          void saveProjectMediaBlob(projId, uri, file.name, file).catch(() => {});
          mediaFallbackMapRef.current.set(uri, {
            ...entry,
            status: entry.status === 'missing' ? 'linked' : entry.status,
            fileName: entry.fileName || file.name,
            kind: entry.kind !== 'unknown' ? entry.kind : inferMediaKind(file.type || file.name),
          });
        }
        matched += 1;
      }

      if (matched > 0) setHasEdits(true);
      syncMediaAssetsFromRenderer(proj);
      renderAtTime(currentTimeRef.current, isPlayingRef.current);
      return { matched, unmatched };
    },
    [ensureActiveLibraryId, renderAtTime, syncMediaAssetsFromRenderer],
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
    (nextRoot: AmProject, recordHistory: boolean, txKey?: string) => {
      if (recordHistory) {
        if (!historyRef.current) {
          historyRef.current = new EditorHistory<AmProject>(nextRoot, 120);
        } else {
          historyRef.current.push(nextRoot, txKey);
        }
        syncHistoryMeta();
      }
      setHasEdits(true);
      setProject(nextRoot);
      projectRef.current = nextRoot;

      // Resolve active scene at current drill-down path (pop back to root if group was removed by Undo)
      let resolvedPath = scenePathRef.current;
      let nextSceneInfo = getSceneAtPath(nextRoot, resolvedPath);
      if (!nextSceneInfo && resolvedPath.length > 0) {
        resolvedPath = [];
        scenePathRef.current = [];
        setScenePath([]);
        nextSceneInfo = getSceneAtPath(nextRoot, []);
      }
      const nextActive = nextSceneInfo?.project ?? nextRoot;
      activeProjectRef.current = nextActive;

      const renderer = rendererRef.current;
      if (renderer) {
        renderer.updateProject(nextActive);
        const clamped =
          nextActive.scene.totalTime > 0
            ? Math.min(nextActive.scene.totalTime, Math.max(0, currentTimeRef.current))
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
      syncMediaAssetsFromRenderer(nextRoot);
    },
    [syncHistoryMeta, syncMediaAssetsFromRenderer],
  );

  const commitProjectEdit = useCallback(
    (nextRoot: AmProject, txKey?: string) => {
      applyEditedProject(nextRoot, true, txKey);
    },
    [applyEditedProject],
  );

  const commitActiveSceneEdit = useCallback(
    (updater: (sub: AmProject) => AmProject, txKey?: string) => {
      const root = projectRef.current;
      if (!root) return;
      const path = scenePathRef.current;
      const nextRoot = path.length === 0 ? updater(root) : updateSceneAtPath(root, path, updater);
      commitProjectEdit(nextRoot, txKey);
    },
    [commitProjectEdit],
  );

  const navigateScenePath = useCallback(
    (nextPath: string[]) => {
      const root = projectRef.current;
      if (!root) return;
      const info = getSceneAtPath(root, nextPath);
      if (!info) return;

      setIsPlaying(false);
      setScenePath(nextPath);
      scenePathRef.current = nextPath;
      activeProjectRef.current = info.project;
      setHiddenOverrides({});
      hiddenOverridesRef.current = {};
      setCurrentTimeMs(0);
      currentTimeRef.current = 0;
      setSelectedLayerId(info.project.layers[info.project.layers.length - 1]?.id ?? null);

      const renderer = rendererRef.current;
      if (renderer) {
        renderer.updateProject(info.project);
        // Clear stale layer visibility overrides from the previous scene scope
        for (const l of info.project.layers) {
          renderer.setLayerVisibilityOverride(l.id, null);
        }
        const frameStats = renderer.renderFrame(0);
        const states = renderer.getLayerStates(0);
        renderer.syncAudio(0, false, playbackRateRef.current);
        setStats(frameStats);
        setLayerStates(states);
      }
    },
    [],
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
    setScenePath([]);
    scenePathRef.current = [];
    setHiddenOverrides({});
    hiddenOverridesRef.current = {};
    setSelectedLayerId(withStarter.layerId);
    historyRef.current = new EditorHistory<AmProject>(proj, 120);
    setHistoryMeta({ canUndo: false, canRedo: false });
    setHasEdits(true);
    setProject(proj);
    projectRef.current = proj;
    activeProjectRef.current = proj;
    setRawXml(null);
    setFileName('untitled.xml');
    fileNameRef.current = 'untitled.xml';
    const newId = generateLibraryId('proj');
    setActiveLibraryId(newId);
    activeLibraryIdRef.current = newId;
    setAutoSaveStatus('idle');
    setErrorMessage('');
    setShowLibraryModal(false);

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

  const handleAddMediaFilesAsLayers = useCallback(
    async (files: File[]) => {
      const renderer = rendererRef.current;
      const root = projectRef.current;
      if (!renderer || !root || files.length === 0) return;

      const projId = ensureActiveLibraryId();
      let lastAddedLayerId: string | null = null;
      let addedCount = 0;

      for (const file of files) {
        try {
          const uri = `local://${generateLibraryId('media')}/${encodeURIComponent(file.name)}`;
          const entry = await renderer.linkMediaFile(uri, file, file.name);
          void saveProjectMediaBlob(projId, uri, file.name, file).catch(() => {});

          const kind =
            entry.kind === 'audio' || entry.kind === 'video' || entry.kind === 'image'
              ? entry.kind
              : inferMediaKind(file.type || file.name) === 'audio'
                ? 'audio'
                : inferMediaKind(file.type || file.name) === 'video'
                  ? 'video'
                  : 'image';

          mediaFallbackMapRef.current.set(uri, {
            ...entry,
            status: 'linked',
            fileName: file.name,
            kind,
          });

          let createdId = '';
          commitActiveSceneEdit((sub) => {
            const res = addMediaLayer(sub, {
              kind,
              uri,
              fileName: file.name,
              width: entry.width || undefined,
              height: entry.height || undefined,
              durationMs: entry.durationMs,
              startTimeMs: Math.round(currentTimeRef.current),
              mimeType: file.type || undefined,
            });
            createdId = res.layerId;
            return res.project;
          });
          if (createdId) {
            lastAddedLayerId = createdId;
            addedCount += 1;
          }
        } catch (err) {
          setErrorMessage(
            `Failed to import "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      if (lastAddedLayerId) {
        setSelectedLayerId(lastAddedLayerId);
      }
      if (addedCount > 0) {
        showToast(`Imported ${addedCount} media layer${addedCount > 1 ? 's' : ''}`);
      }
    },
    [commitActiveSceneEdit, ensureActiveLibraryId, showToast],
  );

  const handleOpenSavedProject = useCallback(
    async (record: SavedProjectRecord) => {
      loadXmlText(record.xml, record.fileName, record.id);
      setShowLibraryModal(false);

      const renderer = rendererRef.current;
      if (!renderer) return;
      try {
        const blobs = await listProjectMediaBlobs(record.id);
        let relinked = 0;
        for (const item of blobs) {
          const entry = await renderer.linkMediaFile(item.uri, item.blob, item.fileName);
          mediaFallbackMapRef.current.set(item.uri, {
            ...entry,
            status: 'linked',
            fileName: item.fileName,
          });
          relinked += 1;
        }
        if (relinked > 0 && projectRef.current) {
          syncMediaAssetsFromRenderer(projectRef.current);
          renderAtTime(currentTimeRef.current, false);
          showToast(`Opened "${record.title}" (auto-relinked ${relinked} media file${relinked > 1 ? 's' : ''})`);
        }
      } catch {
        // Ignore media restore errors; user can still relink manually
      }
    },
    [loadXmlText, renderAtTime, showToast, syncMediaAssetsFromRenderer],
  );

  const handleDuplicateSavedProject = useCallback(
    async (record: SavedProjectRecord) => {
      const now = Date.now();
      const dup: SavedProjectRecord = {
        ...record,
        id: generateLibraryId('proj'),
        title: `${record.title} Copy`,
        createdAt: now,
        updatedAt: now,
      };
      await saveProjectRecord(dup);
      const blobs = await listProjectMediaBlobs(record.id);
      for (const b of blobs) {
        await saveProjectMediaBlob(dup.id, b.uri, b.fileName, b.blob);
      }
      setSavedProjects(await listSavedProjects());
      showToast(`Duplicated "${record.title}"`);
    },
    [showToast],
  );

  const handleDeleteSavedProject = useCallback(
    async (id: string) => {
      await deleteSavedProject(id);
      setSavedProjects(await listSavedProjects());
      if (activeLibraryIdRef.current === id) {
        const nextId = generateLibraryId('proj');
        setActiveLibraryId(nextId);
        activeLibraryIdRef.current = nextId;
        setAutoSaveStatus('idle');
      }
      showToast('Deleted project from Library');
    },
    [showToast],
  );

  const handleUploadFonts = useCallback(
    async (files: File[]) => {
      const renderer = rendererRef.current;
      let loadedCount = 0;
      for (const file of files) {
        try {
          const saved = await saveCustomFont(file);
          if (renderer) {
            await renderer.registerImportedFont(saved.fileName, saved.data);
          }
          loadedCount += 1;
        } catch (err) {
          setErrorMessage(
            `Failed to load font "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      setSavedFonts(await listCustomFonts());
      if (loadedCount > 0) {
        showToast(`Loaded ${loadedCount} custom font${loadedCount > 1 ? 's' : ''}`);
      }
    },
    [showToast],
  );

  const handleDeleteFont = useCallback(
    async (id: string) => {
      await deleteCustomFont(id);
      setSavedFonts(await listCustomFonts());
      showToast('Removed custom font');
    },
    [showToast],
  );

  const handleApplyFontToSelectedText = useCallback(
    (font: SavedFontRecord) => {
      const proj = activeProjectRef.current;
      if (!proj || !selectedLayerId) return;
      const layer = proj.layers.find((l) => l.id === selectedLayerId);
      if (!layer || layer.tag !== 'text') return;
      commitActiveSceneEdit((sub) => updateLayerText(sub, layer.id, { font: font.amFontUri }));
      setShowLibraryModal(false);
      showToast(`Applied font "${font.name}"`);
    },
    [commitActiveSceneEdit, selectedLayerId, showToast],
  );

  const customFontOptions = useMemo<CustomFontOption[]>(
    () =>
      savedFonts.map((f) => ({
        id: f.id,
        name: f.name,
        fileName: f.fileName,
        amFontUri: f.amFontUri,
      })),
    [savedFonts],
  );

  const editorActions = useMemo<ProjectEditorActions>(
    () => ({
      addLayer(preset: NewLayerPreset) {
        if (!activeProjectRef.current) return;
        let createdId = '';
        commitActiveSceneEdit((sub) => {
          const res = addLayer(sub, preset, Math.round(currentTimeRef.current));
          createdId = res.layerId;
          return res.project;
        });
        if (createdId) setSelectedLayerId(createdId);
        showToast(`Added ${preset} layer`);
      },
      duplicateLayer(layerId: string) {
        if (!activeProjectRef.current) return;
        let createdId = '';
        commitActiveSceneEdit((sub) => {
          const res = duplicateLayer(sub, layerId);
          if (!res) return sub;
          createdId = res.layerId;
          return res.project;
        });
        if (createdId) {
          setSelectedLayerId(createdId);
          showToast('Duplicated layer');
        }
      },
      deleteLayer(layerId: string) {
        if (!activeProjectRef.current) return;
        let fallbackSelection: string | null = null;
        commitActiveSceneEdit((sub) => {
          const next = deleteLayer(sub, layerId);
          fallbackSelection = next.layers[next.layers.length - 1]?.id ?? null;
          return next;
        });
        setSelectedLayerId((cur) => (cur === layerId ? fallbackSelection : cur));
        showToast('Deleted layer');
      },
      reorderLayer(layerId: string, direction) {
        commitActiveSceneEdit((sub) => reorderLayer(sub, layerId, direction));
      },
      updateLayerMeta(layerId, patch, txKey) {
        commitActiveSceneEdit((sub) => updateLayerMeta(sub, layerId, patch), txKey);
      },
      updateLayerText(layerId, patch, txKey) {
        commitActiveSceneEdit((sub) => updateLayerText(sub, layerId, patch), txKey);
      },
      updateLayerTiming(layerId, startTime, endTime, preserveKeyframesInSceneTime, txKey) {
        commitActiveSceneEdit(
          (sub) =>
            updateLayerTiming(sub, layerId, startTime, endTime, preserveKeyframesInSceneTime),
          txKey,
        );
      },
      splitLayerAtTime(layerId, splitTimeMs) {
        const subProj = activeProjectRef.current;
        if (!subProj) return;
        const preview = splitLayerAtTime(subProj, layerId, splitTimeMs);
        if (!preview) {
          showToast('Move playhead strictly inside layer bounds to split');
          return;
        }
        commitActiveSceneEdit(() => preview.project);
        setSelectedLayerId(preview.secondLayerId);
        showToast(`Split layer at ${Math.round(splitTimeMs)} ms`);
      },
      updateTransformProp(layerId, prop, value, txKey) {
        const subProj = activeProjectRef.current;
        if (!subProj) return;
        const layer = subProj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitActiveSceneEdit(
          (sub) => updateTransformPropertyAtTime(sub, layerId, prop, t, value),
          txKey,
        );
      },
      toggleTransformKeyframe(layerId, prop, evaluatedValue) {
        const subProj = activeProjectRef.current;
        if (!subProj) return;
        const layer = subProj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitActiveSceneEdit((sub) =>
          toggleTransformKeyframeAtTime(sub, layerId, prop, t, evaluatedValue),
        );
      },
      updateFillColor(layerId, color, txKey) {
        const subProj = activeProjectRef.current;
        if (!subProj) return;
        const layer = subProj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitActiveSceneEdit((sub) => updateFillColorAtTime(sub, layerId, t, color), txKey);
      },
      toggleFillColorKeyframe(layerId, evaluatedColor) {
        const subProj = activeProjectRef.current;
        if (!subProj) return;
        const layer = subProj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitActiveSceneEdit((sub) =>
          toggleFillColorKeyframeAtTime(sub, layerId, t, evaluatedColor),
        );
      },
      openAddEffectModal(layerId) {
        setAddEffectLayerId(layerId);
      },
      removeEffect(layerId, effectIndex) {
        commitActiveSceneEdit((sub) => removeEffectFromLayer(sub, layerId, effectIndex));
      },
      toggleEffectHidden(layerId, effectIndex) {
        commitActiveSceneEdit((sub) => toggleEffectHidden(sub, layerId, effectIndex));
      },
      reorderEffect(layerId, fromIndex, toIndex) {
        commitActiveSceneEdit((sub) => reorderEffectOnLayer(sub, layerId, fromIndex, toIndex));
      },
      updateEffectParam(layerId, effectIndex, propName, rawType, value, txKey) {
        const subProj = activeProjectRef.current;
        if (!subProj) return;
        const layer = subProj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitActiveSceneEdit(
          (sub) =>
            updateEffectPropertyAtTime(sub, layerId, effectIndex, propName, rawType, t, value),
          txKey,
        );
      },
      toggleEffectParamKeyframe(layerId, effectIndex, propName, rawType, evaluatedValue) {
        const subProj = activeProjectRef.current;
        if (!subProj) return;
        const layer = subProj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitActiveSceneEdit((sub) =>
          toggleEffectPropertyKeyframeAtTime(
            sub,
            layerId,
            effectIndex,
            propName,
            rawType,
            t,
            evaluatedValue,
          ),
        );
      },
      editTimelineKey(layer, channel, edit) {
        const scene = activeProjectRef.current;
        if (!scene || isRecordingRef.current) return false;
        const next = editTimelineKeyframe(scene, layer, channel, edit);
        if (next === scene) return false;
        setIsPlaying(false);
        commitActiveSceneEdit(() => next);
        return true;
      },
      openCurveEditor(target) {
        setCurveTarget(target);
      },
      deleteKeyframe(layerId, targetKind, propName, kfIndex, effectIndex) {
        if (targetKind === 'transform') {
          if (
            propName === 'location' ||
            propName === 'pivot' ||
            propName === 'rotation' ||
            propName === 'scale' ||
            propName === 'skew' ||
            propName === 'opacity'
          ) {
            commitActiveSceneEdit((sub) =>
              deleteTransformKeyframe(sub, layerId, propName, kfIndex),
            );
          }
        } else if (effectIndex !== undefined) {
          commitActiveSceneEdit((sub) =>
            deleteEffectPropertyKeyframe(sub, layerId, effectIndex, propName, kfIndex),
          );
        }
      },
      toggleBookmarkAtTime(timeMs) {
        commitActiveSceneEdit((sub) => toggleBookmark(sub, timeMs));
      },
      openSceneSettings() {
        setShowSceneSettings(true);
      },
      addMediaFilesAsLayers: handleAddMediaFilesAsLayers,
      copiedEffect,
      copyEffect(effect) {
        const clone = structuredClone(effect);
        setCopiedEffect(clone);
        copiedEffectRef.current = clone;
        showToast(`Copied effect "${effect.id.split('.').pop() || effect.id}"`);
      },
      pasteEffect(layerId) {
        const fx = copiedEffectRef.current;
        if (!fx) return;
        commitActiveSceneEdit((sub) => pasteEffectToLayer(sub, layerId, fx));
        showToast(`Pasted effect "${fx.id.split('.').pop() || fx.id}"`);
      },
      copiedCurve,
      copyCurve(easing) {
        setCopiedCurve(easing);
        showToast('Copied easing curve');
      },
      groupLayers(layerIds, label) {
        if (!activeProjectRef.current || layerIds.length === 0) return;
        let createdGroupId = '';
        commitActiveSceneEdit((sub) => {
          const res = createEmbedSceneGroup(sub, layerIds, label);
          createdGroupId = res.groupId;
          return res.project;
        });
        if (createdGroupId) {
          setSelectedLayerId(createdGroupId);
          showToast('Created EmbedScene Group');
        }
      },
      ungroupEmbedScene(layerId) {
        commitActiveSceneEdit((sub) => ungroupEmbedScene(sub, layerId));
        showToast('Ungrouped EmbedScene');
      },
      enterEmbedScene(layerId) {
        const nextPath = [...scenePathRef.current, layerId];
        navigateScenePath(nextPath);
      },
      exitEmbedSceneToDepth(depth) {
        const clampedDepth = Math.max(0, Math.min(scenePathRef.current.length, depth));
        navigateScenePath(scenePathRef.current.slice(0, clampedDepth));
      },
      sceneBreadcrumbs,
      customFonts: customFontOptions,
      openFontManager() {
        setShowLibraryModal(true);
      },
    }),
    [
      commitActiveSceneEdit,
      copiedCurve,
      copiedEffect,
      customFontOptions,
      handleAddMediaFilesAsLayers,
      navigateScenePath,
      sceneBreadcrumbs,
      showToast,
    ],
  );

  const handleApplyCurveEasing = useCallback(
    (easing: string) => {
      const target = curveTarget;
      if (!activeProjectRef.current || !target) return;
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
          commitActiveSceneEdit((sub) =>
            updateTransformEasing(sub, target.layerId, p, target.kfIndex, easing),
          );
        }
      } else if (target.effectIndex !== undefined) {
        commitActiveSceneEdit((sub) =>
          updateEffectPropertyEasing(
            sub,
            target.layerId,
            target.effectIndex!,
            target.propName,
            target.kfIndex,
            easing,
          ),
        );
      }
      setCurveTarget(null);
      showToast(`Updated easing curve`);
    },
    [commitActiveSceneEdit, curveTarget, showToast],
  );

  const handleSelectAddEffect = useCallback(
    (entry: EffectCatalogEntry) => {
      const layerId = addEffectLayerId;
      if (!activeProjectRef.current || !layerId) return;
      const defaultProps = entry.params
        .map(catalogParamToProperty)
        .filter((p): p is AmProperty => p !== null);
      commitActiveSceneEdit((sub) => addEffectToLayer(sub, layerId, entry.id, defaultProps));
      setAddEffectLayerId(null);
      showToast(`Added "${entry.name || entry.id}"`);
    },
    [addEffectLayerId, commitActiveSceneEdit, showToast],
  );

  const handleApplySceneSettings = useCallback(
    (patch: SceneSettingsPatch) => {
      if (!activeProjectRef.current) return;
      commitActiveSceneEdit((sub) => updateSceneSettings(sub, patch));
      setShowSceneSettings(false);
      showToast('Updated scene settings');
    },
    [commitActiveSceneEdit, showToast],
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
        if (showLibraryModal) {
          setShowLibraryModal(false);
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
        showLibraryModal ||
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
    showLibraryModal,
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
            onClick={() => setShowLibraryModal(true)}
            title="Open saved projects & custom fonts (IndexedDB)"
          >
            Library{savedProjects.length > 0 ? ` (${savedProjects.length})` : ''}
          </button>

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
          project={activeProject}
          projectName={activeProject?.scene.title || fileName}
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
          project={activeProject}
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
        project={activeProject}
        currentTimeMs={currentTimeMs}
        isPlaying={isPlaying}
        loop={loop}
        playbackRate={playbackRate}
        muted={muted}
        selectedLayerId={selectedLayerId}
        hiddenOverrides={hiddenOverrides}
        editor={editorActions}
        getAudioWaveform={(uri, buckets) =>
          rendererRef.current?.getAudioWaveform(uri, buckets) ?? null
        }
        waveformRevision={waveformRevision}
        onSeek={handleSeek}
        onSeekKeyframe={timeMs => {
          setIsPlaying(false);
          handleSeek(timeMs);
        }}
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
        project={activeProject}
        rawXml={hasEdits || scenePath.length > 0 ? null : rawXml}
        fileName={fileName}
        canvasRef={canvasRef}
        rendererRef={rendererRef}
        currentTimeMs={currentTimeMs}
        onClose={() => setShowExportPanel(false)}
        onRecordingChange={handleRecordingChange}
        onSeek={handleSeek}
        onSerializeXml={(p) => serializeProject(projectRef.current ?? p)}
      />

      {/* Easing & Cubic Bezier Curve Graph Editor */}
      <CurveEditorModal
        open={curveTarget !== null}
        target={curveTarget}
        copiedCurve={copiedCurve}
        onCopyCurve={(easing) => {
          setCopiedCurve(easing);
          showToast('Copied easing curve');
        }}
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
        project={activeProject}
        onApply={handleApplySceneSettings}
        onClose={() => setShowSceneSettings(false)}
      />

      {/* IndexedDB Project Library & Custom Fonts Modal */}
      <ProjectLibraryModal
        open={showLibraryModal}
        activeProjectId={activeLibraryId}
        hasActiveProject={project !== null}
        projects={savedProjects}
        fonts={savedFonts}
        selectedLayerIsText={
          Boolean(
            selectedLayerId &&
              activeProject?.layers.find((l) => l.id === selectedLayerId)?.tag === 'text',
          )
        }
        autoSaveStatus={autoSaveStatus}
        lastSavedAt={lastSavedAt}
        onClose={() => setShowLibraryModal(false)}
        onOpenProject={handleOpenSavedProject}
        onSaveCurrentNow={() => persistCurrentProjectToLibrary({ silent: false })}
        onDuplicateProject={handleDuplicateSavedProject}
        onDeleteProject={handleDeleteSavedProject}
        onCreateNewProject={handleCreateBlankProject}
        onUploadFonts={handleUploadFonts}
        onDeleteFont={handleDeleteFont}
        onApplyFontToSelectedText={handleApplyFontToSelectedText}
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
