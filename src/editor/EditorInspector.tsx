import { useEffect, useRef, useState } from 'react';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  ClipboardPaste,
  Copy,
  Group,
  Link2,
  Lock,
  Plus,
  RotateCcw,
  RotateCw,
  Scissors,
  Trash2,
  Ungroup,
  Unlink2,
} from 'lucide-react';
import {
  getSelectedUnits,
  selectionTransformCapabilities,
  type AlignMode,
  type DistributeAxis,
  type LayerOrderOp,
} from '../core/editor/actions';
import { MAX_STROKE_WIDTH, MIN_OBJECT_SIZE, normalizeAngle, snapAngle } from '../core/editor/geometry';
import {
  colors,
  MAX_OBJECTS_PER_PAGE,
  normalizeOpacity,
  type PageScene,
  type RectObject,
} from '../core/editor/scene';

const PRESET_COLORS = [colors.blue, colors.orange, '#16a34a', '#111827'];
const fmt = (n: number) => {
  const rounded = Number(n.toFixed(2));
  return String(rounded === 0 ? 0 : rounded);
};

interface EditorInspectorProps {
  pageScene: PageScene;
  selectedIds: string[];
  multiSelectMode: boolean;
  ready: boolean;
  busy: boolean;
  canPaste: boolean;
  section?: 'all' | 'properties' | 'layers';
  onSelectIds: (ids: string[], mode?: 'replace' | 'toggle') => void;
  onAdd: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onGroup: () => void;
  onUngroup: () => void;
  onOrder: (op: LayerOrderOp) => void;
  onAlign: (mode: AlignMode) => void;
  onDistribute: (axis: DistributeAxis) => void;
  onRotateSelection: (deltaDeg: number) => void;
  onPreview: (next: RectObject | null) => void;
  onCommitProps: (
    id: string,
    patch: {
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      changedAxis?: 'width' | 'height';
      rotation?: number;
      aspectLocked?: boolean;
      fillEnabled?: boolean;
      fillColor?: string;
      strokeEnabled?: boolean;
      strokeColor?: string;
      strokeWidth?: number;
      opacity?: number;
    },
  ) => void;
}

