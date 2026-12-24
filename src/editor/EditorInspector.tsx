import { symbolLabels } from '../core/editor/symbols';
import liberationLicense from '../core/editor/licenses/OFL.txt?raw';
import dejavuLicense from '../core/editor/licenses/DEJAVU_LICENSE.txt?raw';
import { useLayoutEffect, useRef } from 'react';
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Bold,
  ClipboardPaste,
  Crop,
  Ellipsis,
  Group,
  ImagePlus,
  Italic,
  Link2,
  Lock,
  RotateCcw,
  RotateCw,
  Strikethrough,
  Trash2,
  Underline,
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
import { MAX_STROKE_WIDTH, MIN_OBJECT_SIZE, snapAngle } from '../core/editor/geometry';
import {
  colors,
  fits,
  MAX_OBJECTS_PER_PAGE,
  normalizeOpacity,
  type Geometry,
  type PageScene,
  type SceneObject,
} from '../core/editor/scene';
import {
  MAX_TEXT_LENGTH,
  FONT_FACE_META, fontFaceCode,
  isEmbeddedFontFamily,
  findUnsupportedTextChars,
  layoutTextBox,
  MAX_FONT_SIZE,
  MAX_LINE_HEIGHT,
  MIN_FONT_SIZE,
  MIN_LINE_HEIGHT,
  normalizeTextContent,
  STANDARD_FONT_FAMILIES,
  type StandardFontFamily,
  type TextAlign,
} from '../core/editor/textLayout';

const FONT_FAMILY_LABELS: Record<StandardFontFamily, string> = {
  helvetica: 'Helvetica',
  times: 'Times',
  courier: 'Courier',
  liberation: 'Liberation Sans',
  'liberation-serif': 'Liberation Serif',
  'liberation-mono': 'Liberation Mono',
  caladea: 'Caladea',
  carlito: 'Carlito',
  'noto-sans': 'Noto Sans',
  'noto-serif': 'Noto Serif',
  'dejavu-sans': 'DejaVu Sans',
};
import ColorPicker from './ColorPicker';
import type { EditorToolMode } from './PageSurface';

const PRESET_COLORS = [colors.blue, colors.orange, '#16a34a', '#111827'];
const fmt = (n: number) => {
  const rounded = Number(n.toFixed(2));
  return String(rounded === 0 ? 0 : rounded);
};

export interface ObjectPropsPatch {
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
  strokeOpacity?: number;
  outlineEnabled?: boolean;
  outlineColor?: string;
  outlineWidth?: number;
  outlineOpacity?: number;
  text?: string;
  fontFamily?: StandardFontFamily;
  fontSize?: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikeThrough?: boolean;
  align?: TextAlign;
  letterSpacing?: number;
  lineHeight?: number;
  headStart?: boolean;
  headEnd?: boolean;
}

type NumericProperty = 'x' | 'y' | 'width' | 'height' | 'rotation' | 'strokeWidth' | 'outlineWidth' | 'fontSize' | 'letterSpacing' | 'lineHeight';
type FinishAdjustment = (cancel?: boolean, issue?: string) => void;

interface InspectorNumberProps {
  name: NumericProperty;
  amount: number;
  min?: number;
  max?: number;
  step?: number;
  disabled: boolean;
  'aria-label'?: string;
  onEdit: (value: number) => void;
  onFinish: FinishAdjustment;
}

// Keep native editing (including a partial decimal, minus sign or empty field)
// separate from the last valid scene. Never rewrite the focused input.
function InspectorNumber({ amount, onEdit, onFinish, step, ...props }: InspectorNumberProps) {
  const ref = useRef<HTMLInputElement>(null);
  const cancelling = useRef(false);
  // Positive dimensions are clamped by the shared resize geometry.
  const usable = (input: HTMLInputElement) => {
    const dimension = props.name === 'width' || props.name === 'height';
    return Number.isFinite(input.valueAsNumber) && !input.validity.rangeOverflow &&
      (dimension ? input.valueAsNumber > 0 : !input.validity.rangeUnderflow);
  };
  useLayoutEffect(() => {
    const input = ref.current;
    if (input && document.activeElement !== input) input.value = fmt(amount);
  }, [amount]);

  return (
    <input {...props} ref={ref} type="number" inputMode="decimal" step={step ?? 'any'} required
      defaultValue={fmt(amount)}
      onFocus={() => onFinish()}
      onChange={e => {
        // Step controls arrow increments. Typed fractional points are valid.
        if (usable(e.currentTarget)) {
          onEdit(e.currentTarget.valueAsNumber);
        }
      }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
        e.preventDefault();
        cancelling.current = e.key === 'Escape';
        e.currentTarget.blur();
      }}
      onBlur={e => {
        const input = e.currentTarget;
        const invalid = !usable(input);
        onFinish(cancelling.current, !cancelling.current && invalid ? input.validationMessage : '');
        cancelling.current = false;
        input.value = fmt(amount);
      }}
    />
  );
}

export interface DrawStyle {
  strokeColor: string;
  strokeWidth: number;
  opacity: number;
}

export interface InsertionColors {
  fillColor?: string;
  strokeColor?: string;
  fillEnabled: boolean;
  strokeEnabled: boolean;
}

const vectorColors = [
  [colors.blue, 'Blue'], [colors.orange, 'Orange'], ['#16a34a', 'Green'], ['#dc2626', 'Red'],
  ['#facc15', 'Yellow'], ['#111827', 'Charcoal'], ['#000000', 'Black'], ['#ffffff', 'White'],
] as const;

