import { useEffect, useMemo, useRef, useState } from 'react';
import type { EffectCatalog, EffectCatalogEntry } from '@web-motion/am-render';
import '../editor-inspector.css';

export interface AddEffectModalProps {
  open: boolean;
  catalog: EffectCatalog | null;
  onSelectEffect: (entry: EffectCatalogEntry) => void;
  onClose: () => void;
}

type CategoryFilterId =
  | 'all'
  | 'blur'
  | 'color'
  | 'distortion'
  | 'transform'
  | 'procedural'
  | 'edge'
  | 'repeat'
  | 'matte'
  | 'opacity'
  | 'other';

const CATEGORY_CHIPS: ReadonlyArray<{ id: CategoryFilterId; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'blur', label: 'Blur' },
  { id: 'color', label: 'Color' },
  { id: 'distortion', label: 'Distortion' },
  { id: 'transform', label: 'Transform' },
  { id: 'procedural', label: 'Procedural' },
  { id: 'edge', label: 'Edge' },
  { id: 'repeat', label: 'Repeat' },
  { id: 'matte', label: 'Matte' },
  { id: 'opacity', label: 'Opacity' },
  { id: 'other', label: 'Other' },
];

function mapEntryToFilterCategory(entry: EffectCatalogEntry): Exclude<CategoryFilterId, 'all'> {
  const cat = (entry.category ?? '').trim().toLowerCase();
  switch (cat) {
    case 'blur':
      return 'blur';
    case 'color':
      return 'color';
    case 'distort':
    case 'distortion':
      return 'distortion';
    case 'transform':
    case '3d':
      return 'transform';
    case 'procedural':
      return 'procedural';
    case 'edge':
    case 'drawing':
      return 'edge';
    case 'repeat':
      return 'repeat';
    case 'matte':
      return 'matte';
    case 'opacity':
      return 'opacity';
    default:
      return 'other';
  }
}

function getDisplayName(entry: EffectCatalogEntry): string {
  const name = entry.name?.trim();
  if (name && name.toLowerCase() !== 'name') return name;
  const parts = entry.id.split('.');
  return parts[parts.length - 1] || entry.id;
}

function countEditableParams(entry: EffectCatalogEntry): number {
  let count = 0;
  for (const p of entry.params) {
    if (!p.id) continue;
    if (p.kind === 'texture' || p.kind === 'tip' || p.kind === 'section') continue;
    count += 1;
  }
  return count;
}

