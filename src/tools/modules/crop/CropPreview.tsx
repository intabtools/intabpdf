import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Hand, Maximize, Minus, Plus, Eye, Move } from 'lucide-react';
import { drawPageOnCanvas, type PdfDocument } from '../../../viewer/renderPage';
import type { PageGeometry } from '../../../core/pageGeometry';
import { adjust, clamp, handles, rect, type Margins, type Handle } from './model';

type Point = { x: number; y: number };
type View = Point & { zoom: number };
const fit: View = { x: 0, y: 0, zoom: 1 };
type Gesture = { start: Point; view: View; initial: Margins; handle?: Handle; distance?: number };

export function Action({
  label,
  children,
  disabled,
  pressed,
  run,
}: {
  label: string;
  children: ReactNode;
  disabled?: boolean;
  pressed?: boolean;
  run: () => void;
}) {
  return (
    <button
      type="button"
      className="crop-action"
      title={label}
      aria-label={label}
      disabled={disabled}
      aria-pressed={pressed}
      onClick={run}
    >
      {children}
    </button>
  );
}

type Props = {
  pdf: PdfDocument;
  page: number;
  geometry: PageGeometry;
  margins: Margins;
  keepPaper: boolean;
  disabled: boolean;
  change: (m: Margins) => void;
  setDraft: (m: Margins | null) => void;
  onError: (error: string) => void;
};

function midpoint([a, b]: Point[]) {
  return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a;
}

