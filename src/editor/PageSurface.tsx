import { useEffect, useRef, useState } from 'react';
import type { PdfDocument } from '../viewer/renderPage';
import { colors, width, height, type Geometry, type Point, type Rectangle } from '../core/editor/scene';

export type EditorToolMode = 'select' | 'pan';

type Props = {
  pdf: PdfDocument;
  page: number;
  g: Geometry;
  objects: Rectangle[];
  selected?: string;
  mode: EditorToolMode;
  select: (id: string) => void;
  move: (id: string, p: Point) => void;
  zoom: number;
  ready: (ok: boolean) => void;
  error: (message: string) => void;
};

export default function PageSurface({
  pdf,
  page,
  g,
  objects,
  selected,
  mode,
  select,
  move,
  zoom,
  ready,
  error,
}: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [available, setAvailable] = useState(0);
  const [draft, setDraft] = useState<Rectangle | null>(null);
  const [panning, setPanning] = useState(false);
  const drag = useRef<{
    pointer: number;
    object: Rectangle;
    x: number;
    y: number;
    scaleX: number;
    scaleY: number;
    moved: boolean;
  } | null>(null);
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
    ready(false);
    void (async () => {
      const p = await pdf.getPage(page + 1);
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
      const resolution = Math.min(
        scale * window.devicePixelRatio,
        4096 / v.width,
        4096 / v.height,
        Math.sqrt(4000000 / (v.width * v.height)),
      );
      const target = p.getViewport({ scale: resolution });
      el.width = Math.max(1, Math.floor(target.width));
      el.height = Math.max(1, Math.floor(target.height));
      const task = p.render({
        canvas: el,
        viewport: target,
        transform: [el.width / target.width, 0, 0, el.height / target.height, 0, 0],
      });
      cancel = () => task.cancel();
      await task.promise;
      if (active) ready(true);
    })().catch(() => {
      if (active) error('Could not verify this page preview. Try another page or close the file.');
    });
    return () => {
      active = false;
      cancel?.();
      el.width = el.height = 0;
    };
  }, [pdf, page, g, scale, available, ready, error]);

  function cancelDrag() {
    drag.current = null;
    setDraft(null);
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

  return (
    <div
      className={`ed-viewport ${mode === 'pan' ? 'is-pan-mode' : ''} ${panning ? 'is-panning' : ''}`}
      ref={viewport}
      onPointerDown={(e) => {
        if (mode !== 'pan' || e.button !== 0 || !e.isPrimary || e.pointerType === 'touch') return;
        const el = viewport.current!;
        el.setPointerCapture(e.pointerId);
        pan.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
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
          className={mode === 'pan' ? 'is-pan-overlay' : ''}
          viewBox={'0 0 ' + g.width + ' ' + g.height}
          preserveAspectRatio="none"
          aria-label="Rectangle overlay"
          onPointerDown={(e) => {
            if (mode === 'select' && e.isPrimary && e.target === e.currentTarget) select('');
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d || d.pointer !== e.pointerId) return;
            if (!d.moved && e.clientX === d.x && e.clientY === d.y) return;
            d.moved = true;
            setDraft({
              ...d.object,
              x: d.object.x + (e.clientX - d.x) * d.scaleX,
              y: d.object.y + (e.clientY - d.y) * d.scaleY,
            });
          }}
          onPointerUp={(e) => {
            const d = drag.current;
            if (!d || d.pointer !== e.pointerId) return;
            cancelDrag();
            if (d.moved && (e.clientX !== d.x || e.clientY !== d.y)) {
              move(d.object.id, {
                x: d.object.x + (e.clientX - d.x) * d.scaleX,
                y: d.object.y + (e.clientY - d.y) * d.scaleY,
              });
            }
          }}
          onPointerCancel={cancelDrag}
          onLostPointerCapture={cancelDrag}
        >
          {objects.map((o) => {
            const pos = draft?.id === o.id ? draft : o;
            return (
              <rect
                key={o.id}
                x={pos.x}
                y={pos.y}
                width={width}
                height={height}
                fill={colors[o.fill]}
                onPointerDown={(e) => {
                  if (mode !== 'select' || e.button !== 0 || !e.isPrimary) return;
                  const svg = e.currentTarget.ownerSVGElement!;
                  const bounds = svg.getBoundingClientRect();
                  svg.setPointerCapture(e.pointerId);
                  drag.current = {
                    pointer: e.pointerId,
                    object: o,
                    x: e.clientX,
                    y: e.clientY,
                    scaleX: g.width / bounds.width,
                    scaleY: g.height / bounds.height,
                    moved: false,
                  };
                  select(o.id);
                  svg.focus({ preventScroll: true });
                }}
              />
            );
          })}
          {objects
            .filter((o) => o.id === selected)
            .map((o) => {
              const pos = draft?.id === o.id ? draft : o;
              return (
                <g key={o.id} data-selected-object="true" pointerEvents="none">
                  {[
                    ['white', 4],
                    ['#172554', 2],
                  ].map(([color, size]) => (
                    <rect
                      key={color}
                      x={pos.x - 3 / scale}
                      y={pos.y - 3 / scale}
                      width={width + 6 / scale}
                      height={height + 6 / scale}
                      fill="none"
                      stroke={String(color)}
                      strokeWidth={size}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                </g>
              );
            })}
        </svg>
      </div>
    </div>
  );
}