export function AddEffectModal({
  open,
  catalog,
  onSelectEffect,
  onClose,
}: AddEffectModalProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilterId>('all');
  const [showInternal, setShowInternal] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const focusTimer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(focusTimer);
  }, [open]);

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

  const { visibleBase, internalCount } = useMemo(() => {
    const all = catalog?.effects ?? [];
    let internal = 0;
    const base: EffectCatalogEntry[] = [];
    for (const entry of all) {
      if (entry.internal) {
        internal += 1;
        if (!showInternal) continue;
      }
      base.push(entry);
    }
    return { visibleBase: base, internalCount: internal };
  }, [catalog, showInternal]);

  const categoryCounts = useMemo(() => {
    const counts: Record<CategoryFilterId, number> = {
      all: visibleBase.length,
      blur: 0,
      color: 0,
      distortion: 0,
      transform: 0,
      procedural: 0,
      edge: 0,
      repeat: 0,
      matte: 0,
      opacity: 0,
      other: 0,
    };
    for (const entry of visibleBase) {
      counts[mapEntryToFilterCategory(entry)] += 1;
    }
    return counts;
  }, [visibleBase]);

  const filteredEffects = useMemo(() => {
    const tokens = query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 0);

    const matched = visibleBase.filter((entry) => {
      if (category !== 'all' && mapEntryToFilterCategory(entry) !== category) {
        return false;
      }
      if (tokens.length === 0) return true;

      const haystack = [
        getDisplayName(entry),
        entry.name ?? '',
        entry.id,
        entry.desc ?? '',
        entry.category ?? '',
        ...(entry.tags ?? []),
      ]
        .join(' ')
        .toLowerCase();

      return tokens.every((tok) => haystack.includes(tok));
    });

    const firstToken = tokens[0] ?? '';
    return matched.sort((a, b) => {
      const nameA = getDisplayName(a).toLowerCase();
      const nameB = getDisplayName(b).toLowerCase();
      if (firstToken) {
        const aStarts = nameA.startsWith(firstToken) ? 0 : 1;
        const bStarts = nameB.startsWith(firstToken) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
      }
      return nameA.localeCompare(nameB);
    });
  }, [visibleBase, category, query]);

  if (!open) return null;

  const handlePick = (entry: EffectCatalogEntry) => {
    onSelectEffect(entry);
    onClose();
  };

  return (
    <div
      className="wm-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Add Effect"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="wm-modal wme-addfx-modal">
        <div className="wm-modal-header">
          <div className="wm-modal-title-group">
            <h3>Add Effect</h3>
            <span className="wm-modal-sub wm-mono">
              {filteredEffects.length} of {visibleBase.length} effects available
            </span>
          </div>
          <button
            type="button"
            className="wm-icon-btn"
            onClick={onClose}
            aria-label="Close Add Effect modal"
          >
            ✕
          </button>
        </div>

        <div className="wm-modal-body" style={{ overflow: 'hidden' }}>
          <div className="wme-addfx-controls">
            <div className="wme-addfx-search-row">
              <input
                ref={searchInputRef}
                type="search"
                className="wm-search-input"
                placeholder="Search effects by name, ID, description, or tag…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <label className="wme-checkbox-row" style={{ flexShrink: 0 }}>
                <input
                  type="checkbox"
                  checked={showInternal}
                  onChange={(e) => setShowInternal(e.target.checked)}
                />
                <span>Show internal ({internalCount})</span>
              </label>
            </div>

            <div className="wme-cat-strip" role="tablist" aria-label="Effect categories">
              {CATEGORY_CHIPS.map((chip) => {
                const count = categoryCounts[chip.id];
                const isActive = category === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`wme-cat-chip ${isActive ? 'is-active' : ''}`}
                    onClick={() => setCategory(chip.id)}
                  >
                    <span>{chip.label}</span>
                    <span className="wme-cat-count wm-mono">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="wme-fx-catalog-scroll">
            {!catalog ? (
              <div className="wm-panel-empty">
                Effect catalog is still loading or unavailable.
              </div>
            ) : filteredEffects.length === 0 ? (
              <div className="wm-panel-empty">
                No effects match &ldquo;{query}&rdquo; in <strong>{category}</strong>.
              </div>
            ) : (
              <div className="wme-fx-catalog-grid">
                {filteredEffects.map((entry) => {
                  const displayName = getDisplayName(entry);
                  const catLabel = entry.category || mapEntryToFilterCategory(entry);
                  const paramCount = countEditableParams(entry);
                  return (
                    <div
                      key={entry.id}
                      className="wme-fx-catalog-card"
                      onClick={() => handlePick(entry)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handlePick(entry);
                        }
                      }}
                    >
                      <div className="wme-fx-catalog-top">
                        <div style={{ minWidth: 0 }}>
                          <div className="wme-fx-catalog-title">{displayName}</div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                          {entry.internal && <span className="wm-chip wm-chip-kf">internal</span>}
                          <span className="wm-chip wm-chip-fx">{catLabel}</span>
                        </div>
                      </div>

                      {entry.desc && (() => {
                        const cleanDesc = entry.desc.replace(/\\(['"])/g, '$1').replace(/\\n/g, ' ');
                        return (
                          <div className="wme-fx-catalog-desc" title={cleanDesc}>
                            {cleanDesc}
                          </div>
                        );
                      })()}

                      <div className="wme-fx-catalog-foot">
                        <span className="wme-fx-catalog-id wm-mono" title={entry.id}>
                          {entry.id} · {paramCount}p
                        </span>
                        <button
                          type="button"
                          className="wm-btn wm-btn-sm wm-btn-accent-outline"
                          onClick={(e) => {
                            e.stopPropagation();
                            handlePick(entry);
                          }}
                        >
                          + Add
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="wme-modal-footer">
          <span className="wme-hint">
            Click any effect card or <strong>+ Add</strong> to attach it to the selected layer.
          </span>
          <div className="wme-modal-footer-right">
            <button type="button" className="wm-btn wm-btn-sm" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
