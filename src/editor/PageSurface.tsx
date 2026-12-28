import { useViewerWheelZoom } from '../viewer/useViewerWheelZoom';
import { symbolSvg } from '../core/editor/symbols';
import { ImageContext } from './imageContext';
import ImageCropOverlay from './ImageCropOverlay';
import { fullImageLocalRect } from '../core/editor/imageCrop';
import { isDefaultCrop, type ImageCrop } from '../core/editor/scene';
import { useContext, useCallback, useEffect, useRef, useState } from 'react';
import type { PdfDocument } from '../viewer/renderPage';
import {
  expandSelectionToRoots,
  objectRotatedAabbForDrag,
  resizeLineEndpoint,
  resizeSelectionObjects,
  rotateSelectionObjects,
  selectionTransformCapabilities,
} from '../core/editor/actions';
import {
  boxCenter,
  mergeAabbs,
  pointerToRotationAngle,
  resizeCursorForHandle,
  snapAabbMove,
  snapAngle,
  type ResizeHandle,
  type SnapGuide,
} from '../core/editor/geometry';
import {
  buildFreehandFromPoints,
  freehandCenterCubicPath,
  type InkPoint,
} from '../core/editor/ink';
import {
  arrowHeadMetrics,
  fits,
  type ArrowObject,
  type Geometry,
  type LineObject,
  type PageScene,
  type SceneObject,
  type TextObject,
} from '../core/editor/scene';
import {
  FONT_FACE_META,
  fontFaceCode,
  isEmbeddedFontFamily,
  layoutTextBox,
  TEXT_BOX_PAD,
} from '../core/editor/textLayout';

export type EditorToolMode = 'select' | 'pan' | 'draw';

const EDGE_HANDLES: { id: ResizeHandle; hx: number; hy: number }[] = [
  { id: 'n', hx: 0, hy: -1 },
  { id: 'e', hx: 1, hy: 0 },
  { id: 's', hx: 0, hy: 1 },
  { id: 'w', hx: -1, hy: 0 },
];

const CORNER_HANDLES: { id: ResizeHandle; hx: number; hy: number }[] = [
  { id: 'nw', hx: -1, hy: -1 },
  { id: 'ne', hx: 1, hy: -1 },
  { id: 'se', hx: 1, hy: 1 },
  { id: 'sw', hx: -1, hy: 1 },
];

type MarqueeBox = { x: number; y: number; width: number; height: number };

type DragState =
  | {
      kind: 'move';
      editOnRelease?: string;
      pointer: number;
      baseScene: PageScene;
      activeIds: string[];
      startX: number;
      startY: number;
      scaleX: number;
      scaleY: number;
      moved: boolean;
    }
  | {
      kind: 'resize';
      pointer: number;
      handle: ResizeHandle;
      baseScene: PageScene;
      activeIds: string[];
      startX: number;
      startY: number;
      scaleX: number;
      scaleY: number;
      moved: boolean;
    }
  | {
      kind: 'endpoint';
      pointer: number;
      endpoint: 'start' | 'end';
      baseScene: PageScene;
      baseObj: LineObject | ArrowObject;
      startX: number;
      startY: number;
      moved: boolean;
    }
  | {
      kind: 'rotate';
      pointer: number;
      baseScene: PageScene;
      activeIds: string[];
      startX: number;
      startY: number;
      center: { x: number; y: number };
      startPointerAngle: number;
      moved: boolean;
    }
  | {
      kind: 'marquee';
      pointer: number;
      startClientX: number;
      startClientY: number;
      startPt: { x: number; y: number };
      additive: boolean;
      moved: boolean;
    }
  | {
      kind: 'ink';
      pointer: number;
      points: InkPoint[];
    };

type Props = {
  workspaceRef: React.RefObject<HTMLElement | null>;
  pdf: PdfDocument;
  page: number;
  g: Geometry;
  pageScene: PageScene;
  selectedIds: string[];
  preview?: SceneObject | null;
  mode: EditorToolMode;
  multiSelectMode: boolean;
  snapEnabled: boolean;
  editingTextId: string | null;
  onSelectIds: (ids: string[], mode?: 'replace' | 'toggle' | 'add') => void;
  onCommitPageScene: (next: PageScene) => boolean;
  onContext: (x: number, y: number, id?: string) => void;
  onStartEditText: (id: string) => void;
  croppingId?: string | null;
  pendingCrop?: ImageCrop | null;
  onPendingCropChange?: (crop: ImageCrop) => void;
  onStartCropImage?: (id: string) => void;
  draft: { id: string; value: string; issue: string } | null;
  onDraft: (id: string, value: string, composing: boolean, commit?: boolean) => void;
  onCancelEditText: () => void;
  onCommitInkStroke: (box: {
    x: number;
    y: number;
    width: number;
    height: number;
    points: number[];
  }) => void;
  drawStyle: { strokeColor: string; strokeWidth: number; opacity: number };
  zoom: number;
  onZoom: (scale: number) => void;
  ready: (ok: boolean) => void;
  error: (message: string) => void;
};