function VectorColor({ enabled = true, ...picker }: React.ComponentProps<typeof ColorPicker> & { enabled?: boolean }) {
  return (
    <div className="ed-color-controls ed-vector-colors">
      {vectorColors.map(([color, name]) => {
        const active = enabled && picker.value.toLowerCase() === color;
        return (
          <button key={color} type="button" className={`ed-swatch ${active ? 'is-active' : ''}`}
            style={{ backgroundColor: color }} title={name}
            aria-label={`${picker.label} ${color}`} aria-description={name} aria-pressed={active}
            disabled={picker.disabled} onClick={() => picker.onApply(color)} />
        );
      })}
      <ColorPicker {...picker} />
    </div>
  );
}

function objectKindLabel(obj: SceneObject): string {
  switch (obj.type) {
    case 'image': return obj.signature ? 'Signature' : 'Image';
    case 'rect':
      return 'Rectangle';
    case 'ellipse':
      return 'Ellipse';
    case 'line':
      return 'Line';
    case 'arrow':
      return 'Arrow';
    case 'symbol': return symbolLabels[obj.symbol];
    case 'freehand':
      return 'Drawing';
    case 'text':
      return 'Text';
  }
}

function objectLayerLabel(obj: SceneObject, index: number): string {
  if (obj.type === 'text') {
    const snippet = obj.text.replace(/\s+/g, ' ').trim();
    return snippet ? `Text: ${snippet.slice(0, 18)}${snippet.length > 18 ? '…' : ''}` : `Text ${index + 1}`;
  }
  return `${objectKindLabel(obj)} ${index + 1}`;
}

function swatchStyleForObject(obj: SceneObject): React.CSSProperties {
  if (obj.type === 'text') {
    return {
      background: obj.color,
      border: '1px solid var(--border)',
    };
  }
  if (obj.type === 'image') return { background: 'var(--accent-soft)' };
  if (obj.type === 'line' || obj.type === 'arrow' || obj.type === 'symbol' || obj.type === 'freehand') {
    return {
      background: obj.strokeColor,
      border: '1px solid var(--border)',
    };
  }
  return {
    background: obj.fillEnabled ? obj.fillColor : 'transparent',
    border: obj.strokeEnabled ? `2px solid ${obj.strokeColor}` : '1px solid var(--border)',
    borderRadius: obj.type === 'ellipse' ? '999px' : undefined,
  };
}

interface EditorInspectorProps {
  onReplace: (id: string) => void;
  onStartCrop?: (id: string) => void;
  onResetCrop?: (id: string) => void;
  pageScene: PageScene;
  geometry?: Geometry;
  selectedIds: string[];
  multiSelectMode: boolean;
  mode: EditorToolMode;
  insertion: InsertionColors;
  onInsertion: (next: InsertionColors) => void;
  drawStyle: DrawStyle;
  onChangeDrawStyle: (next: DrawStyle) => void;
  ready: boolean;
  busy: boolean;
  canPaste: boolean;
  section?: 'all' | 'properties' | 'layers';
  onSelectIds: (ids: string[], mode?: 'replace' | 'toggle') => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onActions: (button: HTMLButtonElement) => void;
  onPaste: () => void;
  onGroup: () => void;
  onUngroup: () => void;
  onOrder: (op: LayerOrderOp) => void;
  onAlign: (mode: AlignMode) => void;
  onDistribute: (axis: DistributeAxis) => void;
  onRotateSelection: (deltaDeg: number) => void;
  onPreview: (next: SceneObject | null) => void;
  onCommitProps: (id: string, patch: ObjectPropsPatch, adjusting?: boolean) => void;
  onFinishAdjustment: FinishAdjustment;
  draft: { id: string; value: string; issue: string } | null;
  onDraft: (id: string, value: string, composing: boolean, commit?: boolean) => void;
  onCancelDraft: () => void;
  textInputRef?: React.RefObject<HTMLTextAreaElement | null>;
}

