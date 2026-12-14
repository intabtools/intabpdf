import { useEffect, useState } from 'react';
import { Lock, Plus, Trash2 } from 'lucide-react';
import { colors, height, width, type Point, type Rectangle } from '../core/editor/scene';

interface EditorInspectorProps {
  objects: Rectangle[];
  selected: string;
  item: Rectangle | undefined;
  ready: boolean;
  busy: boolean;
  section?: 'all' | 'properties' | 'layers';
  onSelect: (id: string) => void;
  onAdd: () => void;
  onMove: (id: string, p: Point) => void;
  onRemove: () => void;
}

export default function EditorInspector({
  objects,
  selected,
  item,
  ready,
  busy,
  section = 'all',
  onSelect,
  onAdd,
  onMove,
  onRemove,
}: EditorInspectorProps) {
  const showProperties = section === 'all' || section === 'properties';
  const showLayers = section === 'all' || section === 'layers';
  const [hasKeyboardPointer, setHasKeyboardPointer] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(hover: hover) and (pointer: fine)').matches
      : true,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(hover: hover) and (pointer: fine)');
    const update = () => setHasKeyboardPointer(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  return (
    <div className="ed-inspector-body" inert={busy}>
      {showProperties && (
        <section className="ed-section" aria-label="Object properties">
          {section === 'all' && (
            <div className="ed-section-head">
              <h2>Properties</h2>
              <span className="ed-count">{objects.length} / 2</span>
            </div>
          )}

          {item ? (
            <>
              <div className="ed-selected-chip">
                <i style={{ background: colors[item.fill] }} aria-hidden="true" />
                <span>
                  Rectangle {objects.findIndex((o) => o.id === item.id) + 1} · {width}×{height} pt
                </span>
              </div>
              <form
                className="ed-props-form"
                key={`${item.id}-${item.x}-${item.y}`}
                onSubmit={(e) => {
                  e.preventDefault();
                  const data = new FormData(e.currentTarget);
                  onMove(item.id, { x: Number(data.get('x')), y: Number(data.get('y')) });
                }}
              >
                {(['x', 'y'] as const).map((axis) => (
                  <label key={axis} className="ed-field">
                    <span>{axis.toUpperCase()} (pt)</span>
                    <input
                      name={axis}
                      required
                      type="number"
                      step="any"
                      min="0"
                      defaultValue={item[axis]}
                    />
                  </label>
                ))}
                <button type="submit" className="ed-apply-btn" disabled={!ready}>
                  Apply
                </button>
              </form>
              <div className="ed-props-actions">
                <button
                  type="button"
                  className="ed-danger-btn"
                  aria-label="Delete rectangle"
                  title="Delete rectangle"
                  disabled={!ready}
                  onClick={onRemove}
                >
                  <Trash2 size={16} aria-hidden="true" />
                  Delete rectangle
                </button>
              </div>
              <p className="ed-hint">
                {hasKeyboardPointer
                  ? 'Drag on canvas or use arrow keys (Shift for 10 pt).'
                  : 'Drag on canvas to move.'}
              </p>
            </>
          ) : (
            <div className="ed-empty-props">
              <p>
                {objects.length === 0
                  ? 'Add a rectangle on this page to place and position it.'
                  : 'Select a rectangle on the canvas or in Layers to edit its coordinates.'}
              </p>
              {objects.length < 2 && (
                <button
                  type="button"
                  className="ed-secondary-btn"
                  disabled={!ready || objects.length >= 2}
                  onClick={onAdd}
                >
                  <Plus size={16} aria-hidden="true" />
                  Add rectangle
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {showLayers && (
        <section className="ed-section" aria-label="Layers">
          {section === 'all' && (
            <div className="ed-section-head">
              <h2>Layers</h2>
              <span className="ed-count">{objects.length} added</span>
            </div>
          )}

          <div className="ed-layer-list" role="list">
            {[...objects].reverse().map((o) => {
              const index = objects.findIndex((itemObj) => itemObj.id === o.id);
              const isSelected = selected === o.id;
              return (
                <button
                  key={o.id}
                  type="button"
                  role="listitem"
                  className={`ed-layer-item ${isSelected ? 'is-selected' : ''}`}
                  aria-pressed={isSelected}
                  onClick={() => onSelect(o.id)}
                >
                  <i style={{ background: colors[o.fill] }} aria-hidden="true" />
                  <span className="ed-layer-name">Rectangle {index + 1}</span>
                  <span className="ed-layer-coords">
                    {Math.round(o.x)}, {Math.round(o.y)}
                  </span>
                </button>
              );
            })}

            <div className="ed-layer-base" role="listitem" aria-label="Original PDF page (read-only)">
              <Lock size={14} aria-hidden="true" />
              <span className="ed-layer-name">Original PDF page</span>
              <span className="ed-layer-badge">Read-only</span>
            </div>
          </div>

          <p className="ed-hint">
            Original PDF text and artwork stay intact underneath and are not directly editable.
          </p>
        </section>
      )}
    </div>
  );
}