export function CropPreview({
  pdf,
  page,
  geometry: g,
  margins,
  keepPaper,
  change,
  setDraft,
  disabled,
  onError,
}: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState(fit);
  const [pan, setPan] = useState(false);
  const [output, setOutput] = useState(false);
  const [rendered, setRendered] = useState(false);
  const contacts = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | null>(null);
  const pending = useRef<Margins | null>(null);
  const crop = rect(g, margins);
  const tight = output && !keepPaper;
  const paper = tight ? crop : g;
  const scale = Math.min(
    Math.max(1, size.width - 52) / paper.width,
    Math.max(1, size.height - 52) / paper.height,
  );
  const factor = scale * view.zoom;
  const w = g.width * factor,
    h = g.height * factor;

  function bounded({ x, y, zoom }: View) {
    const dx = Math.max(0, (paper.width * scale * zoom - size.width + 52) / 2);
    const dy = Math.max(0, (paper.height * scale * zoom - size.height + 52) / 2);
    return { x: clamp(x, -dx, dx), y: clamp(y, -dy, dy), zoom };
  }
  const offset = bounded(view);
  function zoomTo(zoom: number) {
    setView(bounded({ x: (offset.x * zoom) / view.zoom, y: (offset.y * zoom) / view.zoom, zoom }));
  }
  useLayoutEffect(() => {
    const node = stage.current!;
    const resize = new ResizeObserver(([entry]) =>
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    resize.observe(node);
    const prevent = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) event.preventDefault();
    };
    node.addEventListener('wheel', prevent, { passive: false });
    return () => {
      resize.disconnect();
      node.removeEventListener('wheel', prevent);
    };
  }, []);
  useEffect(() => {
    if (!size.width || !size.height) return;
    const node = canvas.current!;
    let active = true;
    let task: ReturnType<typeof drawPageOnCanvas> | undefined;
    // Coalesce zoom and resize updates. The prior frame stays visible until
    // PDF.js finishes the higher resolution render.
    const timer = setTimeout(() => {
      task = drawPageOnCanvas(pdf, page + 1, node, factor);
      void task.promise.then(
        () => {
          if (active) setRendered(true);
        },
        () => {
          if (active) onError('Could not render this page. Retry the preview or choose another PDF.');
        },
      );
    }, 65);
    return () => {
      active = false;
      clearTimeout(timer);
      task?.cancel();
    };
  }, [pdf, page, size.width, size.height, factor, onError]);

  function cancel() {
    gesture.current = null;
    contacts.current.clear();
    pending.current = null;
    setDraft(null);
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary && contacts.current.size === 0) return;
    if (e.button !== 0 || contacts.current.size >= 2 || !rendered) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-handle]');
    const handle = pan || output || disabled ? undefined : (el?.dataset.handle as Handle | undefined);
    e.currentTarget.setPointerCapture(e.pointerId);
    contacts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const points = [...contacts.current.values()];
    const start = midpoint(points);
    if (points.length === 2) {
      const initial = gesture.current?.initial ?? margins;
      pending.current = null;
      setDraft(null);
      gesture.current = {
        initial,
        view: offset,
        start,
        distance: Math.max(1, Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)),
      };
    } else {
      gesture.current = { initial: margins, view: offset, start, handle };
    }
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const drag = gesture.current;
    if (!drag || !contacts.current.has(e.pointerId)) return;
    contacts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const points = [...contacts.current.values()];
    const center = midpoint(points);
    const dx = center.x - drag.start.x,
      dy = center.y - drag.start.y;
    if (drag.handle) {
      pending.current = adjust(
        drag.initial,
        drag.handle,
        dx / w,
        dy / h,
        Math.min(0.25, 48 / w),
        Math.min(0.25, 48 / h),
      );
      setDraft(pending.current);
      return;
    }
    const ratio = drag.distance
      ? Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) / drag.distance
      : 1;
    const zoom = clamp(drag.view.zoom * ratio, 1, 6);
    const box = e.currentTarget.getBoundingClientRect();
    const k = zoom / drag.view.zoom - 1;
    setView(
      bounded({
        zoom,
        x: drag.view.x + dx + k * (box.left + box.width / 2 + drag.view.x - drag.start.x),
        y: drag.view.y + dy + k * (box.top + box.height / 2 + drag.view.y - drag.start.y),
      }),
    );
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    if (!contacts.current.has(e.pointerId)) return;
    if (pending.current && !disabled) change(pending.current);
    cancel();
  }
  function keys(e: KeyboardEvent, handle: Handle) {
    if (e.key === 'Escape') {
      cancel();
      return;
    }
    const step = e.shiftKey ? 10 : 1;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    change(adjust(margins, handle, dx / g.width, dy / g.height, 1 / g.width, 1 / g.height));
  }
  const edit = !pan && !output && !disabled;
  const inset = `${margins.top * 100}% ${margins.right * 100}% ${margins.bottom * 100}% ${margins.left * 100}%`;
  return (
    <>
      <div
        ref={stage}
        className="crop-stage"
        data-pan={pan || output}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onLostPointerCapture={(e) => {
          if (contacts.current.has(e.pointerId)) cancel();
        }}
      >
        <div
          className="crop-paper"
          style={{
            width: paper.width * factor,
            height: paper.height * factor,
            transform: `translate(${offset.x}px,${offset.y}px)`,
            overflow: output ? 'hidden' : 'visible',
          }}
        >
          <canvas
            ref={canvas}
            aria-label={`Preview of page ${page + 1}`}
            style={
              {
                left: tight ? -crop.x * factor : 0,
                top: tight ? -crop.y * factor : 0,
                clipPath: output ? `inset(${inset})` : undefined,
                '--page-width': w + 'px',
                '--page-height': h + 'px',
              } as React.CSSProperties
            }
          />
          {!output && rendered && (
            <>
              <div className="crop-mask">
                <div style={{ inset }} />
              </div>
              <div className="crop-frame" style={{ inset }}>
                {edit && (
                  <>
                    <button
                      type="button"
                      className="crop-move"
                      data-handle="move"
                      aria-label="Move crop with arrow keys"
                      title="Drag to move or use the arrow keys"
                      onKeyDown={(e) => keys(e, 'move')}
                    >
                      <Move size={18} />
                    </button>
                    {(Object.keys(handles) as (keyof typeof handles)[]).map((key) => (
                      <button
                        type="button"
                        key={key}
                        data-handle={key}
                        aria-label={'Resize ' + handles[key] + ' edge'}
                        title={'Resize ' + handles[key] + ' with arrow keys'}
                        onKeyDown={(e) => keys(e, key)}
                        style={{
                          left: key.includes('w') ? 0 : key.includes('e') ? '100%' : '50%',
                          top: key.includes('n') ? 0 : key.includes('s') ? '100%' : '50%',
                          cursor: key + '-resize',
                        }}
                      />
                    ))}
                  </>
                )}
              </div>
            </>
          )}
        </div>
        {!rendered && (
          <span role="status" className="crop-rendering">
            Rendering page…
          </span>
        )}
      </div>
      <div className="crop-row crop-view">
        <Action label="Zoom out" disabled={view.zoom <= 1} run={() => zoomTo(Math.max(1, view.zoom / 1.3))}>
          <Minus size={17} />
        </Action>
        <Action
          label="Fit page"
          run={() => {
            setView(fit);
            setPan(false);
          }}
        >
          <Maximize size={15} />
          {Math.round(view.zoom * 100)}%
        </Action>
        <Action label="Zoom in" disabled={view.zoom >= 6} run={() => zoomTo(Math.min(6, view.zoom * 1.3))}>
          <Plus size={17} />
        </Action>
        <span className="crop-space" />
        <Action label="Pan page" disabled={output} pressed={pan} run={() => setPan(!pan)}>
          <Hand size={17} />
        </Action>
        <Action
          label="Preview output"
          pressed={output}
          run={() => {
            setOutput(!output);
            setView(fit);
            setPan(false);
          }}
        >
          <Eye size={17} />
          <span>{output ? 'Edit' : 'Preview'}</span>
        </Action>
      </div>
    </>
  );
}
