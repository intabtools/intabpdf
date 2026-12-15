import { useEffect, useRef, useState } from 'react';
import type { PdfDocument } from '../viewer/renderPage';
import {
  expandSelectionToRoots,
  objectRotatedAabbForDrag,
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
import { fits, type Geometry, type PageScene, type RectObject } from '../core/editor/scene';

export type EditorToolMode = 'select' | 'pan';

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
    };

type Props = {
  pdf: PdfDocument;
  page: number;
  g: Geometry;
  pageScene: PageScene;
  selectedIds: string[];
  preview?: RectObject | null;
  mode: EditorToolMode;
  multiSelectMode: boolean;
  snapEnabled: boolean;
  onSelectIds: (ids: string[], mode?: 'replace' | 'toggle' | 'add') => void;
  onCommitPageScene: (next: PageScene) => boolean;
  zoom: number;
  ready: (ok: boolean) => void;
  error: (message: string) => void;
};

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
  onSelectIds,
  onCommitPageScene,
  zoom,
  ready,
  error,
}: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [available, setAvailable] = useState(0);
  const [draftScene, setDraftScene] = useState<PageScene | null>(null);
  const [guides, setGuides] = useState<SnapGuide[]>([]);
  const [marquee, setMarquee] = useState<MarqueeBox | null>(null);
  const [panning, setPanning] = useState(false);
  const [activeKind, setActiveKind] = useState<DragState['kind'] | null>(null);
  const drag = useRef<DragState | null>(null);
  const pan = useRef<{
    pointer: number;
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);

  const scale = zoom || Math.min(2, Math.max(1, available - 32) / g.width);

  useEffect(() => {
    const el = viewport.current!;
    const observer = new ResizeObserver(() => setAvailable(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!available) return;
    const el = canvas.current!;
    let active = true;
    let cancel: (() => void) | undefined;
    let loadedPage: Awaited<ReturnType<PdfDocument['getPage']>> | null = null;
    ready(false);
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
      el.width = el.height = 0;
    };
  }, [pdf, page, g, scale, available, ready, error]);

  function cancelDrag() {
    drag.current = null;
    setDraftScene(null);
    setGuides([]);
    setMarquee(null);
    setActiveKind(null);
    pan.current = null;
    setPanning(false);
  }

  useEffect(() => {
    const stop = (e: PointerEvent) => {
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
      window.removeEventListener('pointerdown', stop, true);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', cancelDrag);
    };
  }, []);

  function computeDragResult(
    d: Exclude<DragState, { kind: 'marquee' }>,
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
  const visibleHandles = caps.canFreeResize ? [...EDGE_HANDLES, ...CORNER_HANDLES] : CORNER_HANDLES;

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

  const handleSize = 10 / scale;
  const hitRadius = 14 / scale;
  const rotateOffset = 24 / scale;
  const rotateKnobRadius = 5.5 / scale;

  return (
    <div
      className={`ed-viewport ${mode === 'pan' ? 'is-pan-mode' : ''} ${panning ? 'is-panning' : ''}`}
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
      <div className="ed-paper" style={{ width: g.width * scale, height: g.height * scale }}>
        <canvas ref={canvas} aria-label={'Original PDF page ' + (page + 1)} />
        <svg
          tabIndex={0}
          className={
            mode === 'pan' ? 'is-pan-overlay' : activeKind === 'rotate' ? 'is-rotating' : ''
          }
          viewBox={'0 0 ' + g.width + ' ' + g.height}
          preserveAspectRatio="none"
          aria-label="Object overlay"
          onPointerDown={(e) => {
            if (mode !== 'select' || !e.isPrimary || e.target !== e.currentTarget) return;
            if (e.pointerType === 'touch') {
              if (!multiSelectMode) onSelectIds([], 'replace');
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
            const d = drag.current;
            if (!d || d.pointer !== e.pointerId) return;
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
            const d = drag.current;
            if (!d || d.pointer !== e.pointerId) return;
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
          {activeScene.objects.map((o) => {
            const center = boxCenter(o);
            return (
              <rect
                key={o.id}
                data-object-id={o.id}
                x={-o.width / 2}
                y={-o.height / 2}
                width={o.width}
                height={o.height}
                transform={`translate(${center.x} ${center.y}) rotate(${o.rotation})`}
                fill={o.fillEnabled ? o.fillColor : 'none'}
                stroke={o.strokeEnabled ? o.strokeColor : 'none'}
                strokeWidth={o.strokeEnabled ? o.strokeWidth : 0}
                strokeLinejoin="miter"
                strokeLinecap="butt"
                opacity={o.opacity}
                pointerEvents="all"
                style={{ cursor: mode === 'select' ? 'move' : undefined }}
                onPointerDown={(e) => {
                  if (mode !== 'select' || e.button !== 0 || !e.isPrimary) return;
                  const svg = e.currentTarget.ownerSVGElement!;
                  const bounds = svg.getBoundingClientRect();
                  const toggle = e.shiftKey || e.ctrlKey || e.metaKey || multiSelectMode;
                  if (toggle) {
                    onSelectIds([o.id], 'toggle');
                    svg.focus({ preventScroll: true });
                    return;
                  }
                  const alreadySelected = selectedIds.includes(o.id);
                  const activeIds = alreadySelected
                    ? expandSelectionToRoots(pageScene, selectedIds)
                    : expandSelectionToRoots(pageScene, [o.id]);
                  if (!alreadySelected) {
                    onSelectIds(activeIds, 'replace');
                  }
                  svg.setPointerCapture(e.pointerId);
                  drag.current = {
                    kind: 'move',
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
              />
            );
          })}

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

          {/* Selection outline & handles */}
          {mode === 'select' && fb && fbCenter && (
            <g
              data-selected-object="true"
              transform={`translate(${fbCenter.x} ${fbCenter.y}) rotate(${fb.rotation})`}
            >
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

              {!multiSelectMode && (
                <>
                  <line
                    x1={0}
                    y1={-fb.height / 2}
                    x2={0}
                    y2={-fb.height / 2 - rotateOffset}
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
                    <circle cx={0} cy={-fb.height / 2 - rotateOffset} r={hitRadius} fill="transparent" />
                    <circle
                      cx={0}
                      cy={-fb.height / 2 - rotateOffset}
                      r={rotateKnobRadius}
                      fill="#ffffff"
                      stroke="#172554"
                      strokeWidth={1.75}
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>

                  {visibleHandles.map((h) => {
                    const cx = h.hx * (fb.width / 2);
                    const cy = h.hy * (fb.height / 2);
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
                        <circle cx={hitCx} cy={hitCy} r={11 / scale} fill="transparent" />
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
      </div>
    </div>
  );
}
