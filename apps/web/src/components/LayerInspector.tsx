import { useEffect, useMemo, useState } from 'react';
import type {
  AmEffect,
  AmEvaluatedTransform,
  AmGradientValue,
  AmLayer,
  AmProject,
  AmProperty,
  AmPropertyValue,
  SolidColor,
} from '@web-motion/am-core';
import type { EffectCatalog, EffectCatalogEntry, LayerRenderState } from '@web-motion/am-render';

export interface LayerInspectorProps {
  project: AmProject | null;
  catalog: EffectCatalog | null;
  layerStates: LayerRenderState[];
  currentTimeMs: number;
  selectedLayerId: string | null;
  hiddenOverrides: Record<string, boolean>;
  onSelectLayer: (layerId: string) => void;
  onToggleVisibility: (layer: AmLayer) => void;
  onSeek: (timeMs: number) => void;
}

type InspectorTab = 'layers' | 'inspector';

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n * 255)));
}

function solidColorToCss(color: SolidColor): string {
  return `rgba(${clampByte(color.r)}, ${clampByte(color.g)}, ${clampByte(color.b)}, ${Math.max(0, Math.min(1, color.a)).toFixed(3)})`;
}

function solidColorToHex(color: SolidColor): string {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `#${toHex(color.a)}${toHex(color.r)}${toHex(color.g)}${toHex(color.b)}`;
}

function isSolidColor(value: AmPropertyValue): value is SolidColor {
  return (
    typeof value === 'object' &&
    value !== null &&
    'r' in value &&
    'g' in value &&
    'b' in value &&
    'a' in value
  );
}

function isGradientValue(value: AmPropertyValue): value is AmGradientValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    'startColor' in value &&
    'endColor' in value &&
    'type' in value
  );
}

function formatNum(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Number(n.toFixed(digits));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function formatPropertyValue(prop: AmProperty): string {
  const v = prop.value;
  if (typeof v === 'number') return formatNum(v, 3);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return v.length > 0 ? v : '""';
  if (isSolidColor(v)) return solidColorToHex(v);
  if (isGradientValue(v)) return `${v.type} gradient`;
  if ('x' in v && 'y' in v && 'z' in v && 'w' in v) {
    return `${formatNum(v.x)}, ${formatNum(v.y)}, ${formatNum(v.z)}, ${formatNum(v.w)}`;
  }
  if ('x' in v && 'y' in v && 'z' in v) {
    return `${formatNum(v.x)}, ${formatNum(v.y)}, ${formatNum(v.z)}`;
  }
  if ('x' in v && 'y' in v) {
    return `${formatNum(v.x)}, ${formatNum(v.y)}`;
  }
  return prop.rawValue ?? '—';
}

function getTagBadgeClass(tag: string): string {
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
      return `tag-${tag}`;
    default:
      return 'tag-default';
  }
}

function isLayerHidden(layer: AmLayer, hiddenOverrides: Record<string, boolean>): boolean {
  const override = hiddenOverrides[layer.id];
  if (override !== undefined) return override;
  return Boolean(layer.hidden);
}

function fallbackTransform(layer: AmLayer): AmEvaluatedTransform {
  return {
    location: layer.transform.location.value,
    pivot: layer.transform.pivot.value,
    rotation: layer.transform.rotation.value,
    scale: layer.transform.scale.value,
    skew: layer.transform.skew.value,
    opacity: layer.transform.opacity.value,
    size: layer.transform.size.value,
    orientation: layer.transform.orientation.value,
    quat: layer.transform.quat?.value,
  };
}

function getEffectProperties(effect: AmEffect): AmProperty[] {
  if (effect.propertyList && effect.propertyList.length > 0) {
    return effect.propertyList;
  }
  return Object.values(effect.properties);
}

function formatShortEffectId(id: string): string {
  const parts = id.split('.');
  const last = parts[parts.length - 1];
  return last || id;
}