function SceneObjectSvg({
  o,
  isInlineEditing,
  isSelected,
  hitStrokeWidth,
  cursor,
  onPointerDown,
  onDoubleClick,
}: {
  o: SceneObject;
  isInlineEditing: boolean;
  isSelected: boolean;
  hitStrokeWidth: number;
  cursor: string | undefined;
  onPointerDown: (e: React.PointerEvent<SVGElement>) => void;
  onDoubleClick: (e: React.MouseEvent<SVGElement>) => void;
}) {
  const images = useContext(ImageContext);
  const center = boxCenter(o);
  const transform = `translate(${center.x} ${center.y}) rotate(${o.rotation})`;
  const commonEvents = {
    'data-object-id': o.id,
    onPointerDown,
    onDoubleClick,
    style: { cursor },
  };

  if (o.type === 'image') {
    if (o.crop && !isDefaultCrop(o.crop)) {
      const { fx, fy, fw, fh } = fullImageLocalRect(o);
      const clipId = `ed-img-clip-${o.id}`;
      return (
        <g {...commonEvents} transform={transform} opacity={o.opacity} pointerEvents="all">
          <defs>
            <clipPath id={clipId}>
              <rect x={-o.width / 2} y={-o.height / 2} width={o.width} height={o.height} />
            </clipPath>
          </defs>
          <rect x={-o.width / 2} y={-o.height / 2} width={o.width} height={o.height} fill="transparent" />
          <image
            href={images.get(o.asset)}
            x={fx}
            y={fy}
            width={fw}
            height={fh}
            clipPath={`url(#${clipId})`}
            preserveAspectRatio="none"
            pointerEvents="none"
          />
        </g>
      );
    }
    return <image {...commonEvents} href={images.get(o.asset)} x={-o.width/2} y={-o.height/2}
      width={o.width} height={o.height} transform={transform} opacity={o.opacity}
      pointerEvents="all" preserveAspectRatio="none" />;
  }
  if (o.type === 'rect') {
    return (
      <rect
        key={o.id}
        {...commonEvents}
        x={-o.width / 2}
        y={-o.height / 2}
        width={o.width}
        height={o.height}
        transform={transform}
        fill={o.fillEnabled ? o.fillColor : 'none'}
        stroke={o.strokeEnabled ? o.strokeColor : 'none'}
        strokeWidth={o.strokeEnabled ? o.strokeWidth : 0}
        strokeLinejoin="miter"
        strokeLinecap="butt"
        fillOpacity={o.opacity}
        strokeOpacity={o.strokeOpacity ?? o.opacity}
        pointerEvents="all"
      />
    );
  }

  if (o.type === 'ellipse') {
    return (
      <ellipse
        key={o.id}
        {...commonEvents}
        cx={0}
        cy={0}
        rx={o.width / 2}
        ry={o.height / 2}
        transform={transform}
        fill={o.fillEnabled ? o.fillColor : 'none'}
        stroke={o.strokeEnabled ? o.strokeColor : 'none'}
        strokeWidth={o.strokeEnabled ? o.strokeWidth : 0}
        fillOpacity={o.opacity}
        strokeOpacity={o.strokeOpacity ?? o.opacity}
        pointerEvents="all"
      />
    );
  }

  if (o.type === 'line' || o.type === 'arrow') {
    const hw = o.width / 2;
    const { length: headLen, halfWidth: headHalfW } = arrowHeadMetrics(o.strokeWidth);
    const hasStart = o.type === 'arrow' && o.headStart;
    const hasEnd = o.type === 'arrow' && o.headEnd;
    const trimStart = hasStart ? Math.min(hw * 0.45, headLen * 0.65) : 0;
    const trimEnd = hasEnd ? Math.min(hw * 0.45, headLen * 0.65) : 0;
    const x1 = -hw + trimStart;
    const x2 = hw - trimEnd;
    const hl = Math.min(headLen, o.width * 0.8);

    return (
      <g key={o.id} {...commonEvents} transform={transform} opacity={o.opacity}>
        <line
          x1={-hw}
          y1={0}
          x2={hw}
          y2={0}
          stroke="transparent"
          strokeWidth={Math.max(hitStrokeWidth, o.strokeWidth)}
          strokeLinecap="round"
          pointerEvents="stroke"
        />
        {x2 >= x1 && (
          <line
            x1={x1}
            y1={0}
            x2={x2}
            y2={0}
            stroke={o.strokeColor}
            strokeWidth={o.strokeWidth}
            strokeLinecap="round"
            pointerEvents="none"
          />
        )}
        {hasEnd && (
          <polygon
            points={`${hw},0 ${hw - hl},${-headHalfW} ${hw - hl},${headHalfW}`}
            fill={o.strokeColor}
            pointerEvents="all"
          />
        )}
        {hasStart && (
          <polygon
            points={`${-hw},0 ${-hw + hl},${-headHalfW} ${-hw + hl},${headHalfW}`}
            fill={o.strokeColor}
            pointerEvents="all"
          />
        )}
      </g>
    );
  }

  if (o.type === 'symbol') {
    return (
      <g {...commonEvents} data-symbol={o.symbol} transform={transform} opacity={o.opacity}>
        <rect x={-o.width / 2} y={-o.height / 2} width={o.width} height={o.height}
          fill="transparent" pointerEvents="all" />
        <path d={symbolSvg(o.symbol, o.width, o.height)} fill="none" stroke={o.strokeColor}
          strokeWidth={o.strokeWidth} strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
      </g>
    );
  }

  if (o.type === 'freehand') {
    const path = freehandCenterCubicPath(o.width, o.height, o.points);
    if (!path) return null;
    const d = [
      `M ${path.start.x} ${path.start.y}`,
      ...path.cubics.map(
        (c) => `C ${c.cp1.x} ${c.cp1.y} ${c.cp2.x} ${c.cp2.y} ${c.end.x} ${c.end.y}`,
      ),
    ].join(' ');
    return (
      <g key={o.id} {...commonEvents} transform={transform} opacity={o.opacity}>
        <path
          d={d}
          fill="none"
          stroke="transparent"
          strokeWidth={Math.max(hitStrokeWidth, o.strokeWidth)}
          strokeLinecap="round"
          strokeLinejoin="round"
          pointerEvents="stroke"
        />
        <path
          d={d}
          fill="none"
          stroke={o.strokeColor}
          strokeWidth={o.strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          pointerEvents="none"
        />
      </g>
    );
  }

  // Native text preview using shared Adobe AFM layout metrics
  const layout = layoutTextBox(o);
  const faceMeta = FONT_FACE_META[fontFaceCode(o.fontFamily, o.bold, o.italic)];
  const textAnchor = o.align === 'center' ? 'middle' : o.align === 'right' ? 'end' : 'start';

  return (
    <g
      key={o.id}
      {...commonEvents}
      transform={transform}
      opacity={isInlineEditing ? 0 : o.outlineEnabled ? 1 : o.opacity}
    >
      {o.outlineEnabled && o.outlineColor && o.outlineWidth && (
        <rect
          data-text-outline="true"
          x={-o.width / 2}
          y={-o.height / 2}
          width={o.width}
          height={o.height}
          fill="none"
          stroke={o.outlineColor}
          strokeWidth={o.outlineWidth}
          strokeLinejoin="miter"
          strokeLinecap="butt"
          strokeOpacity={o.outlineOpacity ?? o.opacity}
          pointerEvents="none"
        />
      )}
      <rect
        x={-o.width / 2}
        y={-o.height / 2}
        width={o.width}
        height={o.height}
        fill="transparent"
        stroke={layout.overflows && isSelected ? '#d97706' : 'none'}
        strokeDasharray="3 2"
        strokeWidth={1.2}
        vectorEffect="non-scaling-stroke"
        pointerEvents="all"
      />
      <g opacity={o.outlineEnabled ? o.opacity : undefined} pointerEvents="none">
      {layout.lines.map((line, i) => {
        const anchorX =
          o.align === 'center'
            ? line.x + line.width / 2
            : o.align === 'right'
              ? line.x + line.width
              : line.x;
        return (
          <g key={i} pointerEvents="none">
            {line.text.length > 0 && (
              <text
                x={anchorX}
                y={line.yBaseline}
                textAnchor={textAnchor}
                fill={o.color}
                fontFamily={faceMeta.cssFamily}
                fontSize={o.fontSize}
                letterSpacing={o.letterSpacing}
                textLength={isEmbeddedFontFamily(o.fontFamily) ? line.width : undefined}
                lengthAdjust={isEmbeddedFontFamily(o.fontFamily) ? 'spacingAndGlyphs' : undefined}
                style={{ fontKerning: isEmbeddedFontFamily(o.fontFamily) || o.letterSpacing ? 'none' : 'auto', fontVariantLigatures: 'none' }}
                fontWeight={faceMeta.bold ? 700 : 400}
                fontStyle={faceMeta.italic ? 'italic' : 'normal'}
                xmlSpace="preserve"
              >
                {line.text}
              </text>
            )}
            {o.underline && line.width > 0 && (
              <rect
                x={line.x}
                y={line.yBaseline + layout.underlineOffset - layout.underlineThickness / 2}
                width={line.width}
                height={layout.underlineThickness}
                fill={o.color}
              />
            )}
            {o.strikeThrough && line.width > 0 && (
              <rect
                x={line.x}
                y={line.yBaseline + layout.strikeOffset - layout.strikeThickness / 2}
                width={line.width}
                height={layout.strikeThickness}
                fill={o.color}
              />
            )}
          </g>
        );
      })}
      </g>
    </g>
  );
}

export default function PageSurface({
  pdf,
  page,
  g,
  pageScene,
  selectedIds,
  preview,
  mode,
  multiSelectMode,
  snapEnabled,
  editingTextId,
  onSelectIds,
  onCommitPageScene,
  onStartEditText,
  croppingId = null,
  pendingCrop = null,
  onPendingCropChange,
  onStartCropImage,
  onContext,
  draft, onDraft,
  onCancelEditText,
  onCommitInkStroke,
  drawStyle,
  zoom, onZoom, workspaceRef,
  ready,
  error,
}: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderedTargetRef = useRef<{ pdf: PdfDocument; page: number } | null>(null);
  const inlineTextareaRef = useRef<HTMLTextAreaElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState({ width: 0, height: 0 });
  const [draftScene, setDraftScene] = useState<PageScene | null>(null);
  const [guides, setGuides] = useState<SnapGuide[]>([]);
  const [marquee, setMarquee] = useState<MarqueeBox | null>(null);
  const [inkPreview, setInkPreview] = useState<InkPoint[] | null>(null);
  const [panning, setPanning] = useState(false);
  const [activeKind, setActiveKind] = useState<DragState['kind'] | null>(null);
  const inlineComposing = useRef(false);
  const inlineClosing = useRef(false);
  const drag = useRef<DragState | null>(null);
  const pan = useRef<{
    pointer: number;
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);

  const fitWidth = Math.min(2, available.width / g.width);
  const scale = zoom > 0 ? zoom : Math.max(0.001, zoom === -1 ? Math.min(fitWidth, available.height / g.height) : fitWidth);
  const commitZoom = useCallback((percent: number) => onZoom(percent / 100), [onZoom]);
  useViewerWheelZoom({
    doc: available.width ? pdf : null, effectiveScale: scale, singlePageRoot: workspaceRef,
    scrollRootRef: viewport, pagesWrapperRef: paper, setZoom: commitZoom,
  });

  useEffect(() => {
    const el = viewport.current!;
    const observer = new ResizeObserver(([entry]) => setAvailable(entry.contentRect));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = canvas.current;
    return () => {
      if (el) el.width = el.height = 0;
    };
  }, []);

  useEffect(() => {
    if (!available.width) return;
    const el = canvas.current!;
    let active = true;
    let cancel: (() => void) | undefined;
    let loadedPage: Awaited<ReturnType<PdfDocument['getPage']>> | null = null;
    const isSamePageTarget =
      renderedTargetRef.current?.pdf === pdf && renderedTargetRef.current?.page === page;
    if (!isSamePageTarget) {
      ready(false);
    }
    void (async () => {
      const p = await pdf.getPage(page + 1);
      loadedPage = p;
      if (!active) return;
      const v = p.getViewport({ scale: 1 });
      if (
        Math.abs(v.width - g.width) > 0.001 ||
        Math.abs(v.height - g.height) > 0.001 ||
        p.rotate !== g.rotation ||
        p.userUnit !== g.unit ||
        p.view.some((n, i) => Math.abs(n - g.crop[i]) > 0.001)
      ) {
        throw new Error();
      }
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const resolution = Math.min(
        scale * dpr,
        4096 / v.width,
        4096 / v.height,
        Math.sqrt(4000000 / (v.width * v.height)),
      );
      const target = p.getViewport({ scale: resolution });
      const targetWidth = Math.max(1, Math.floor(target.width));
      const targetHeight = Math.max(1, Math.floor(target.height));
      const staging = document.createElement('canvas');
      staging.width = targetWidth;
      staging.height = targetHeight;
      const stagingCtx = staging.getContext('2d');
      if (!stagingCtx) throw new Error('Canvas 2D context unavailable');
      const task = p.render({
        canvas: staging,
        canvasContext: stagingCtx,
        viewport: target,
        transform: [targetWidth / target.width, 0, 0, targetHeight / target.height, 0, 0],
      });
      cancel = () => task.cancel();
      try {
        await task.promise;
        if (!active) return;
        el.width = targetWidth;
        el.height = targetHeight;
        const destCtx = el.getContext('2d');
        destCtx?.drawImage(staging, 0, 0);
        renderedTargetRef.current = { pdf, page };
        ready(true);
      } finally {
        staging.width = 0;
        staging.height = 0;
      }
    })().catch(() => {
      if (active) error('Could not verify this page preview. Try another page or close the file.');
    });
    return () => {
      active = false;
      cancel?.();
      try {
        loadedPage?.cleanup?.();
      } catch {
        // Non-fatal PDF.js page cleanup error
      }
    };
  }, [pdf, page, g, scale, available.width, ready, error]);

  // Focus inline desktop textarea whenever editingTextId activates
  const editingTarget = editingTextId
    ? pageScene.objects.find((o): o is TextObject => o.id === editingTextId && o.type === 'text')
    : undefined;
  const inlineDraft = editingTarget && draft?.id === editingTarget.id ? draft.value : editingTarget?.text ?? '';

  useEffect(() => {
    if (!editingTarget) return;
    inlineClosing.current = false;
    const frame = requestAnimationFrame(() => {
      const ta = inlineTextareaRef.current;
      if (!ta) return;
      ta.focus({ preventScroll: true });
      ta.select();
    });
    return () => cancelAnimationFrame(frame);
    // Focus only when entering/switching edited text ID cleanly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingTarget?.id]);

  const held = useRef(false);
  const hold = useRef<{ timer: number; x: number; y: number; toggle?: string; clear?: boolean } | null>(null);
  const cancelHold = useCallback(() => {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
  }, []);

  const cancelDrag = useCallback(() => {
    cancelHold();
    drag.current = null;
    setDraftScene(null);
    setGuides([]);
    setMarquee(null);
    setInkPreview(null);
    setActiveKind(null);
    pan.current = null;
    setPanning(false);
  }, [cancelHold]);

  useEffect(() => {
    const stop = (e: PointerEvent) => {
      if (!e.isPrimary) cancelHold();
      if (drag.current && drag.current.pointer !== e.pointerId) cancelDrag();
      if (pan.current && pan.current.pointer !== e.pointerId) cancelDrag();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelDrag();
    };
    window.addEventListener('pointerdown', stop, true);
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', cancelDrag);
    return () => {
      cancelHold();
      window.removeEventListener('pointerdown', stop, true);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', cancelDrag);
    };
  }, [cancelDrag, cancelHold]);

  function computeDragResult(
    d: Exclude<DragState, { kind: 'marquee' } | { kind: 'ink' }>,
    e: React.PointerEvent<SVGSVGElement>,
  ): { nextScene: PageScene | null; nextGuides: SnapGuide[] } {
    const svg = e.currentTarget;
    if (d.kind === 'move') {
      let dx = (e.clientX - d.startX) * d.scaleX;
      let dy = (e.clientY - d.startY) * d.scaleY;
      if (e.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      const activeSet = new Set(d.activeIds);
      const movingObjs = d.baseScene.objects.filter((o) => activeSet.has(o.id));
      let nextGuides: SnapGuide[] = [];
      if (snapEnabled && !e.altKey && !e.shiftKey && movingObjs.length) {
        const movedAabb = mergeAabbs(
          movingObjs.map((o) => objectRotatedAabbForDrag({ ...o, x: o.x + dx, y: o.y + dy })),
        );
        if (movedAabb) {
          const siblingAabbs = d.baseScene.objects
            .filter((o) => !activeSet.has(o.id))
            .map(objectRotatedAabbForDrag);
          const snapped = snapAabbMove(movedAabb, g, siblingAabbs, 8 / scale);
          dx += snapped.dx;
          dy += snapped.dy;
          nextGuides = snapped.guides;
        }
      }
      return {
        nextScene: {
          ...d.baseScene,
          objects: d.baseScene.objects.map((o) =>
            activeSet.has(o.id) ? { ...o, x: o.x + dx, y: o.y + dy } : o,
          ),
        },
        nextGuides,
      };
    }

    if (d.kind === 'endpoint') {
      const bounds = svg.getBoundingClientRect();
      const targetPt = {
        x: ((e.clientX - bounds.left) * g.width) / bounds.width,
        y: ((e.clientY - bounds.top) * g.height) / bounds.height,
      };
      const resized = resizeLineEndpoint(d.baseObj, d.endpoint, targetPt);
      if (e.shiftKey) {
        resized.rotation = snapAngle(resized.rotation, 15);
      }
      return {
        nextScene: {
          ...d.baseScene,
          objects: d.baseScene.objects.map((o) =>
            o.id === d.baseObj.id ? { ...o, ...resized } : o,
          ),
        },
        nextGuides: [],
      };
    }

    if (d.kind === 'resize') {
      const dx = (e.clientX - d.startX) * d.scaleX;
      const dy = (e.clientY - d.startY) * d.scaleY;
      return {
        nextScene: resizeSelectionObjects(d.baseScene, d.activeIds, d.handle, dx, dy, e.shiftKey),
        nextGuides: [],
      };
    }

    const bounds = svg.getBoundingClientRect();
    const px = ((e.clientX - bounds.left) * g.width) / bounds.width;
    const py = ((e.clientY - bounds.top) * g.height) / bounds.height;
    const angleNow = pointerToRotationAngle(d.center, { x: px, y: py });
    let delta = angleNow - d.startPointerAngle;
    if (e.shiftKey) {
      delta = snapAngle(delta, 15);
    }
    return {
      nextScene: rotateSelectionObjects(d.baseScene, d.activeIds, delta, d.center),
      nextGuides: [],
    };
  }

  const activeScene: PageScene = draftScene ?? {
    ...pageScene,
    objects: pageScene.objects.map((o) => (preview?.id === o.id ? preview : o)),
  };
  const caps = selectionTransformCapabilities(activeScene, selectedIds);
  const fb = caps.frameBox;
  const fbCenter = fb ? boxCenter(fb) : null;
  const activeSelectionIds = expandSelectionToRoots(activeScene, selectedIds);
  const activeSet = new Set(activeSelectionIds);
  const singleSelectedObj =
    activeSelectionIds.length === 1
      ? activeScene.objects.find((o) => o.id === activeSelectionIds[0]) ?? null
      : null;
  const isSingleLineOrArrow =
    !!singleSelectedObj &&
    (singleSelectedObj.type === 'line' || singleSelectedObj.type === 'arrow') &&
    !caps.singleRootGroup;
  const visibleHandles = isSingleLineOrArrow
    ? []
    : caps.canFreeResize
      ? [...EDGE_HANDLES, ...CORNER_HANDLES]
      : CORNER_HANDLES;

  function startRotateDrag(e: React.PointerEvent<SVGGElement>) {
    if (!fbCenter || e.button !== 0 || !e.isPrimary) return;
    e.stopPropagation();
    const svg = e.currentTarget.ownerSVGElement!;
    const bounds = svg.getBoundingClientRect();
    svg.setPointerCapture(e.pointerId);
    const px = ((e.clientX - bounds.left) * g.width) / bounds.width;
    const py = ((e.clientY - bounds.top) * g.height) / bounds.height;
    drag.current = {
      kind: 'rotate',
      pointer: e.pointerId,
      baseScene: activeScene,
      activeIds: activeSelectionIds,
      startX: e.clientX,
      startY: e.clientY,
      center: fbCenter,
      startPointerAngle: pointerToRotationAngle(fbCenter, { x: px, y: py }),
      moved: false,
    };
    setActiveKind('rotate');
    svg.focus({ preventScroll: true });
  }

  function startResizeDrag(handle: ResizeHandle, e: React.PointerEvent<SVGGElement>) {
    if (e.button !== 0 || !e.isPrimary) return;
    e.stopPropagation();
    const svg = e.currentTarget.ownerSVGElement!;
    const bounds = svg.getBoundingClientRect();
    svg.setPointerCapture(e.pointerId);
    drag.current = {
      kind: 'resize',
      pointer: e.pointerId,
      handle,
      baseScene: activeScene,
      activeIds: activeSelectionIds,
      startX: e.clientX,
      startY: e.clientY,
      scaleX: g.width / bounds.width,
      scaleY: g.height / bounds.height,
      moved: false,
    };
    setActiveKind('resize');
    svg.focus({ preventScroll: true });
  }

  function startEndpointDrag(e: React.PointerEvent<SVGGElement>) {
    if (e.button !== 0 || !e.isPrimary || !singleSelectedObj) return;
    if (singleSelectedObj.type !== 'line' && singleSelectedObj.type !== 'arrow') return;
    const ep = e.currentTarget.dataset.endpoint === 'start' ? 'start' : 'end';
    e.stopPropagation();
    const svg = e.currentTarget.ownerSVGElement!;
    svg.setPointerCapture(e.pointerId);
    drag.current = {
      kind: 'endpoint',
      pointer: e.pointerId,
      endpoint: ep,
      baseScene: activeScene,
      baseObj: singleSelectedObj,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    };
    setActiveKind('endpoint');
    svg.focus({ preventScroll: true });
  }

  // Keep the grips outside tightly fitted text without shrinking hit targets.
  const textSelection = singleSelectedObj?.type === 'text';
  const handleSize = (textSelection ? 7 : 10) / scale;
  const hitRadius = 14 / scale;
  // Enlarge image targets on touch screens without covering the center of small stamps.
  const touchImage = singleSelectedObj?.type === 'image' && window.matchMedia('(pointer: coarse)').matches;
  const resizeRadius = touchImage
    ? Math.min(22 / scale, Math.max(11 / scale, Math.min(singleSelectedObj.width, singleSelectedObj.height) / 4))
    : 11 / scale;
  const rotateOffset = touchImage ? resizeRadius + hitRadius + 4 / scale : 24 / scale;
  const rotateKnobRadius = 5.5 / scale;
  const hitStrokeWidth = 14 / scale;

  const commitInlineText = () => {
    if (!editingTarget || inlineClosing.current) return;
    inlineClosing.current = true;
    onDraft(editingTarget.id, inlineDraft, inlineComposing.current, true);
    inlineClosing.current = false;
  };

  return (
    <div
      className={`ed-viewport ${mode === 'pan' ? 'is-pan-mode' : ''} ${
        mode === 'draw' ? 'is-draw-mode' : ''
      } ${panning ? 'is-panning' : ''}`}
      ref={viewport}
      onPointerDown={(e) => {
        if (mode !== 'pan' || e.button !== 0 || !e.isPrimary || e.pointerType === 'touch') return;
        const el = viewport.current!;
        el.setPointerCapture(e.pointerId);
        pan.current = {
          pointer: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          left: el.scrollLeft,
          top: el.scrollTop,
        };
        setPanning(true);
      }}
      onPointerMove={(e) => {
        const p = pan.current;
        if (!p || p.pointer !== e.pointerId) return;
        const el = viewport.current!;
        el.scrollLeft = p.left - (e.clientX - p.x);
        el.scrollTop = p.top - (e.clientY - p.y);
      }}
      onPointerUp={(e) => {
        if (pan.current?.pointer === e.pointerId) cancelDrag();
      }}
      onPointerCancel={cancelDrag}
      onLostPointerCapture={cancelDrag}
    >
      <div ref={paper} className="ed-paper" style={{ width: g.width * scale, height: g.height * scale }}>
        <canvas ref={canvas} aria-label={'Original PDF page ' + (page + 1)} />
        <svg
          tabIndex={0}
          className={
            mode === 'pan'
              ? 'is-pan-overlay'
              : mode === 'draw'
                ? 'is-draw-overlay'
                : activeKind === 'rotate'
                  ? 'is-rotating'
                  : ''
          }
          viewBox={'0 0 ' + g.width + ' ' + g.height}
          preserveAspectRatio="none"
          aria-label="Object overlay"
          aria-keyshortcuts="Shift+F10"
          data-gesturing={activeKind || panning || undefined}
          onContextMenu={e => {
            if (mode !== 'select' || editingTarget || draft) return;
            e.preventDefault();
            if (drag.current || (e.nativeEvent as PointerEvent).pointerType === 'touch') return;
            const id = (e.target as Element).closest('[data-object-id]')?.getAttribute('data-object-id');
            if (!id && e.target !== e.currentTarget) return;
            e.currentTarget.focus({ preventScroll: true });
            onContext(e.clientX, e.clientY, id ?? undefined);
          }}
          onMouseDown={e => {
            // A synthetic compatibility mousedown follows touchend. It must
            // not move focus out of the menu opened by this same gesture.
            if (held.current) e.preventDefault();
          }}
          onPointerDownCapture={e => {
            held.current = false;
            if (mode !== 'select' || editingTarget || draft || !e.isPrimary || e.pointerType !== 'touch') return;
            const svg = e.currentTarget;
            const id = (e.target as Element).closest('[data-object-id]')?.getAttribute('data-object-id');
            if (!id && e.target !== svg) return;
            const { clientX: x, clientY: y } = e;
            cancelHold();
            hold.current = { x, y, timer: window.setTimeout(() => {
              cancelDrag();
              held.current = true;
              svg.focus({ preventScroll: true });
              onContext(x, y, id ?? undefined);
            }, 550) };
          }}
          onPointerDown={(e) => {
            if (!e.isPrimary) return;
            if (mode === 'draw') {
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              const svg = e.currentTarget;
              const bounds = svg.getBoundingClientRect();
              const pt = {
                x: Math.min(g.width, Math.max(0, ((e.clientX - bounds.left) * g.width) / bounds.width)),
                y: Math.min(g.height, Math.max(0, ((e.clientY - bounds.top) * g.height) / bounds.height)),
              };
              svg.setPointerCapture(e.pointerId);
              drag.current = { kind: 'ink', pointer: e.pointerId, points: [pt] };
              setActiveKind('ink');
              setInkPreview([pt]);
              return;
            }
            if (mode !== 'select' || e.target !== e.currentTarget) return;
            if (e.pointerType === 'touch') {
              if (!multiSelectMode && hold.current) hold.current.clear = true;
              return;
            }
            if (e.button !== 0) return;
            const svg = e.currentTarget;
            const bounds = svg.getBoundingClientRect();
            const startPt = {
              x: ((e.clientX - bounds.left) * g.width) / bounds.width,
              y: ((e.clientY - bounds.top) * g.height) / bounds.height,
            };
            svg.setPointerCapture(e.pointerId);
            drag.current = {
              kind: 'marquee',
              pointer: e.pointerId,
              startClientX: e.clientX,
              startClientY: e.clientY,
              startPt,
              additive: e.shiftKey || e.ctrlKey || e.metaKey || multiSelectMode,
              moved: false,
            };
            setActiveKind('marquee');
            svg.focus({ preventScroll: true });
          }}
          onPointerMove={(e) => {
            if (hold.current) {
              if (Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) < 5) return;
              cancelHold();
            }
            const d = drag.current;
            if (!d || d.pointer !== e.pointerId) return;
            if (d.kind === 'ink') {
              const bounds = e.currentTarget.getBoundingClientRect();
              const cur = {
                x: Math.min(g.width, Math.max(0, ((e.clientX - bounds.left) * g.width) / bounds.width)),
                y: Math.min(g.height, Math.max(0, ((e.clientY - bounds.top) * g.height) / bounds.height)),
              };
              const last = d.points[d.points.length - 1];
              if (Math.hypot(cur.x - last.x, cur.y - last.y) >= 1.2 / scale) {
                d.points.push(cur);
                setInkPreview(d.points.slice());
              }
              return;
            }
            if (d.kind === 'marquee') {
              const dist = Math.hypot(e.clientX - d.startClientX, e.clientY - d.startClientY);
              if (!d.moved && dist < 4) return;
              d.moved = true;
              const bounds = e.currentTarget.getBoundingClientRect();
              const curX = ((e.clientX - bounds.left) * g.width) / bounds.width;
              const curY = ((e.clientY - bounds.top) * g.height) / bounds.height;
              setMarquee({
                x: Math.min(d.startPt.x, curX),
                y: Math.min(d.startPt.y, curY),
                width: Math.abs(curX - d.startPt.x),
                height: Math.abs(curY - d.startPt.y),
              });
              return;
            }
            if (!d.moved && Math.abs(e.clientX - d.startX) < 0.5 && Math.abs(e.clientY - d.startY) < 0.5) {
              return;
            }
            d.moved = true;
            const { nextScene, nextGuides } = computeDragResult(d, e);
            if (nextScene) setDraftScene(nextScene);
            setGuides(nextGuides);
          }}
          onPointerUp={(e) => {
            if (hold.current?.clear) onSelectIds([], 'replace');
            if (hold.current?.toggle) onSelectIds([hold.current.toggle], 'toggle');
            cancelHold();
            const d = drag.current;
            if (!d || d.pointer !== e.pointerId) return;
            if (d.kind === 'ink') {
              const pts = d.points.slice();
              cancelDrag();
              const built = buildFreehandFromPoints(pts);
              if (built) onCommitInkStroke(built);
              return;
            }
            if (d.kind === 'marquee') {
              const bounds = e.currentTarget.getBoundingClientRect();
              const curX = ((e.clientX - bounds.left) * g.width) / bounds.width;
              const curY = ((e.clientY - bounds.top) * g.height) / bounds.height;
              const rect: MarqueeBox = {
                x: Math.min(d.startPt.x, curX),
                y: Math.min(d.startPt.y, curY),
                width: Math.abs(curX - d.startPt.x),
                height: Math.abs(curY - d.startPt.y),
              };
              const wasMoved = d.moved;
              const additive = d.additive;
              cancelDrag();
              if (!wasMoved) {
                if (!additive) onSelectIds([], 'replace');
                return;
              }
              const hit = pageScene.objects
                .filter((o) => {
                  const a = objectRotatedAabbForDrag(o);
                  return !(
                    a.maxX < rect.x ||
                    a.minX > rect.x + rect.width ||
                    a.maxY < rect.y ||
                    a.minY > rect.y + rect.height
                  );
                })
                .map((o) => o.id);
              onSelectIds(hit, additive ? 'add' : 'replace');
              return;
            }
            if (d.kind === 'move' && !d.moved && d.editOnRelease) {
              cancelDrag();
              onStartEditText(d.editOnRelease);
              return;
            }
            if (d.kind === 'move' && e.pointerType === 'touch') onSelectIds(d.activeIds, 'replace');
            const res = d.moved ? computeDragResult(d, e) : { nextScene: null, nextGuides: [] };
            cancelDrag();
            if (res.nextScene) {
              if (!res.nextScene.objects.every((o) => fits(g, o))) {
                error('Stay inside the page and clear of links, annotations and fields.');
              } else {
                onCommitPageScene(res.nextScene);
              }
            }
          }}
          onPointerCancel={cancelDrag}
          onLostPointerCapture={cancelDrag}
        >
          {activeScene.objects.map((o) => (
            <SceneObjectSvg
              key={o.id}
              o={o}
              isInlineEditing={editingTarget?.id === o.id}
              isSelected={activeSet.has(o.id)}
              hitStrokeWidth={hitStrokeWidth}
              cursor={mode === 'select' ? 'move' : undefined}
              onPointerDown={(e) => {
                if (mode !== 'select' || e.button !== 0 || !e.isPrimary) return;
                const svg = e.currentTarget.ownerSVGElement!;
                const bounds = svg.getBoundingClientRect();
                const toggle = e.shiftKey || e.ctrlKey || e.metaKey || multiSelectMode;
                if (toggle) {
                  if (hold.current) hold.current.toggle = o.id;
                  else onSelectIds([o.id], 'toggle');
                  svg.focus({ preventScroll: true });
                  return;
                }
                const alreadySelected = selectedIds.includes(o.id);
                const activeIds = alreadySelected
                  ? expandSelectionToRoots(pageScene, selectedIds)
                  : expandSelectionToRoots(pageScene, [o.id]);
                if (!alreadySelected && e.pointerType !== 'touch') {
                  onSelectIds(activeIds, 'replace');
                }
                // Pointer capture retargets double-clicks to the SVG. Use a stationary
                // second press and prevent a synthetic mousedown stealing sheet focus.
                const editOnRelease = alreadySelected && activeIds.length === 1 && o.type === 'text' ? o.id : undefined;
                if (editOnRelease && e.pointerType === 'touch') e.preventDefault();
                svg.setPointerCapture(e.pointerId);
                drag.current = {
                  kind: 'move',
                  editOnRelease,
                  pointer: e.pointerId,
                  baseScene: pageScene,
                  activeIds,
                  startX: e.clientX,
                  startY: e.clientY,
                  scaleX: g.width / bounds.width,
                  scaleY: g.height / bounds.height,
                  moved: false,
                };
                setActiveKind('move');
                svg.focus({ preventScroll: true });
              }}
              onDoubleClick={(e) => {
                if (mode !== 'select') return;
                if (o.type === 'text') {
                  e.stopPropagation();
                  onStartEditText(o.id);
                } else if (o.type === 'image' && onStartCropImage) {
                  e.stopPropagation();
                  onStartCropImage(o.id);
                }
              }}
            />
          ))}

          {/* Transient freehand ink polyline during active draw gesture */}
          {inkPreview && inkPreview.length >= 2 && (
            <polyline
              className="ed-ink-preview"
              points={inkPreview.map((p) => `${p.x},${p.y}`).join(' ')}
              fill="none"
              stroke={drawStyle.strokeColor}
              strokeWidth={drawStyle.strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={drawStyle.opacity}
              pointerEvents="none"
            />
          )}

          {/* Alignment snap guides during active drag */}
          {guides.map((guide, i) => (
            <line
              key={i}
              className="ed-snap-guide"
              x1={guide.axis === 'x' ? guide.pos : guide.from}
              y1={guide.axis === 'y' ? guide.pos : guide.from}
              x2={guide.axis === 'x' ? guide.pos : guide.to}
              y2={guide.axis === 'y' ? guide.pos : guide.to}
              stroke="#2556cb"
              strokeWidth={1}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          ))}

          {/* Desktop marquee selection rectangle */}
          {marquee && (
            <rect
              className="ed-marquee"
              x={marquee.x}
              y={marquee.y}
              width={marquee.width}
              height={marquee.height}
              fill="rgba(37, 86, 203, 0.12)"
              stroke="#2556cb"
              strokeWidth={1}
              strokeDasharray="4 2"
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          )}

          {/* Active reversible image crop overlay */}
          {croppingId && pendingCrop && onPendingCropChange && (() => {
            const cropTarget = activeScene.objects.find((obj) => obj.id === croppingId && obj.type === 'image');
            if (!cropTarget || cropTarget.type !== 'image') return null;
            return (
              <ImageCropOverlay
                image={cropTarget}
                pendingCrop={pendingCrop}
                scale={scale}
                onChange={onPendingCropChange}
              />
            );
          })()}

          {/* Selection outline & handles */}
          {mode === 'select' && !editingTarget && !croppingId && fb && fbCenter && (
            <g
              data-selected-object="true"
              transform={`translate(${fbCenter.x} ${fbCenter.y}) rotate(${fb.rotation})`}
            >
              {!isSingleLineOrArrow && (
                <>
                  <rect
                    x={-fb.width / 2}
                    y={-fb.height / 2}
                    width={fb.width}
                    height={fb.height}
                    fill="none"
                    stroke="white"
                    strokeWidth={3.5}
                    vectorEffect="non-scaling-stroke"
                    pointerEvents="none"
                  />
                  <rect
                    x={-fb.width / 2}
                    y={-fb.height / 2}
                    width={fb.width}
                    height={fb.height}
                    fill="none"
                    stroke="#172554"
                    strokeWidth={1.5}
                    vectorEffect="non-scaling-stroke"
                    pointerEvents="none"
                  />
                </>
              )}

              {!multiSelectMode && (
                <>
                  <line
                    x1={0}
                    y1={isSingleLineOrArrow ? 0 : -fb.height / 2}
                    x2={0}
                    y2={(isSingleLineOrArrow ? 0 : -fb.height / 2) - rotateOffset}
                    stroke="#172554"
                    strokeWidth={1.5}
                    vectorEffect="non-scaling-stroke"
                    pointerEvents="none"
                  />
                  <g
                    role="button"
                    aria-label="Rotate object"
                    style={{ cursor: activeKind === 'rotate' ? 'grabbing' : 'grab' }}
                    onPointerDown={startRotateDrag}
                  >
                    <circle
                      cx={0}
                      cy={(isSingleLineOrArrow ? 0 : -fb.height / 2) - rotateOffset}
                      r={hitRadius}
                      fill="transparent"
                    />
                    <circle
                      cx={0}
                      cy={(isSingleLineOrArrow ? 0 : -fb.height / 2) - rotateOffset}
                      r={rotateKnobRadius}
                      fill="#ffffff"
                      stroke="#172554"
                      strokeWidth={1.75}
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>

                  {isSingleLineOrArrow &&
                    (['start', 'end'] as const).map((ep) => {
                      const cx = ep === 'start' ? -fb.width / 2 : fb.width / 2;
                      return (
                        <g
                          key={ep}
                          data-handle={`line-${ep}`}
                          data-endpoint={ep}
                          role="button"
                          aria-label={ep === 'start' ? 'Move start point' : 'Move end point'}
                          style={{ cursor: 'crosshair' }}
                          onPointerDown={startEndpointDrag}
                        >
                          <circle cx={cx} cy={0} r={hitRadius} fill="transparent" />
                          <circle
                            cx={cx}
                            cy={0}
                            r={5.5 / scale}
                            fill="#ffffff"
                            stroke="#172554"
                            strokeWidth={1.75}
                            vectorEffect="non-scaling-stroke"
                          />
                        </g>
                      );
                    })}

                  {visibleHandles.map((h) => {
                    const outset = textSelection ? 4 / scale : 0;
                    const cx = h.hx * (fb.width / 2 + outset);
                    const cy = h.hy * (fb.height / 2 + outset);
                    const hitCx = h.hx * (fb.width / 2 + 4 / scale);
                    const hitCy = h.hy * (fb.height / 2 + 4 / scale);
                    const cursor = resizeCursorForHandle(h.id, fb.rotation);
                    return (
                      <g
                        key={h.id}
                        data-handle={h.id}
                        role="button"
                        aria-label={`Resize ${h.id}`}
                        style={{ cursor }}
                        onPointerDown={(e) => startResizeDrag(h.id, e)}
                      >
                        <circle cx={hitCx} cy={hitCy} r={resizeRadius} fill="transparent" />
                        <rect
                          x={cx - handleSize / 2}
                          y={cy - handleSize / 2}
                          width={handleSize}
                          height={handleSize}
                          rx={1.5 / scale}
                          fill="#ffffff"
                          stroke="#172554"
                          strokeWidth={1.5}
                          vectorEffect="non-scaling-stroke"
                        />
                      </g>
                    );
                  })}
                </>
              )}
            </g>
          )}
        </svg>

        {/* Inline text editor aligned with box geometry on desktop */}
        {editingTarget && (
          <textarea
            ref={inlineTextareaRef}
            aria-label="Inline text editor"
            className="ed-inline-text-editor"
            value={inlineDraft}
            style={{
              left: `${(editingTarget.x + editingTarget.width / 2) * scale}px`,
              top: `${(editingTarget.y + editingTarget.height / 2) * scale}px`,
              width: `${editingTarget.width * scale}px`,
              minHeight: `${editingTarget.height * scale}px`,
              transform: `translate(-50%, -50%) rotate(${editingTarget.rotation}deg)`,
              padding: `${TEXT_BOX_PAD * scale}px`,
              fontFamily:
                FONT_FACE_META[fontFaceCode(editingTarget.fontFamily, editingTarget.bold, editingTarget.italic)]
                  .cssFamily,
              fontSize: `${editingTarget.fontSize * scale}px`,
              lineHeight: String(editingTarget.lineHeight),
              letterSpacing: `${(editingTarget.letterSpacing ?? 0) * scale}px`,
              fontKerning: isEmbeddedFontFamily(editingTarget.fontFamily) || editingTarget.letterSpacing ? 'none' : 'auto',
              fontVariantLigatures: 'none',
              fontWeight: editingTarget.bold ? 700 : 400,
              fontStyle: editingTarget.italic ? 'italic' : 'normal',
              textAlign: editingTarget.align,
              color: editingTarget.color,
              textDecoration: [
                editingTarget.underline ? 'underline' : '',
                editingTarget.strikeThrough ? 'line-through' : '',
              ]
                .filter(Boolean)
                .join(' ') || 'none',
            }}
            aria-invalid={!!draft?.issue}
            aria-describedby={draft?.issue ? 'ed-text-error' : undefined}
            onCompositionStart={() => { inlineComposing.current = true; }}
            onCompositionEnd={(e) => {
              inlineComposing.current = false;
              onDraft(editingTarget.id, e.currentTarget.value, false, e.currentTarget !== document.activeElement);
            }}
            onChange={(e) => onDraft(editingTarget.id, e.currentTarget.value, inlineComposing.current)}
            onBlur={commitInlineText}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') {
                e.preventDefault();
                inlineClosing.current = true;
                onCancelEditText();
              } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                commitInlineText();
              }
            }}
          />
        )}
      </div>
    </div>
  );
}