export default function EditorInspector({
  pageScene,
  selectedIds,
  multiSelectMode,
  ready,
  busy,
  canPaste,
  section = 'all',
  onSelectIds,
  onAdd,
  onDuplicate,
  onRemove,
  onCopy,
  onCut,
  onPaste,
  onGroup,
  onUngroup,
  onOrder,
  onAlign,
  onDistribute,
  onRotateSelection,
  onPreview,
  onCommitProps,
}: EditorInspectorProps) {
  const showProperties = section === 'all' || section === 'properties';
  const showLayers = section === 'all' || section === 'layers';
  const [hasKeyboardPointer, setHasKeyboardPointer] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(hover: hover) and (pointer: fine)').matches
      : true,
  );
  const [opacityDraft, setOpacityDraft] = useState<number | null>(null);
  const scrubbingOpacity = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(hover: hover) and (pointer: fine)');
    const update = () => setHasKeyboardPointer(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  const objects = pageScene.objects;
  const selectedUnits = getSelectedUnits(pageScene, selectedIds);
  const allUnits = getSelectedUnits(
    pageScene,
    objects.map((o) => o.id),
  );
  const selectedMembers = objects.filter((o) =>
    selectedUnits.some((u) => u.memberIds.includes(o.id)),
  );
  const singleItem = selectedMembers.length === 1 ? selectedMembers[0] : undefined;
  const caps = selectionTransformCapabilities(pageScene, selectedIds);
  const canGroup = selectedUnits.length >= 2;
  const canUngroup = selectedUnits.some((u) => u.kind === 'group');
  const canDistribute = selectedUnits.length >= 3;
  const canReorder = selectedUnits.length >= 1 && allUnits.length >= 2;

  const displayedOpacity =
    opacityDraft !== null ? opacityDraft : singleItem ? Math.round(singleItem.opacity * 100) : 100;

  return (
    <div className="ed-inspector-body" inert={busy}>
      {showProperties && (
        <section className="ed-section" aria-label="Object properties">
          {section === 'all' && (
            <div className="ed-section-head">
              <h2>Properties</h2>
              <span className="ed-count">
                {objects.length} / {MAX_OBJECTS_PER_PAGE}
              </span>
            </div>
          )}

          {singleItem ? (
            <>
              <div className="ed-selected-chip">
                <i
                  style={{
                    background: singleItem.fillEnabled ? singleItem.fillColor : 'transparent',
                    border: singleItem.strokeEnabled
                      ? `2px solid ${singleItem.strokeColor}`
                      : '1px solid var(--border)',
                  }}
                  aria-hidden="true"
                />
                <span>
                  Rectangle {objects.findIndex((o) => o.id === singleItem.id) + 1} ·{' '}
                  {fmt(singleItem.width)}×{fmt(singleItem.height)} pt
                </span>
              </div>

              <form
                className="ed-transform-form"
                key={`${singleItem.id}-${singleItem.x}-${singleItem.y}-${singleItem.width}-${singleItem.height}-${singleItem.rotation}-${singleItem.strokeWidth}-${singleItem.aspectLocked}`}
                onSubmit={(e) => {
                  e.preventDefault();
                  const data = new FormData(e.currentTarget);
                  const nextX = Number(data.get('x'));
                  const nextY = Number(data.get('y'));
                  const nextW = Number(data.get('width'));
                  const nextH = Number(data.get('height'));
                  const nextRot = Number(data.get('rotation'));
                  const nextSw = data.has('strokeWidth')
                    ? Number(data.get('strokeWidth'))
                    : singleItem.strokeWidth;

                  const patch: Parameters<typeof onCommitProps>[1] = {};
                  if (Number.isFinite(nextX) && Math.abs(nextX - Number(fmt(singleItem.x))) > 1e-6) {
                    patch.x = nextX;
                  }
                  if (Number.isFinite(nextY) && Math.abs(nextY - Number(fmt(singleItem.y))) > 1e-6) {
                    patch.y = nextY;
                  }
                  const wChanged =
                    Number.isFinite(nextW) &&
                    Math.abs(nextW - Number(fmt(singleItem.width))) > 1e-6;
                  const hChanged =
                    Number.isFinite(nextH) &&
                    Math.abs(nextH - Number(fmt(singleItem.height))) > 1e-6;
                  if (wChanged || hChanged) {
                    patch.width = nextW;
                    patch.height = nextH;
                    patch.changedAxis = wChanged ? 'width' : 'height';
                  }
                  if (
                    Number.isFinite(nextRot) &&
                    Math.abs(normalizeAngle(nextRot) - Number(fmt(singleItem.rotation))) > 1e-6
                  ) {
                    patch.rotation = normalizeAngle(nextRot);
                  }
                  if (
                    singleItem.strokeEnabled &&
                    Number.isFinite(nextSw) &&
                    Math.abs(nextSw - Number(fmt(singleItem.strokeWidth))) > 1e-6
                  ) {
                    patch.strokeWidth = nextSw;
                  }
                  if (Object.keys(patch).length > 0) {
                    onCommitProps(singleItem.id, patch);
                  }
                }}
              >
                <div className="ed-grid-2">
                  <label className="ed-field">
                    <span>X (pt)</span>
                    <input
                      name="x"
                      required
                      type="number"
                      step="any"
                      defaultValue={fmt(singleItem.x)}
                    />
                  </label>
                  <label className="ed-field">
                    <span>Y (pt)</span>
                    <input
                      name="y"
                      required
                      type="number"
                      step="any"
                      defaultValue={fmt(singleItem.y)}
                    />
                  </label>
                </div>

                <div className="ed-size-row">
                  <label className="ed-field">
                    <span>W (pt)</span>
                    <input
                      name="width"
                      required
                      type="number"
                      step="any"
                      min={MIN_OBJECT_SIZE}
                      defaultValue={fmt(singleItem.width)}
                    />
                  </label>
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn ed-aspect-btn"
                    aria-label="Lock aspect ratio"
                    aria-pressed={singleItem.aspectLocked}
                    title={singleItem.aspectLocked ? 'Aspect ratio locked' : 'Lock aspect ratio'}
                    disabled={!ready}
                    onClick={() =>
                      onCommitProps(singleItem.id, { aspectLocked: !singleItem.aspectLocked })
                    }
                  >
                    {singleItem.aspectLocked ? (
                      <Link2 size={15} aria-hidden="true" />
                    ) : (
                      <Unlink2 size={15} aria-hidden="true" />
                    )}
                  </button>
                  <label className="ed-field">
                    <span>H (pt)</span>
                    <input
                      name="height"
                      required
                      type="number"
                      step="any"
                      min={MIN_OBJECT_SIZE}
                      defaultValue={fmt(singleItem.height)}
                    />
                  </label>
                </div>

                <div className="ed-rot-row">
                  <label className="ed-field">
                    <span>Rotation (°)</span>
                    <input
                      name="rotation"
                      required
                      type="number"
                      step="any"
                      min={-180}
                      max={360}
                      defaultValue={fmt(singleItem.rotation)}
                    />
                  </label>
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn"
                    aria-label="Rotate -15 degrees"
                    title="Rotate -15°"
                    disabled={!ready}
                    onClick={() =>
                      onCommitProps(singleItem.id, {
                        rotation: snapAngle(singleItem.rotation - 15, 15),
                      })
                    }
                  >
                    <RotateCcw size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn"
                    aria-label="Rotate +15 degrees"
                    title="Rotate +15°"
                    disabled={!ready}
                    onClick={() =>
                      onCommitProps(singleItem.id, {
                        rotation: snapAngle(singleItem.rotation + 15, 15),
                      })
                    }
                  >
                    <RotateCw size={15} aria-hidden="true" />
                  </button>
                  <button type="submit" className="ed-apply-btn" disabled={!ready}>
                    Apply
                  </button>
                </div>

                <div className="ed-appearance-block">
                  <div className="ed-appear-row">
                    <label className="ed-toggle-label">
                      <input
                        type="checkbox"
                        checked={singleItem.fillEnabled}
                        disabled={!ready}
                        onChange={(e) => {
                          const enabled = e.target.checked;
                          onCommitProps(singleItem.id, {
                            fillEnabled: enabled,
                            ...(!enabled && !singleItem.strokeEnabled
                              ? { strokeEnabled: true }
                              : {}),
                          });
                        }}
                      />
                      <span>Fill</span>
                    </label>
                    <div className="ed-color-controls">
                      {PRESET_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          className={`ed-swatch ${
                            singleItem.fillEnabled && singleItem.fillColor === c ? 'is-active' : ''
                          }`}
                          style={{ background: c }}
                          aria-label={`Fill color ${c}`}
                          disabled={!ready}
                          onClick={() =>
                            onCommitProps(singleItem.id, { fillEnabled: true, fillColor: c })
                          }
                        />
                      ))}
                      <input
                        type="color"
                        className="ed-color-input"
                        aria-label="Fill color"
                        value={singleItem.fillColor}
                        disabled={!ready}
                        onChange={(e) =>
                          onCommitProps(singleItem.id, {
                            fillEnabled: true,
                            fillColor: e.target.value.toLowerCase(),
                          })
                        }
                      />
                    </div>
                  </div>

                  <div className="ed-appear-row">
                    <label className="ed-toggle-label">
                      <input
                        type="checkbox"
                        checked={singleItem.strokeEnabled}
                        disabled={!ready}
                        onChange={(e) => {
                          const enabled = e.target.checked;
                          onCommitProps(singleItem.id, {
                            strokeEnabled: enabled,
                            ...(!enabled && !singleItem.fillEnabled ? { fillEnabled: true } : {}),
                          });
                        }}
                      />
                      <span>Stroke</span>
                    </label>
                    <div className="ed-color-controls">
                      <input
                        type="color"
                        className="ed-color-input"
                        aria-label="Stroke color"
                        value={singleItem.strokeColor}
                        disabled={!ready || !singleItem.strokeEnabled}
                        onChange={(e) =>
                          onCommitProps(singleItem.id, {
                            strokeColor: e.target.value.toLowerCase(),
                          })
                        }
                      />
                      <label className="ed-inline-num">
                        <span>Width</span>
                        <input
                          name="strokeWidth"
                          aria-label="Stroke width (pt)"
                          type="number"
                          min={0.5}
                          max={MAX_STROKE_WIDTH}
                          step={0.5}
                          disabled={!ready || !singleItem.strokeEnabled}
                          defaultValue={fmt(singleItem.strokeWidth)}
                          onBlur={(e) => {
                            const val = Number(e.currentTarget.value);
                            if (
                              singleItem.strokeEnabled &&
                              Number.isFinite(val) &&
                              Math.abs(val - singleItem.strokeWidth) > 1e-6
                            ) {
                              onCommitProps(singleItem.id, { strokeWidth: val });
                            }
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  <label className="ed-opacity-row">
                    <span>Opacity</span>
                    <input
                      type="range"
                      aria-label="Opacity (%)"
                      min={5}
                      max={100}
                      step={5}
                      value={displayedOpacity}
                      disabled={!ready}
                      onPointerDown={() => {
                        scrubbingOpacity.current = true;
                      }}
                      onChange={(e) => {
                        const pct = Number(e.currentTarget.value);
                        const nextOpacity = normalizeOpacity(pct / 100);
                        if (scrubbingOpacity.current) {
                          setOpacityDraft(pct);
                          onPreview({ ...singleItem, opacity: nextOpacity });
                        } else {
                          setOpacityDraft(null);
                          onPreview(null);
                          onCommitProps(singleItem.id, { opacity: nextOpacity });
                        }
                      }}
                      onPointerUp={() => {
                        if (!scrubbingOpacity.current) return;
                        scrubbingOpacity.current = false;
                        if (opacityDraft !== null) {
                          const nextOpacity = normalizeOpacity(opacityDraft / 100);
                          setOpacityDraft(null);
                          onPreview(null);
                          onCommitProps(singleItem.id, { opacity: nextOpacity });
                        }
                      }}
                      onPointerCancel={() => {
                        scrubbingOpacity.current = false;
                        setOpacityDraft(null);
                        onPreview(null);
                      }}
                      onBlur={() => {
                        if (!scrubbingOpacity.current) return;
                        scrubbingOpacity.current = false;
                        if (opacityDraft !== null) {
                          const nextOpacity = normalizeOpacity(opacityDraft / 100);
                          setOpacityDraft(null);
                          onPreview(null);
                          onCommitProps(singleItem.id, { opacity: nextOpacity });
                        }
                      }}
                    />
                    <span className="ed-count">{displayedOpacity}%</span>
                  </label>
                </div>
              </form>
            </>
          ) : selectedMembers.length >= 2 && caps.frameBox ? (
            <>
              <div className="ed-selected-chip">
                <span>
                  {caps.singleRootGroup
                    ? `Group (${selectedMembers.length} items)`
                    : `${selectedMembers.length} objects selected`}{' '}
                  · {fmt(caps.frameBox.width)}×{fmt(caps.frameBox.height)} pt
                </span>
              </div>

              {!caps.canFreeResize && (
                <p className="ed-hint" role="note">
                  Mixed child angles: move, proportional corner scale, and rotation supported; free stretching is disabled to prevent distortion.
                </p>
              )}

              <div className="ed-rot-row">
                <button
                  type="button"
                  className="ed-btn"
                  aria-label="Rotate -15 degrees"
                  disabled={!ready}
                  onClick={() => onRotateSelection(-15)}
                >
                  <RotateCcw size={15} aria-hidden="true" />
                  <span>-15°</span>
                </button>
                <button
                  type="button"
                  className="ed-btn"
                  aria-label="Rotate +15 degrees"
                  disabled={!ready}
                  onClick={() => onRotateSelection(15)}
                >
                  <RotateCw size={15} aria-hidden="true" />
                  <span>+15°</span>
                </button>
                {canGroup && (
                  <button
                    type="button"
                    className="ed-btn"
                    aria-label="Group selection"
                    disabled={!ready}
                    onClick={onGroup}
                  >
                    <Group size={15} aria-hidden="true" />
                    <span>Group</span>
                  </button>
                )}
                {canUngroup && (
                  <button
                    type="button"
                    className="ed-btn"
                    aria-label="Ungroup selection"
                    disabled={!ready}
                    onClick={onUngroup}
                  >
                    <Ungroup size={15} aria-hidden="true" />
                    <span>Ungroup</span>
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="ed-empty-props">
              <p>
                {objects.length === 0
                  ? 'Add a rectangle to adjust its position, size, rotation and appearance.'
                  : 'Select an object or drag on the canvas to select multiple items.'}
              </p>
              <div className="ed-props-actions">
                {objects.length < MAX_OBJECTS_PER_PAGE && (
                  <button
                    type="button"
                    className="ed-secondary-btn"
                    disabled={!ready || objects.length >= MAX_OBJECTS_PER_PAGE}
                    onClick={onAdd}
                  >
                    <Plus size={16} aria-hidden="true" />
                    Add rectangle
                  </button>
                )}
                {canPaste && (
                  <button
                    type="button"
                    className="ed-secondary-btn"
                    disabled={!ready || objects.length >= MAX_OBJECTS_PER_PAGE}
                    onClick={onPaste}
                  >
                    <ClipboardPaste size={16} aria-hidden="true" />
                    Paste
                  </button>
                )}
              </div>
            </div>
          )}

          {selectedMembers.length >= 1 && (
            <>
              {/* Alignment & distribution */}
              <div className="ed-arrange-block">
                <div className="ed-arrange-row" role="group" aria-label="Align">
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn"
                    aria-label="Align left"
                    title="Align left"
                    disabled={!ready}
                    onClick={() => onAlign('left')}
                  >
                    <AlignStartVertical size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn"
                    aria-label="Align horizontal center"
                    title="Align horizontal center"
                    disabled={!ready}
                    onClick={() => onAlign('hcenter')}
                  >
                    <AlignCenterVertical size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn"
                    aria-label="Align right"
                    title="Align right"
                    disabled={!ready}
                    onClick={() => onAlign('right')}
                  >
                    <AlignEndVertical size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn"
                    aria-label="Align top"
                    title="Align top"
                    disabled={!ready}
                    onClick={() => onAlign('top')}
                  >
                    <AlignStartHorizontal size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn"
                    aria-label="Align vertical center"
                    title="Align vertical center"
                    disabled={!ready}
                    onClick={() => onAlign('vcenter')}
                  >
                    <AlignCenterHorizontal size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn"
                    aria-label="Align bottom"
                    title="Align bottom"
                    disabled={!ready}
                    onClick={() => onAlign('bottom')}
                  >
                    <AlignEndHorizontal size={15} aria-hidden="true" />
                  </button>
                </div>

                <div className="ed-arrange-row" role="group" aria-label="Distribute">
                  <button
                    type="button"
                    className="ed-btn"
                    aria-label="Distribute horizontally"
                    title="Distribute horizontally (3+ selected)"
                    disabled={!ready || !canDistribute}
                    onClick={() => onDistribute('horizontal')}
                  >
                    <AlignHorizontalSpaceAround size={15} aria-hidden="true" />
                    <span>Dist. H</span>
                  </button>
                  <button
                    type="button"
                    className="ed-btn"
                    aria-label="Distribute vertically"
                    title="Distribute vertically (3+ selected)"
                    disabled={!ready || !canDistribute}
                    onClick={() => onDistribute('vertical')}
                  >
                    <AlignVerticalSpaceAround size={15} aria-hidden="true" />
                    <span>Dist. V</span>
                  </button>
                </div>
              </div>

              {/* Clipboard, Duplicate, Delete */}
              <div className="ed-props-actions">
                <button
                  type="button"
                  className="ed-btn ed-icon-btn"
                  aria-label="Copy"
                  title="Copy (Ctrl+C)"
                  disabled={!ready}
                  onClick={onCopy}
                >
                  <Copy size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="ed-btn ed-icon-btn"
                  aria-label="Cut"
                  title="Cut (Ctrl+X)"
                  disabled={!ready}
                  onClick={onCut}
                >
                  <Scissors size={15} aria-hidden="true" />
                </button>
                {canPaste && (
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn"
                    aria-label="Paste"
                    title="Paste (Ctrl+V)"
                    disabled={!ready || objects.length >= MAX_OBJECTS_PER_PAGE}
                    onClick={onPaste}
                  >
                    <ClipboardPaste size={15} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className="ed-secondary-btn"
                  aria-label={selectedMembers.length > 1 ? 'Duplicate selection' : 'Duplicate rectangle'}
                  title="Duplicate (Ctrl+D)"
                  disabled={!ready || objects.length + selectedMembers.length > MAX_OBJECTS_PER_PAGE}
                  onClick={onDuplicate}
                >
                  <span>Duplicate</span>
                </button>
                <button
                  type="button"
                  className="ed-danger-btn"
                  aria-label={selectedMembers.length > 1 ? 'Delete selection' : 'Delete rectangle'}
                  title="Delete"
                  disabled={!ready}
                  onClick={onRemove}
                >
                  <Trash2 size={15} aria-hidden="true" />
                  <span>Delete</span>
                </button>
              </div>
              <p className="ed-hint">
                {hasKeyboardPointer
                  ? 'Drag to move, use handles to resize/rotate, Shift-click or drag canvas to multi-select, or use arrow keys.'
                  : 'Drag on canvas to move, or use handles to resize and rotate.'}
              </p>
            </>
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

          {allUnits.length >= 2 && (
            <div className="ed-order-row" role="group" aria-label="Layer order">
              <button
                type="button"
                className="ed-btn ed-icon-btn"
                aria-label="Bring to front"
                title="Bring to front"
                disabled={!ready || !canReorder}
                onClick={() => onOrder('front')}
              >
                <ArrowUpToLine size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="ed-btn ed-icon-btn"
                aria-label="Bring forward"
                title="Bring forward"
                disabled={!ready || !canReorder}
                onClick={() => onOrder('forward')}
              >
                <ArrowUp size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="ed-btn ed-icon-btn"
                aria-label="Send backward"
                title="Send backward"
                disabled={!ready || !canReorder}
                onClick={() => onOrder('backward')}
              >
                <ArrowDown size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="ed-btn ed-icon-btn"
                aria-label="Send to back"
                title="Send to back"
                disabled={!ready || !canReorder}
                onClick={() => onOrder('back')}
              >
                <ArrowDownToLine size={15} aria-hidden="true" />
              </button>
            </div>
          )}

          <div className="ed-layer-list" role="list">
            {[...allUnits].reverse().map((unit) => {
              const isSelected = unit.memberIds.some((id) => selectedIds.includes(id));
              if (unit.kind === 'group') {
                const members = unit.memberIds
                  .map((id) => ({
                    obj: objects.find((o) => o.id === id)!,
                    index: objects.findIndex((o) => o.id === id),
                  }))
                  .reverse();
                return (
                  <div key={unit.id} className={`ed-layer-group ${isSelected ? 'is-selected' : ''}`}>
                    <button
                      type="button"
                      role="listitem"
                      className={`ed-layer-item ${isSelected ? 'is-selected' : ''}`}
                      aria-pressed={isSelected}
                      onClick={(e) =>
                        onSelectIds(
                          unit.memberIds,
                          e.shiftKey || e.ctrlKey || e.metaKey || multiSelectMode ? 'toggle' : 'replace',
                        )
                      }
                    >
                      <Group size={14} aria-hidden="true" />
                      <span className="ed-layer-name">Group ({members.length})</span>
                      <span className="ed-layer-coords">
                        {Math.round(unit.aabb.width)}×{Math.round(unit.aabb.height)}
                      </span>
                    </button>
                    <div className="ed-layer-children">
                      {members.map(({ obj, index }) => (
                        <button
                          key={obj.id}
                          type="button"
                          className="ed-layer-child"
                          onClick={(e) =>
                            onSelectIds(
                              unit.memberIds,
                              e.shiftKey || e.ctrlKey || e.metaKey || multiSelectMode ? 'toggle' : 'replace',
                            )
                          }
                        >
                          <i
                            style={{
                              background: obj.fillEnabled ? obj.fillColor : 'transparent',
                              border: obj.strokeEnabled ? `2px solid ${obj.strokeColor}` : 'none',
                            }}
                            aria-hidden="true"
                          />
                          <span className="ed-layer-name">Rectangle {index + 1}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              }
              const obj = objects.find((o) => o.id === unit.id)!;
              const index = objects.findIndex((o) => o.id === obj.id);
              return (
                <button
                  key={obj.id}
                  type="button"
                  role="listitem"
                  className={`ed-layer-item ${isSelected ? 'is-selected' : ''}`}
                  aria-pressed={isSelected}
                  onClick={(e) =>
                    onSelectIds(
                      [obj.id],
                      e.shiftKey || e.ctrlKey || e.metaKey || multiSelectMode ? 'toggle' : 'replace',
                    )
                  }
                >
                  <i
                    style={{
                      background: obj.fillEnabled ? obj.fillColor : 'transparent',
                      border: obj.strokeEnabled ? `2px solid ${obj.strokeColor}` : 'none',
                    }}
                    aria-hidden="true"
                  />
                  <span className="ed-layer-name">Rectangle {index + 1}</span>
                  <span className="ed-layer-coords">
                    {Math.round(obj.width)}×{Math.round(obj.height)}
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