export function LayerInspector({
  project,
  catalog,
  layerStates,
  currentTimeMs,
  selectedLayerId,
  hiddenOverrides,
  onSelectLayer,
  onToggleVisibility,
  onSeek,
}: LayerInspectorProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('layers');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedEffects, setExpandedEffects] = useState<Record<string, boolean>>({});

  const catalogById = useMemo(() => {
    const map = new Map<string, EffectCatalogEntry>();
    if (!catalog) return map;
    for (const entry of catalog.effects) {
      map.set(entry.id, entry);
    }
    return map;
  }, [catalog]);

  const layerStateById = useMemo(() => {
    const map = new Map<string, LayerRenderState>();
    for (const st of layerStates) {
      map.set(st.id, st);
    }
    return map;
  }, [layerStates]);

  // Top-to-bottom AM stacking order = reversed XML order
  const reversedLayers = useMemo(() => {
    if (!project) return [];
    return [...project.layers].reverse();
  }, [project]);

  const filteredLayers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return reversedLayers;
    return reversedLayers.filter((layer) => {
      const label = (layer.label ?? '').toLowerCase();
      const id = layer.id.toLowerCase();
      const tag = layer.tag.toLowerCase();
      const blend = (layer.blending ?? '').toLowerCase();
      const hasEffectMatch = layer.effects.some((fx) => fx.id.toLowerCase().includes(q));
      return (
        label.includes(q) ||
        id.includes(q) ||
        tag.includes(q) ||
        blend.includes(q) ||
        hasEffectMatch
      );
    });
  }, [reversedLayers, searchQuery]);

  const selectedLayer = useMemo(() => {
    if (!project || !selectedLayerId) return null;
    return project.layers.find((l) => l.id === selectedLayerId) ?? null;
  }, [project, selectedLayerId]);

  // Auto-expand first two effects when switching selected layer
  useEffect(() => {
    if (!selectedLayer) {
      setExpandedEffects({});
      return;
    }
    const next: Record<string, boolean> = {};
    selectedLayer.effects.forEach((fx, idx) => {
      next[`${selectedLayer.id}:${idx}:${fx.id}`] = idx < 2;
    });
    setExpandedEffects(next);
  }, [selectedLayer]);

  const activeLayerCount = useMemo(() => {
    if (!project) return 0;
    let count = 0;
    for (const layer of project.layers) {
      const st = layerStateById.get(layer.id);
      const isActive = st
        ? st.active
        : currentTimeMs >= layer.startTime && currentTimeMs < layer.endTime;
      if (isActive) count += 1;
    }
    return count;
  }, [project, layerStateById, currentTimeMs]);

  const selectedState = selectedLayer ? layerStateById.get(selectedLayer.id) : undefined;
  const evaluatedTransform = selectedLayer
    ? (selectedState?.transform ?? fallbackTransform(selectedLayer))
    : null;

  const toggleEffectExpanded = (key: string) => {
    setExpandedEffects((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  return (
    <aside className="wm-inspector-pane">
      <div className="wm-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'layers'}
          className={`wm-tab ${activeTab === 'layers' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('layers')}
        >
          Layers
          {project && (
            <span className="wm-tab-count wm-mono">
              {activeLayerCount}/{project.layers.length}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'inspector'}
          className={`wm-tab ${activeTab === 'inspector' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('inspector')}
        >
          Inspector
          {selectedLayer && selectedLayer.effects.length > 0 && (
            <span className="wm-tab-count wm-mono">{selectedLayer.effects.length} fx</span>
          )}
        </button>
      </div>

      {activeTab === 'layers' ? (
        <>
          {project && (
            <div className="wm-layer-toolbar">
              <input
                type="search"
                className="wm-search-input"
                placeholder="Filter layers, tags, or effect IDs…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          )}

          <div className="wm-panel-scroll">
            {!project ? (
              <div className="wm-panel-empty">
                No project loaded. Open an Alight Motion XML file to inspect its layer stack.
              </div>
            ) : filteredLayers.length === 0 ? (
              <div className="wm-panel-empty">No layers match &ldquo;{searchQuery}&rdquo;.</div>
            ) : (
              <ul className="wm-layer-list">
                {filteredLayers.map((layer, idx) => {
                  const st = layerStateById.get(layer.id);
                  const hidden = isLayerHidden(layer, hiddenOverrides);
                  const activeNow =
                    !hidden &&
                    (st
                      ? st.active
                      : currentTimeMs >= layer.startTime && currentTimeMs < layer.endTime);
                  const selected = selectedLayerId === layer.id;
                  const fxCount = layer.effects.length || layer.effectIds.length;
                  const showBlend = Boolean(layer.blending && layer.blending !== 'normal');

                  return (
                    <li
                      key={`${layer.id}-${idx}`}
                      className={`wm-layer-row ${activeNow ? 'is-active-now' : ''} ${selected ? 'is-selected' : ''} ${hidden ? 'is-hidden' : ''}`}
                      onClick={() => onSelectLayer(layer.id)}
                      onDoubleClick={() => {
                        onSelectLayer(layer.id);
                        setActiveTab('inspector');
                      }}
                    >
                      <div className="wm-layer-row-top">
                        <button
                          type="button"
                          className={`wm-eye-btn ${hidden ? 'is-off' : ''}`}
                          title={hidden ? 'Show layer' : 'Hide layer'}
                          aria-label={hidden ? 'Show layer' : 'Hide layer'}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleVisibility(layer);
                          }}
                        >
                          {hidden ? (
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
                              <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                              <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                              <line x1="1" y1="1" x2="23" y2="23" />
                            </svg>
                          ) : (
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
                              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                              <circle cx="12" cy="12" r="3" />
                            </svg>
                          )}
                        </button>

                        <span className={`wm-tag ${getTagBadgeClass(layer.tag)}`}>
                          {layer.tag}
                        </span>

                        {activeNow && <span className="wm-active-dot" title="Active at playhead" />}

                        <span className="wm-layer-label" title={layer.label || `#${layer.id}`}>
                          {layer.label || `#${layer.id}`}
                        </span>
                      </div>

                      <div className="wm-layer-row-meta wm-mono">
                        <span>
                          {layer.startTime}–{layer.endTime}ms
                        </span>
                        {showBlend && <span className="wm-chip wm-chip-blend">{layer.blending}</span>}
                        {layer.clippingMask && <span className="wm-chip wm-chip-blend">mask</span>}
                        {fxCount > 0 && <span className="wm-chip wm-chip-fx">{fxCount} fx</span>}
                        {layer.parent && <span className="wm-chip">↳ #{layer.parent}</span>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      ) : (
        <div className="wm-panel-scroll">
          {!project || !selectedLayer || !evaluatedTransform ? (
            <div className="wm-panel-empty">
              Select a layer from the <strong>Layers</strong> list or timeline to inspect its
              timing, live evaluated transform, fill, and effect stack.
            </div>
          ) : (
            <div className="wm-insp-stack">
              {/* Layer Identity Header */}
              <div className="wm-insp-head">
                <div className="wm-insp-head-top">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <span className={`wm-tag ${getTagBadgeClass(selectedLayer.tag)}`}>
                      {selectedLayer.tag}
                    </span>
                    <span className="wm-insp-title" title={selectedLayer.label || `#${selectedLayer.id}`}>
                      {selectedLayer.label || `#${selectedLayer.id}`}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="wm-btn wm-btn-sm"
                    onClick={() => onToggleVisibility(selectedLayer)}
                  >
                    {isLayerHidden(selectedLayer, hiddenOverrides) ? 'Hidden' : 'Visible'}
                  </button>
                </div>
                <div className="wm-insp-sub wm-mono">
                  <span>ID #{selectedLayer.id}</span>
                  <span>
                    {selectedState?.active ??
                    (currentTimeMs >= selectedLayer.startTime && currentTimeMs < selectedLayer.endTime)
                      ? '● Active'
                      : '○ Inactive'}
                  </span>
                </div>
              </div>

              {/* Timing Section */}
              <div className="wm-insp-section">
                <div className="wm-insp-section-title">
                  <span>Timing</span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className="wm-btn wm-btn-sm wm-btn-ghost"
                      onClick={() => onSeek(selectedLayer.startTime)}
                      title="Jump playhead to layer startTime"
                    >
                      In
                    </button>
                    <button
                      type="button"
                      className="wm-btn wm-btn-sm wm-btn-ghost"
                      onClick={() => onSeek(Math.max(selectedLayer.startTime, selectedLayer.endTime - 1))}
                      title="Jump playhead to layer endTime"
                    >
                      Out
                    </button>
                  </div>
                </div>
                <div className="wm-kv-grid wm-mono">
                  <div className="wm-kv-row">
                    <span className="wm-kv-key">Range</span>
                    <span className="wm-kv-val">
                      {selectedLayer.startTime} – {selectedLayer.endTime} ms
                    </span>
                  </div>
                  <div className="wm-kv-row">
                    <span className="wm-kv-key">Duration</span>
                    <span className="wm-kv-val">
                      {Math.max(0, selectedLayer.endTime - selectedLayer.startTime)} ms
                    </span>
                  </div>
                  <div className="wm-kv-row">
                    <span className="wm-kv-key">Local t</span>
                    <span className="wm-kv-val">
                      {selectedLayer.endTime > selectedLayer.startTime
                        ? formatNum(
                            (currentTimeMs - selectedLayer.startTime) /
                              (selectedLayer.endTime - selectedLayer.startTime),
                            3,
                          )
                        : '0'}
                    </span>
                  </div>
                  {(selectedLayer.inTime !== undefined || selectedLayer.outTime !== undefined) && (
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Trim In/Out</span>
                      <span className="wm-kv-val">
                        {selectedLayer.inTime ?? 0} – {selectedLayer.outTime ?? '—'} ms
                      </span>
                    </div>
                  )}
                  {selectedLayer.blending && (
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Blending</span>
                      <span className="wm-kv-val">{selectedLayer.blending}</span>
                    </div>
                  )}
                  {selectedLayer.parent && (
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Parent</span>
                      <span className="wm-kv-val">#{selectedLayer.parent}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Live Evaluated Transform Section */}
              <div className="wm-insp-section">
                <div className="wm-insp-section-title">
                  <span>Transform (Live)</span>
                  <span className="wm-mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                    {selectedState ? 'Evaluated' : 'Static'}
                  </span>
                </div>
                <div className="wm-kv-grid wm-mono">
                  <div className="wm-kv-row">
                    <span className="wm-kv-key">
                      {(selectedLayer.transform.location.keyed ||
                        selectedLayer.transform.location.keyframes.length > 0) && (
                        <span className="wm-kf-diamond" title="Keyframed">
                          ◆
                        </span>
                      )}
                      Location
                    </span>
                    <span className="wm-kv-val">
                      {formatNum(evaluatedTransform.location.x, 1)},{' '}
                      {formatNum(evaluatedTransform.location.y, 1)},{' '}
                      {formatNum(evaluatedTransform.location.z, 1)}
                    </span>
                  </div>

                  <div className="wm-kv-row">
                    <span className="wm-kv-key">
                      {(selectedLayer.transform.pivot.keyed ||
                        selectedLayer.transform.pivot.keyframes.length > 0) && (
                        <span className="wm-kf-diamond" title="Keyframed">
                          ◆
                        </span>
                      )}
                      Pivot
                    </span>
                    <span className="wm-kv-val">
                      {formatNum(evaluatedTransform.pivot.x, 1)},{' '}
                      {formatNum(evaluatedTransform.pivot.y, 1)}
                    </span>
                  </div>

                  <div className="wm-kv-row">
                    <span className="wm-kv-key">
                      {(selectedLayer.transform.rotation.keyed ||
                        selectedLayer.transform.rotation.keyframes.length > 0) && (
                        <span className="wm-kf-diamond" title="Keyframed">
                          ◆
                        </span>
                      )}
                      Rotation
                    </span>
                    <span className="wm-kv-val">{formatNum(evaluatedTransform.rotation, 2)}°</span>
                  </div>

                  <div className="wm-kv-row">
                    <span className="wm-kv-key">
                      {(selectedLayer.transform.scale.keyed ||
                        selectedLayer.transform.scale.keyframes.length > 0) && (
                        <span className="wm-kf-diamond" title="Keyframed">
                          ◆
                        </span>
                      )}
                      Scale
                    </span>
                    <span className="wm-kv-val">
                      {formatNum(evaluatedTransform.scale.x, 3)} ×{' '}
                      {formatNum(evaluatedTransform.scale.y, 3)}
                    </span>
                  </div>

                  <div className="wm-kv-row">
                    <span className="wm-kv-key">
                      {(selectedLayer.transform.opacity.keyed ||
                        selectedLayer.transform.opacity.keyframes.length > 0) && (
                        <span className="wm-kf-diamond" title="Keyframed">
                          ◆
                        </span>
                      )}
                      Opacity
                    </span>
                    <span className="wm-kv-val">
                      {formatNum(evaluatedTransform.opacity * 100, 1)}%
                    </span>
                  </div>

                  {(evaluatedTransform.skew.x !== 0 || evaluatedTransform.skew.y !== 0) && (
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Skew</span>
                      <span className="wm-kv-val">
                        {formatNum(evaluatedTransform.skew.x, 2)},{' '}
                        {formatNum(evaluatedTransform.skew.y, 2)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Fill & Layer Content */}
              <div className="wm-insp-section">
                <div className="wm-insp-section-title">
                  <span>Fill &amp; Source</span>
                  {selectedLayer.shapeType && (
                    <span className="wm-mono">{selectedLayer.shapeType}</span>
                  )}
                </div>
                <div className="wm-kv-grid wm-mono">
                  <div className="wm-kv-row">
                    <span className="wm-kv-key">Fill Type</span>
                    <span className="wm-kv-val">{selectedLayer.fillType ?? 'none'}</span>
                  </div>

                  {selectedLayer.fillColor && (
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Fill Color</span>
                      <span className="wm-kv-val">
                        <span
                          className="wm-color-swatch"
                          style={{ background: solidColorToCss(selectedLayer.fillColor.value) }}
                        />
                        {solidColorToHex(selectedLayer.fillColor.value)}
                      </span>
                    </div>
                  )}

                  {selectedLayer.fillGradient && (
                    <div className="wm-kv-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                      <span className="wm-kv-key">
                        Gradient ({selectedLayer.fillGradient.type})
                      </span>
                      <div
                        className="wm-gradient-bar"
                        style={{
                          background: `linear-gradient(90deg, ${solidColorToCss(selectedLayer.fillGradient.startColor)}, ${solidColorToCss(selectedLayer.fillGradient.endColor)})`,
                        }}
                      />
                    </div>
                  )}

                  {(selectedLayer.fillImage || selectedLayer.fillVideo || selectedLayer.src) && (
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Media URI</span>
                      <span
                        className="wm-kv-val"
                        title={
                          selectedLayer.fillImage ?? selectedLayer.fillVideo ?? selectedLayer.src
                        }
                      >
                        {selectedLayer.fillImage ?? selectedLayer.fillVideo ?? selectedLayer.src}
                      </span>
                    </div>
                  )}

                  {selectedLayer.mediaFillMode && (
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Crop Mode</span>
                      <span className="wm-kv-val">{selectedLayer.mediaFillMode}</span>
                    </div>
                  )}

                  {selectedLayer.text && (
                    <>
                      <div className="wm-kv-row">
                        <span className="wm-kv-key">Text</span>
                        <span className="wm-kv-val" title={selectedLayer.text.content}>
                          {selectedLayer.text.content}
                        </span>
                      </div>
                      <div className="wm-kv-row">
                        <span className="wm-kv-key">Font</span>
                        <span className="wm-kv-val">
                          {selectedLayer.text.font} · {selectedLayer.text.fontSize}px
                        </span>
                      </div>
                    </>
                  )}

                  {selectedLayer.nestedScene && (
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Nested Scene</span>
                      <span className="wm-kv-val">
                        {selectedLayer.nestedScene.layers.length} layers ·{' '}
                        {selectedLayer.nestedScene.scene.width}×
                        {selectedLayer.nestedScene.scene.height}
                      </span>
                    </div>
                  )}

                  {selectedLayer.camera && (
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Camera</span>
                      <span className="wm-kv-val">
                        {selectedLayer.camera.type} · FOV {formatNum(selectedLayer.camera.fov.value, 1)}°
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Expandable Effect Stack */}
              <div className="wm-insp-section">
                <div className="wm-insp-section-title">
                  <span>Effect Stack ({selectedLayer.effects.length})</span>
                  {selectedLayer.effects.length > 0 && (
                    <button
                      type="button"
                      className="wm-btn wm-btn-sm wm-btn-ghost"
                      onClick={() => {
                        const allOpen = selectedLayer.effects.every(
                          (fx, idx) => expandedEffects[`${selectedLayer.id}:${idx}:${fx.id}`],
                        );
                        const next: Record<string, boolean> = {};
                        selectedLayer.effects.forEach((fx, idx) => {
                          next[`${selectedLayer.id}:${idx}:${fx.id}`] = !allOpen;
                        });
                        setExpandedEffects(next);
                      }}
                    >
                      Toggle All
                    </button>
                  )}
                </div>

                {selectedLayer.effects.length === 0 ? (
                  <div className="wm-panel-empty" style={{ padding: '16px 12px' }}>
                    No effects attached to this layer.
                  </div>
                ) : (
                  <div className="wm-fx-list">
                    {selectedLayer.effects.map((effect, idx) => {
                      const key = `${selectedLayer.id}:${idx}:${effect.id}`;
                      const isOpen = Boolean(expandedEffects[key]);
                      const catalogEntry = catalogById.get(effect.id);
                      const friendlyName = catalogEntry?.name || formatShortEffectId(effect.id);
                      const props = getEffectProperties(effect);
                      const keyedCount = props.filter(
                        (p) => p.keyed || p.keyframes.length > 0,
                      ).length;

                      return (
                        <div key={key} className="wm-fx-card">
                          <button
                            type="button"
                            className="wm-fx-header"
                            onClick={() => toggleEffectExpanded(key)}
                            aria-expanded={isOpen}
                          >
                            <div className="wm-fx-header-left">
                              <svg
                                className={`wm-fx-chevron ${isOpen ? 'is-open' : ''}`}
                                width="12"
                                height="12"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2.5"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <polyline points="9 18 15 12 9 6" />
                              </svg>
                              <span className="wm-fx-name" title={friendlyName}>
                                {friendlyName}
                              </span>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                              {effect.hidden && <span className="wm-chip">hidden</span>}
                              {keyedCount > 0 && (
                                <span className="wm-chip wm-chip-kf wm-mono">
                                  ◆ {keyedCount}
                                </span>
                              )}
                              <span className="wm-chip wm-mono">{props.length}p</span>
                            </div>
                          </button>

                          <div className="wm-fx-id wm-mono" title={effect.id}>
                            {effect.id}
                          </div>

                          {isOpen && (
                            <div className="wm-fx-params wm-mono">
                              {props.length === 0 ? (
                                <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                                  No explicit XML properties
                                </span>
                              ) : (
                                props.map((prop) => {
                                  const isKeyed = prop.keyed || prop.keyframes.length > 0;
                                  const formatted = formatPropertyValue(prop);
                                  const colorSwatch = isSolidColor(prop.value)
                                    ? solidColorToCss(prop.value)
                                    : null;

                                  return (
                                    <div key={prop.name} className="wm-fx-param-row">
                                      <div className="wm-fx-param-left">
                                        <span className="wm-fx-param-name" title={prop.name}>
                                          {prop.name}
                                        </span>
                                        <span className="wm-chip">{prop.type}</span>
                                      </div>
                                      <div className="wm-fx-param-right">
                                        {colorSwatch && (
                                          <span
                                            className="wm-color-swatch"
                                            style={{ background: colorSwatch, marginRight: 0 }}
                                          />
                                        )}
                                        <span className="wm-fx-param-val" title={formatted}>
                                          {formatted}
                                        </span>
                                        {isKeyed ? (
                                          <span
                                            className="wm-chip wm-chip-kf"
                                            title={`${prop.keyframes.length} keyframes`}
                                          >
                                            ◆ {prop.keyframes.length || 'KF'}
                                          </span>
                                        ) : (
                                          <span className="wm-chip wm-chip-static">static</span>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