export default function EditorInspector({
  onReplace,
  onStartCrop,
  onResetCrop,
  pageScene,
  geometry,
  selectedIds,
  multiSelectMode,
  mode,
  insertion, onInsertion,
  drawStyle,
  onChangeDrawStyle,
  ready,
  busy,
  canPaste,
  section = 'all',
  onSelectIds,
  onDuplicate,
  onRemove,
  onActions,
  onPaste,
  onGroup,
  onUngroup,
  onOrder,
  onAlign,
  onDistribute,
  onRotateSelection,
  onPreview,
  onCommitProps,
  onFinishAdjustment,
  draft, onDraft, onCancelDraft, textInputRef,
}: EditorInspectorProps) {
  const showProperties = section === 'all' || section === 'properties';
  const showLayers = section === 'all' || section === 'layers';
  const textComposing = useRef(false);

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

  function numeric(name: NumericProperty, amount: number) {
    return {
      name, amount, disabled: !ready || !!draft?.issue,
      onFinish: onFinishAdjustment,
      onEdit: (value: number) => {
        if (!singleItem) return;
        const patch: ObjectPropsPatch = { [name]: value };
        if (name === 'width' || name === 'height') patch.changedAxis = name;
        onCommitProps(singleItem.id, patch, true);
      },
    };
  }

  const textDraft = singleItem?.type === 'text'
    ? draft?.id === singleItem.id ? draft.value : singleItem.text
    : '';
  const caps = selectionTransformCapabilities(pageScene, selectedIds);
  const canGroup = selectedUnits.length >= 2;
  const canUngroup = selectedUnits.some((u) => u.kind === 'group');
  const canDistribute = selectedUnits.length >= 3;
  const canReorder = selectedUnits.length >= 1 && allUnits.length >= 2;

  function opacityControl(label: string, property: 'opacity' | 'strokeOpacity' | 'outlineOpacity', value: number, disabled = false) {
    if (!singleItem) return null;
    const displayedOpacity = Math.round(value * 100);
    return (
      <label className="ed-opacity-row">
        <span>{label}</span>
        <input
          type="range"
          aria-label={`${label} (%)`}
          min={5}
          max={100}
          step={5}
          value={displayedOpacity}
          disabled={disabled || !ready || !!draft?.issue}
          onFocus={() => onFinishAdjustment()}
          onChange={e => onCommitProps(singleItem.id, {
            [property]: normalizeOpacity(e.currentTarget.valueAsNumber / 100),
          }, true)}
          onPointerUp={() => onFinishAdjustment()}
          onPointerCancel={() => onFinishAdjustment(true)}
          onBlur={() => onFinishAdjustment()}
          onKeyDown={e => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onFinishAdjustment(true);
            }
          }}
        />
        <span className="ed-count">{displayedOpacity}%</span>
      </label>
    );
  }

  const normalizedTextDraft = singleItem?.type === 'text' ? normalizeTextContent(textDraft) : '';
  const unsupportedChars =
    singleItem?.type === 'text' && normalizedTextDraft.length <= MAX_TEXT_LENGTH
      ? findUnsupportedTextChars(
          normalizedTextDraft,
          singleItem.fontFamily,
          singleItem.bold,
          singleItem.italic,
        )
      : [];
  const textPreviewLayout =
    singleItem?.type === 'text'
      ? layoutTextBox(singleItem)
      : null;

  return (
    <div className="ed-inspector-body" inert={busy}>
      {showProperties && (
        <section className="ed-section" aria-label="Object properties">
          <div className="ed-section-head">
            <h2>{singleItem ? objectKindLabel(singleItem) : mode === 'draw' ? 'Drawing' : 'Selection'}</h2>
            {(selectedMembers.length > 0 || objects.length > 0 || canPaste) && (
              <button type="button" className="ed-btn ed-actions" aria-haspopup="menu"
                disabled={!ready || !!draft} onClick={e => onActions(e.currentTarget)}>
                <Ellipsis size={16} aria-hidden="true" /> Actions
              </button>
            )}
          </div>
          {singleItem ? (
            <>
              {singleItem.type === 'text' && (
                <div className="ed-text-block" key={`text-${singleItem.id}`}>
                  <label className="ed-field">
                    <span>Text content</span>
                    <textarea
                      ref={textInputRef}
                      className="ed-textarea"
                      style={{ fontKerning: isEmbeddedFontFamily(singleItem.fontFamily) || singleItem.letterSpacing ? 'none' : 'auto',
                        fontVariantLigatures: 'none', letterSpacing: `${(singleItem.letterSpacing ?? 0) / singleItem.fontSize}em`,
                        lineHeight: singleItem.lineHeight, fontWeight: singleItem.bold ? 700 : 400,
                        fontStyle: singleItem.italic ? 'italic' : 'normal', textAlign: singleItem.align,
                        fontFamily: FONT_FACE_META[fontFaceCode(singleItem.fontFamily, singleItem.bold, singleItem.italic)].cssFamily }}
                      aria-label="Text content"
                      rows={2}
                      disabled={!ready}
                      value={textDraft}
                      aria-invalid={!!draft?.issue}
                      aria-describedby={draft?.issue ? 'ed-text-error' : undefined}
                      onCompositionStart={() => { textComposing.current = true; }}
                      onCompositionEnd={(e) => {
                        textComposing.current = false;
                        onDraft(singleItem.id, e.currentTarget.value, false, e.currentTarget !== document.activeElement);
                      }}
                      onChange={(e) => onDraft(singleItem.id, e.currentTarget.value, textComposing.current)}
                      onBlur={(e) => onDraft(singleItem.id, e.currentTarget.value, textComposing.current, true)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing) return;
                        if (e.key === 'Escape') onCancelDraft();
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                          e.preventDefault();
                          onDraft(singleItem.id, e.currentTarget.value, false, true);
                        }
                      }}
                    />
                  </label>

                  {unsupportedChars.length > 0 && (
                    <div className="ed-field-alert">
                      <button
                        type="button"
                        className="ed-btn ed-compact-btn"
                        onClick={() => {
                          const badSet = new Set(unsupportedChars.map((u) => u.char));
                          const cleaned = [...textDraft].filter((ch) => !badSet.has(ch)).join('');
                          onDraft(singleItem.id, cleaned, false, true);
                        }}
                      >
                        Remove unsupported
                      </button>
                    </div>
                  )}

                  {textPreviewLayout?.overflows && (
                    <div className="ed-field-warn" role="status">
                      <span>
                        Text needs {Math.ceil(textPreviewLayout.requiredHeight)} pt height (box is{' '}
                        {Math.round(singleItem.height)} pt).
                      </span>
                      {(!geometry || fits(geometry, { ...singleItem, height: Math.ceil(textPreviewLayout.requiredHeight) })) && (
                        <button
                          type="button"
                          className="ed-btn ed-compact-btn"
                          onClick={() => {
                            const targetH = Math.ceil(textPreviewLayout.requiredHeight);
                            onCommitProps(singleItem.id, {
                              height: targetH,
                              width: singleItem.width,
                              changedAxis: 'height',
                            });
                          }}
                        >
                          Fit height
                        </button>
                      )}
                    </div>
                  )}

                  <div className="ed-grid-2">
                    <label className="ed-field">
                      <span>Font</span>
                      <select
                        aria-label="Font"
                        className="ed-select ed-select-full"
                        value={singleItem.fontFamily}
                        disabled={!ready}
                        onChange={(e) =>
                          onCommitProps(singleItem.id, {
                            fontFamily: e.currentTarget.value as StandardFontFamily,
                          })
                        }
                      >
                        {STANDARD_FONT_FAMILIES.map((f) => (
                          <option key={f} value={f}>
                            {FONT_FAMILY_LABELS[f]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="ed-field">
                      <span>Size (pt)</span>
                      <InspectorNumber {...numeric('fontSize', singleItem.fontSize)}
                        aria-label="Font size (pt)" min={MIN_FONT_SIZE} max={MAX_FONT_SIZE} step={1} />
                    </label>
                  </div>

                  {isEmbeddedFontFamily(singleItem.fontFamily) && (
                    <details className="ed-field">
                      <summary>{FONT_FAMILY_LABELS[singleItem.fontFamily]} · License</summary>
                      <small>Supports selected Latin, Greek and Cyrillic letters (precomposed, no complex shaping).</small>
                      <small style={{ whiteSpace: 'pre-wrap', userSelect: 'text', overflowWrap: 'anywhere' }}>
                        {singleItem.fontFamily === 'dejavu-sans' ? dejavuLicense : liberationLicense}
                      </small>
                    </details>
                  )}

                  <div className="ed-appear-row">
                    <span className="ed-sublabel">Color</span>
                    <div className="ed-color-controls">
                      {PRESET_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          className={`ed-swatch ${singleItem.color === c ? 'is-active' : ''}`}
                          style={{ background: c }}
                          aria-label={`Text color ${c}`}
                          aria-pressed={singleItem.color === c}
                          disabled={!ready}
                          onClick={() => onCommitProps(singleItem.id, { color: c })}
                        />
                      ))}
                      <ColorPicker
                        label="Text color" value={singleItem.color} disabled={!ready || !!draft}
                        onPreview={color => onPreview(color ? { ...singleItem, color: color } : null)}
                        onApply={color => onCommitProps(singleItem.id, { color: color })}
                      />
                    </div>
                  </div>

                  <div className="ed-format-bar">
                    <div className="ed-format-group" role="group" aria-label="Text style">
                      <button
                        type="button"
                        className="ed-btn ed-icon-btn"
                        aria-label="Bold"
                        aria-pressed={singleItem.bold}
                        title="Bold"
                        disabled={!ready}
                        onClick={() => onCommitProps(singleItem.id, { bold: !singleItem.bold })}
                      >
                        <Bold size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="ed-btn ed-icon-btn"
                        aria-label="Italic"
                        aria-pressed={singleItem.italic}
                        title="Italic"
                        disabled={!ready}
                        onClick={() => onCommitProps(singleItem.id, { italic: !singleItem.italic })}
                      >
                        <Italic size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="ed-btn ed-icon-btn"
                        aria-label="Underline"
                        aria-pressed={singleItem.underline}
                        title="Underline"
                        disabled={!ready}
                        onClick={() =>
                          onCommitProps(singleItem.id, { underline: !singleItem.underline })
                        }
                      >
                        <Underline size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="ed-btn ed-icon-btn"
                        aria-label="Strike-through"
                        aria-pressed={singleItem.strikeThrough}
                        title="Strike-through"
                        disabled={!ready}
                        onClick={() =>
                          onCommitProps(singleItem.id, {
                            strikeThrough: !singleItem.strikeThrough,
                          })
                        }
                      >
                        <Strikethrough size={16} aria-hidden="true" />
                      </button>
                    </div>

                    <div className="ed-format-group" role="group" aria-label="Text alignment">
                      <button
                        type="button"
                        className="ed-btn ed-icon-btn"
                        aria-label="Align text left"
                        aria-pressed={singleItem.align === 'left'}
                        title="Align left"
                        disabled={!ready}
                        onClick={() => onCommitProps(singleItem.id, { align: 'left' })}
                      >
                        <AlignLeft size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="ed-btn ed-icon-btn"
                        aria-label="Align text center"
                        aria-pressed={singleItem.align === 'center'}
                        title="Align center"
                        disabled={!ready}
                        onClick={() => onCommitProps(singleItem.id, { align: 'center' })}
                      >
                        <AlignCenter size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="ed-btn ed-icon-btn"
                        aria-label="Align text right"
                        aria-pressed={singleItem.align === 'right'}
                        title="Align right"
                        disabled={!ready}
                        onClick={() => onCommitProps(singleItem.id, { align: 'right' })}
                      >
                        <AlignRight size={16} aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <label className="ed-inline-num">
                    <span>Character spacing (pt)</span>
                    <InspectorNumber {...numeric('letterSpacing', singleItem.letterSpacing ?? 0)}
                      aria-label="Character spacing (pt)" min={0} max={12} step={0.25} />
                  </label>
                  <label className="ed-inline-num">
                    <span>Line spacing</span>
                    <InspectorNumber {...numeric('lineHeight', singleItem.lineHeight)}
                      aria-label="Line spacing" min={MIN_LINE_HEIGHT} max={MAX_LINE_HEIGHT} step={0.05} />
                  </label>
                </div>
              )}

              <form className="ed-transform-form" key={singleItem.id} noValidate
                onSubmit={e => { e.preventDefault(); onFinishAdjustment(); }}>
                <div className="ed-appearance-block">
                  {singleItem.type === 'image' && (
                    <>
                      <div className="ed-grid-2">
                        {(['width', 'height'] as const).map(axis => (
                          <label className="ed-field" key={axis}>
                            <span>{axis === 'width' ? 'Width' : 'Height'} (pt)</span>
                            <InspectorNumber {...numeric(axis, singleItem[axis])}
                              min={MIN_OBJECT_SIZE} max={geometry && Math.hypot(geometry.width, geometry.height)} />
                          </label>
                        ))}
                      </div>
                      <button type="button" className="ed-btn ed-img-action" aria-label="Lock aspect ratio"
                        aria-pressed={singleItem.aspectLocked} disabled={!ready}
                        onClick={() => onCommitProps(singleItem.id, { aspectLocked: !singleItem.aspectLocked })}>
                        {singleItem.aspectLocked ? <Link2 size={16} aria-hidden="true" /> : <Unlink2 size={16} aria-hidden="true" />}
                        Aspect ratio {singleItem.aspectLocked ? 'locked' : 'unlocked'}
                      </button>
                      {onStartCrop && (
                        <button type="button" className="ed-btn ed-img-action" disabled={!ready}
                          onClick={() => onStartCrop(singleItem.id)}>
                          <Crop size={16} aria-hidden="true" />
                          Crop {singleItem.signature ? 'signature' : 'image'}
                        </button>
                      )}
                      {onResetCrop && singleItem.crop && (
                        <button type="button" className="ed-btn ed-img-action" disabled={!ready}
                          onClick={() => onResetCrop(singleItem.id)}>
                          <RotateCcw size={16} aria-hidden="true" />
                          Reset crop
                        </button>
                      )}
                      <button className="ed-btn ed-img-action" type="button" onClick={() => onReplace(singleItem.id)}>
                        <ImagePlus size={16} aria-hidden="true" />
                        Replace {singleItem.signature ? 'signature' : 'image'}
                      </button>
                    </>
                  )}
                  {(singleItem.type === 'rect' || singleItem.type === 'ellipse') && (
                    <>
                      <div className="ed-appear-row">
                        <label className="ed-toggle-label">
                          <input
                            type="checkbox"
                            checked={singleItem.fillEnabled}
                            disabled={!ready}
                            onChange={e => onCommitProps(singleItem.id, { fillEnabled: e.target.checked })}
                          />
                          <span>Fill</span>
                        </label>
                        <VectorColor label="Fill color" value={singleItem.fillColor}
                          none={{ label: 'Fill: None', selected: !singleItem.fillEnabled,
                            apply: () => onCommitProps(singleItem.id, { fillEnabled: false }) }}
                          enabled={singleItem.fillEnabled} disabled={!ready || !!draft}
                          onPreview={color => onPreview(color ? { ...singleItem, fillEnabled: true, fillColor: color } : null)}
                          onApply={color => onCommitProps(singleItem.id, { fillEnabled: true, fillColor: color })} />
                      </div>

                      <div className="ed-appear-row">
                        <label className="ed-toggle-label">
                          <input
                            type="checkbox"
                            checked={singleItem.strokeEnabled}
                            disabled={!ready}
                            onChange={e => onCommitProps(singleItem.id, { strokeEnabled: e.target.checked })}
                          />
                          <span>Outline</span>
                        </label>
                      </div>
                    </>
                  )}

                  {'strokeColor' in singleItem && (
                    <>
                      <div className="ed-appear-row">
                        {!('strokeEnabled' in singleItem) && <span className="ed-sublabel">Stroke</span>}
                        <VectorColor label={'strokeEnabled' in singleItem ? 'Outline color' : 'Stroke color'} value={singleItem.strokeColor}
                          none={'strokeEnabled' in singleItem ? { label: 'Outline: None', selected: !singleItem.strokeEnabled,
                            apply: () => onCommitProps(singleItem.id, { strokeEnabled: false }) } : undefined}
                          enabled={!('strokeEnabled' in singleItem) || singleItem.strokeEnabled}
                          disabled={!ready || !!draft}
                          onPreview={color => onPreview(color ? {
                            ...singleItem, strokeColor: color, ...('strokeEnabled' in singleItem ? { strokeEnabled: true } : {}),
                          } : null)}
                          onApply={color => onCommitProps(singleItem.id, { strokeEnabled: true, strokeColor: color })} />
                        <label className="ed-inline-num">
                          <span>Width</span>
                          <InspectorNumber {...numeric('strokeWidth', singleItem.strokeWidth)}
                            aria-label={'strokeEnabled' in singleItem ? 'Outline width (pt)' : 'Stroke width (pt)'} min={0.5} max={MAX_STROKE_WIDTH} step={0.5}
                            disabled={!ready || !!draft?.issue || ('strokeEnabled' in singleItem && !singleItem.strokeEnabled)} />
                        </label>
                      </div>

                      {singleItem.type === 'arrow' && (
                        <div className="ed-appear-row">
                          <label className="ed-toggle-label">
                            <input
                              type="checkbox"
                              checked={singleItem.headStart}
                              disabled={!ready}
                              onChange={(e) =>
                                onCommitProps(singleItem.id, { headStart: e.target.checked })
                              }
                            />
                            <span>Start head</span>
                          </label>
                          <label className="ed-toggle-label">
                            <input
                              type="checkbox"
                              checked={singleItem.headEnd}
                              disabled={!ready}
                              onChange={(e) =>
                                onCommitProps(singleItem.id, { headEnd: e.target.checked })
                              }
                            />
                            <span>End head</span>
                          </label>
                        </div>
                      )}
                    </>
                  )}

                  {singleItem.type === 'text' && (
                    <>
                      <div className="ed-appear-row">
                        <label className="ed-toggle-label">
                          <input
                            type="checkbox"
                            checked={!!singleItem.outlineEnabled}
                            disabled={!ready}
                            onChange={(e) => onCommitProps(singleItem.id, { outlineEnabled: e.target.checked })}
                          />
                          <span>Outline</span>
                        </label>
                      </div>
                      <div className="ed-appear-row">
                        <VectorColor
                          label="Outline color"
                          value={singleItem.outlineColor ?? colors.blue}
                          none={{
                            label: 'Outline: None',
                            selected: !singleItem.outlineEnabled,
                            apply: () => onCommitProps(singleItem.id, { outlineEnabled: false }),
                          }}
                          enabled={!!singleItem.outlineEnabled}
                          disabled={!ready || !!draft}
                          onPreview={(color) =>
                            onPreview(
                              color
                                ? {
                                    ...singleItem,
                                    outlineEnabled: true,
                                    outlineColor: color,
                                    outlineWidth: singleItem.outlineWidth ?? 1.5,
                                  }
                                : null,
                            )
                          }
                          onApply={(color) =>
                            onCommitProps(singleItem.id, {
                              outlineEnabled: true,
                              outlineColor: color,
                              outlineWidth: singleItem.outlineWidth ?? 1.5,
                            })
                          }
                        />
                        <label className="ed-inline-num">
                          <span>Width</span>
                          <InspectorNumber
                            {...numeric('outlineWidth', singleItem.outlineWidth ?? 1.5)}
                            aria-label="Outline width (pt)"
                            min={0.5}
                            max={MAX_STROKE_WIDTH}
                            step={0.5}
                            disabled={!ready || !!draft?.issue || !singleItem.outlineEnabled}
                          />
                        </label>
                      </div>
                    </>
                  )}

                  {'strokeEnabled' in singleItem ? (
                    <>
                      {opacityControl('Fill opacity', 'opacity', singleItem.opacity, !singleItem.fillEnabled)}
                      {opacityControl('Outline opacity', 'strokeOpacity',
                        singleItem.strokeOpacity ?? singleItem.opacity, !singleItem.strokeEnabled)}
                    </>
                  ) : singleItem.type === 'text' ? (
                    <>
                      {opacityControl('Opacity', 'opacity', singleItem.opacity)}
                      {opacityControl(
                        'Outline opacity',
                        'outlineOpacity',
                        singleItem.outlineOpacity ?? singleItem.opacity,
                        !singleItem.outlineEnabled,
                      )}
                    </>
                  ) : opacityControl('Opacity', 'opacity', singleItem.opacity)}
                </div>
                <details className="ed-transform">
                  <summary>{singleItem.type === 'image' ? 'Position and rotation' : 'Position, size and rotation'}</summary>
                  <div className="ed-transform-fields">
                    <div className="ed-grid-2">
                      <label className="ed-field">
                        <span>X (pt)</span>
                        <InspectorNumber {...numeric('x', singleItem.x)} />
                      </label>
                      <label className="ed-field">
                        <span>Y (pt)</span>
                        <InspectorNumber {...numeric('y', singleItem.y)} />
                      </label>
                    </div>

                    {singleItem.type === 'image' ? null : singleItem.type === 'line' || singleItem.type === 'arrow' ? (
                      <label className="ed-field">
                        <span>Length (pt)</span>
                        <InspectorNumber {...numeric('width', singleItem.width)} min={MIN_OBJECT_SIZE} />
                      </label>
                    ) : (
                      <div className="ed-size-row">
                        <label className="ed-field">
                          <span>W (pt)</span>
                          <InspectorNumber {...numeric('width', singleItem.width)}
                            min={MIN_OBJECT_SIZE} />
                        </label>
                        {'aspectLocked' in singleItem && (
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
                              <Link2 size={16} aria-hidden="true" />
                            ) : (
                              <Unlink2 size={16} aria-hidden="true" />
                            )}
                          </button>
                        )}
                        <label className="ed-field">
                          <span>H (pt)</span>
                          <InspectorNumber {...numeric('height', singleItem.height)}
                            min={MIN_OBJECT_SIZE} />
                        </label>
                      </div>
                    )}

                    <div className="ed-rot-row">
                      <label className="ed-field">
                        <span>Rotation (°)</span>
                        <InspectorNumber {...numeric('rotation', singleItem.rotation)} min={-180} max={360} />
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
                        <RotateCcw size={16} aria-hidden="true" />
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
                        <RotateCw size={16} aria-hidden="true" />
                      </button>
                      <button type="submit" className="ed-apply-btn" disabled={!ready}>
                        Apply
                      </button>
                    </div>
                  </div>
                </details>
              </form>
            </>
          ) : selectedMembers.length >= 2 && caps.frameBox ? (
            <>
              <div className="ed-selected-chip">
                <span>
                  {caps.singleRootGroup
                    ? `Group (${selectedMembers.length} items)`
                    : `${selectedMembers.length} objects selected`}
                </span>
              </div>

              {!caps.canFreeResize && (
                <p className="ed-hint" role="note">
                  Use corner handles to resize rotated objects together.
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
                  <RotateCcw size={16} aria-hidden="true" />
                  <span>-15°</span>
                </button>
                <button
                  type="button"
                  className="ed-btn"
                  aria-label="Rotate +15 degrees"
                  disabled={!ready}
                  onClick={() => onRotateSelection(15)}
                >
                  <RotateCw size={16} aria-hidden="true" />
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
                    <Group size={16} aria-hidden="true" />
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
                    <Ungroup size={16} aria-hidden="true" />
                    <span>Ungroup</span>
                  </button>
                )}
              </div>
            </>
          ) : mode === 'draw' ? (
            <div className="ed-appearance-block">
              <p className="ed-hint">
                Draw directly on the page with mouse, stylus, or finger. Pinch with two fingers to zoom.
              </p>
              <div className="ed-appear-row">
                <span className="ed-sublabel">Pen color</span>
                <div className="ed-color-controls">
                  {PRESET_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`ed-swatch ${drawStyle.strokeColor === c ? 'is-active' : ''}`}
                      style={{ background: c }}
                      aria-label={`Pen color ${c}`}
                      aria-pressed={drawStyle.strokeColor === c}
                      disabled={!ready}
                      onClick={() => onChangeDrawStyle({ ...drawStyle, strokeColor: c })}
                    />
                  ))}
                  <ColorPicker
                    label="Pen color" value={drawStyle.strokeColor} disabled={!ready || !!draft}
                    onApply={color => onChangeDrawStyle({ ...drawStyle, strokeColor: color })}
                  />
                </div>
              </div>
              <label className="ed-inline-num">
                <span>Pen width (pt)</span>
                <input
                  aria-label="Pen width (pt)"
                  type="number"
                  min={0.5}
                  max={MAX_STROKE_WIDTH}
                  step={0.5}
                  value={drawStyle.strokeWidth}
                  disabled={!ready}
                  onChange={(e) => {
                    const val = Number(e.currentTarget.value);
                    if (Number.isFinite(val)) {
                      onChangeDrawStyle({
                        ...drawStyle,
                        strokeWidth: Math.min(MAX_STROKE_WIDTH, Math.max(0.5, val)),
                      });
                    }
                  }}
                />
              </label>
              <label className="ed-opacity-row">
                <span>Pen opacity</span>
                <input
                  type="range"
                  aria-label="Pen opacity (%)"
                  min={10}
                  max={100}
                  step={5}
                  value={Math.round(drawStyle.opacity * 100)}
                  disabled={!ready}
                  onChange={(e) =>
                    onChangeDrawStyle({
                      ...drawStyle,
                      opacity: normalizeOpacity(Number(e.currentTarget.value) / 100),
                    })
                  }
                />
                <span className="ed-count">{Math.round(drawStyle.opacity * 100)}%</span>
              </label>
            </div>
          ) : (
            <div className="ed-empty-props">
              <p>
                {objects.length === 0
                  ? 'Add text, a shape, or a freehand drawing to adjust position, size, rotation and style.'
                  : 'Select an object or drag on the canvas to select multiple items.'}
              </p>
              <div className="ed-appearance-block">
                <h3 className="ed-sublabel">New rectangles and ellipses</h3>
                <label className="ed-toggle-label">
                  <input type="checkbox" checked={insertion.fillEnabled} disabled={!ready}
                    onChange={e => onInsertion({ ...insertion, fillEnabled: e.target.checked,
                      strokeEnabled: !e.target.checked || insertion.strokeEnabled })} />
                  Fill
                </label>
                <VectorColor label="Fill color" value={insertion.fillColor ?? colors.blue}
                  enabled={insertion.fillEnabled && !!insertion.fillColor} disabled={!ready}
                  onApply={fillColor => onInsertion({ ...insertion, fillEnabled: true, fillColor })} />
                <label className="ed-toggle-label">
                  <input type="checkbox" checked={insertion.strokeEnabled} disabled={!ready}
                    onChange={e => onInsertion({ ...insertion, strokeEnabled: e.target.checked,
                      fillEnabled: !e.target.checked || insertion.fillEnabled })} />
                  Add border
                </label>
                <h3 className="ed-sublabel">Borders, lines, arrows and symbols</h3>
                <VectorColor label="Stroke color" value={insertion.strokeColor ?? colors.blue}
                  enabled={!!insertion.strokeColor} disabled={!ready}
                  onApply={strokeColor => onInsertion({ ...insertion, strokeColor })} />
                {(insertion.fillColor || insertion.strokeColor || insertion.strokeEnabled) && (
                  <button type="button" className="ed-btn" disabled={!ready}
                    onClick={() => onInsertion({ fillEnabled: true, strokeEnabled: false })}>
                    Reset insertion colors
                  </button>
                )}
              </div>
              <div className="ed-props-actions">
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
              <details className="ed-arrange-block" open={canGroup}>
                <summary>{canGroup ? 'Align selection' : 'Align to page'}</summary>
                <div className="ed-arrange-row" role="group" aria-label="Align">
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn"
                    aria-label="Align left"
                    title="Align left"
                    disabled={!ready}
                    onClick={() => onAlign('left')}
                  >
                    <AlignStartVertical size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn"
                    aria-label="Align horizontal center"
                    title="Align horizontal center"
                    disabled={!ready}
                    onClick={() => onAlign('hcenter')}
                  >
                    <AlignCenterVertical size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn"
                    aria-label="Align right"
                    title="Align right"
                    disabled={!ready}
                    onClick={() => onAlign('right')}
                  >
                    <AlignEndVertical size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn"
                    aria-label="Align top"
                    title="Align top"
                    disabled={!ready}
                    onClick={() => onAlign('top')}
                  >
                    <AlignStartHorizontal size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn"
                    aria-label="Align vertical center"
                    title="Align vertical center"
                    disabled={!ready}
                    onClick={() => onAlign('vcenter')}
                  >
                    <AlignCenterHorizontal size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="ed-btn ed-icon-btn"
                    aria-label="Align bottom"
                    title="Align bottom"
                    disabled={!ready}
                    onClick={() => onAlign('bottom')}
                  >
                    <AlignEndHorizontal size={16} aria-hidden="true" />
                  </button>
                </div>

                {canDistribute && (
                  <div className="ed-arrange-row" role="group" aria-label="Distribute">
                    <button
                      type="button"
                      className="ed-btn"
                      aria-label="Distribute horizontally"
                      title="Distribute horizontally (3+ selected)"
                      disabled={!ready || !canDistribute}
                      onClick={() => onDistribute('horizontal')}
                    >
                      <AlignHorizontalSpaceAround size={16} aria-hidden="true" />
                      <span>Horizontal</span>
                    </button>
                    <button
                      type="button"
                      className="ed-btn"
                      aria-label="Distribute vertically"
                      title="Distribute vertically (3+ selected)"
                      disabled={!ready || !canDistribute}
                      onClick={() => onDistribute('vertical')}
                    >
                      <AlignVerticalSpaceAround size={16} aria-hidden="true" />
                      <span>Vertical</span>
                    </button>
                  </div>
                )}
              </details>

              <div className="ed-props-actions">
                <button
                  type="button"
                  className="ed-secondary-btn"
                  aria-label={
                    selectedMembers.length > 1
                      ? 'Duplicate selection'
                      : singleItem?.type === 'rect'
                        ? 'Duplicate rectangle'
                        : 'Duplicate object'
                  }
                  title="Duplicate (Ctrl+D)"
                  disabled={!ready || objects.length + selectedMembers.length > MAX_OBJECTS_PER_PAGE}
                  onClick={onDuplicate}
                >
                  <span>Duplicate</span>
                </button>
                <button
                  type="button"
                  className="ed-danger-btn"
                  aria-label={
                    selectedMembers.length > 1
                      ? 'Delete selection'
                      : singleItem?.type === 'rect'
                        ? 'Delete rectangle'
                        : 'Delete object'
                  }
                  title="Delete"
                  disabled={!ready}
                  onClick={onRemove}
                >
                  <Trash2 size={16} aria-hidden="true" />
                  <span>Delete</span>
                </button>
              </div>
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
                <ArrowUpToLine size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="ed-btn ed-icon-btn"
                aria-label="Bring forward"
                title="Bring forward"
                disabled={!ready || !canReorder}
                onClick={() => onOrder('forward')}
              >
                <ArrowUp size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="ed-btn ed-icon-btn"
                aria-label="Send backward"
                title="Send backward"
                disabled={!ready || !canReorder}
                onClick={() => onOrder('backward')}
              >
                <ArrowDown size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="ed-btn ed-icon-btn"
                aria-label="Send to back"
                title="Send to back"
                disabled={!ready || !canReorder}
                onClick={() => onOrder('back')}
              >
                <ArrowDownToLine size={16} aria-hidden="true" />
              </button>
            </div>
          )}

          <div className="ed-layer-list" role="group" aria-label="Page objects">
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
                          <i style={swatchStyleForObject(obj)} aria-hidden="true" />
                          <span className="ed-layer-name">{objectLayerLabel(obj, index)}</span>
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
                  className={`ed-layer-item ${isSelected ? 'is-selected' : ''}`}
                  aria-pressed={isSelected}
                  onClick={(e) =>
                    onSelectIds(
                      [obj.id],
                      e.shiftKey || e.ctrlKey || e.metaKey || multiSelectMode ? 'toggle' : 'replace',
                    )
                  }
                >
                  <i style={swatchStyleForObject(obj)} aria-hidden="true" />
                  <span className="ed-layer-name">{objectLayerLabel(obj, index)}</span>
                </button>
              );
            })}

            <div className="ed-layer-base">
              <Lock size={14} aria-hidden="true" />
              <span className="ed-layer-name">Original PDF page</span>
              <span className="ed-layer-badge">Read-only</span>
            </div>
          </div>

          <p className="ed-hint">
            Only objects added in InTabPDF can be edited.
          </p>
        </section>
      )}
    </div>
  );
}
