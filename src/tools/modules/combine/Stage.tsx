import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import { Action } from '../crop/CropPreview';
import { clamp } from '../crop/model';
import { PaperCanvas } from './Preview';
import type { WorkspaceProps } from '../CompositionSource';
import type { Output, Item } from './model';
import { dragItem, fits } from './placement';

type Point = { x: number; y: number };
type Gesture = {
  start: Point;
  scroll: Point;
  zoom: number;
  dragAfter?: number;
  distance?: number;
  index?: number;
  corner: string;
  moving?: boolean;
  next?: Item;
};
type Edit = {
  active: number;
  select: (i: number) => void;
  change: (i: number, item: Item) => void;
  drop: (id: string, point: Point) => void;
  invite?: ReactNode;
};
function frame(a: Item, s: Output) {
  return {
    left: (a.x / s.width) * 100 + '%',
    top: (a.y / s.height) * 100 + '%',
    width: (a.width / s.width) * 100 + '%',
    height: (a.height / s.height) * 100 + '%',
  };
}
function middle(a: Point, b?: Point) {
  return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a;
}
export function Stage({
  sheet: s,
  onPreparationChange,
  pages,
  pdf,
  edit,
  previewPage,
  children,
}: Pick<WorkspaceProps, 'pdf' | 'pages' | 'onPreparationChange'> & {
  sheet: Output;
  edit?: Edit;
  previewPage?: number;
  children: ReactNode;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(1);
  const [draft, show] = useState<Item>();
  const [notice, warn] = useState('');
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const scroll = useRef<Point | null>(null);
  function cancel() {
    gesture.current = null;
    pointers.current.clear();
    show(undefined);
  }
  const scale = useCallback(
    (next: number, anchor?: Point, from?: Gesture) => {
      const node = stage.current!;
      const k = next / (from?.zoom ?? zoom);
      const pt = anchor ?? { x: node.clientWidth / 2, y: node.clientHeight / 2 };
      scroll.current = {
        x: ((from?.scroll.x ?? node.scrollLeft) + (from?.start.x ?? pt.x)) * k - pt.x,
        y: ((from?.scroll.y ?? node.scrollTop) + (from?.start.y ?? pt.y)) * k - pt.y,
      };
      if (next === zoom) node.scrollTo(scroll.current.x, scroll.current.y);
      setZoom(next);
    },
    [zoom],
  );
  useLayoutEffect(() => {
    if (scroll.current) stage.current!.scrollTo(scroll.current.x, scroll.current.y);
    scroll.current = null;
  }, [zoom]);
  useEffect(() => {
    const el = stage.current!;
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && gesture.current) {
        e.preventDefault();
        cancel();
      }
    };
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const box = el.getBoundingClientRect();
        scale(clamp(zoom * Math.exp(-e.deltaY / 500), 1, 6), {
          x: e.clientX - box.left,
          y: e.clientY - box.top,
        });
      }
    };
    window.addEventListener('resize', cancel);
    window.addEventListener('keydown', key);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      window.removeEventListener('resize', cancel);
      window.removeEventListener('keydown', key);
      el.removeEventListener('wheel', wheel);
    };
  }, [zoom, scale]);
  const active = edit?.active ?? -1;
  const item = s.items[active];
  const dragging = !!draft;
  const valid = !draft || fits(s, draft, active);
  // Copy just the selected display pixels for the gesture. No render job runs
  // on pointer movement. Native PDF data remains the only export source.
  useLayoutEffect(() => {
    const el = ghost.current;
    const source = paper.current?.querySelector('canvas');
    if (!el || !source || !item || !source.width) return;
    const k = source.width / s.width,
      h = source.height / s.height;
    el.width = Math.max(1, Math.round(item.width * k));
    el.height = Math.max(1, Math.round(item.height * h));
    el.getContext('2d')!.drawImage(
      source,
      item.x * k,
      item.y * h,
      item.width * k,
      item.height * h,
      0,
      0,
      el.width,
      el.height,
    );
  }, [item, s, dragging]);
  function local(e: PointerEvent) {
    const b = stage.current!.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || pointers.current.size === 2 || (!e.isPrimary && !pointers.current.size)) return;
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-region]');
    if (!target && (e.target as HTMLElement).closest('button')) return;
    const node = e.currentTarget;
    node.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, local(e));
    warn('');
    const [a, b] = pointers.current.values();
    const index = target ? Number(target.dataset.region) : undefined;
    if (b) show(undefined);
    else if (edit && index !== undefined && (e.pointerType !== 'touch' || zoom === 1)) edit.select(index);
    gesture.current = {
      zoom,
      index,
      // On magnified paper a swipe pans, even over the selected region.
      // Hold then drag to move it. Resize handles always respond immediately.
      dragAfter:
        e.pointerType === 'touch' && zoom > 1 && !target?.dataset.corner ? e.timeStamp + 350 : undefined,
      scroll: { x: node.scrollLeft, y: node.scrollTop },
      corner: target?.dataset.corner ?? '',
      start: middle(a, b),
      distance: b ? Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) : undefined,
    };
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, local(e));
    const [a, b] = pointers.current.values();
    const pt = middle(a, b);
    const dx = pt.x - g.start.x,
      dy = pt.y - g.start.y;
    if (b && g.distance) {
      scale(clamp((g.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / g.distance, 1, 6), pt, g);
      return;
    }
    if (!g.moving && Math.hypot(dx, dy) < 4) return;
    if (!g.moving && g.dragAfter !== undefined && e.timeStamp < g.dragAfter) g.index = undefined;
    g.moving = true;
    if (edit && g.index === active && item) {
      const k = s.width / paper.current!.getBoundingClientRect().width;
      g.next = dragItem(s, active, dx * k, dy * k, g.corner, e.altKey ? 0 : k * 5);
      show(g.next);
    } else e.currentTarget.scrollTo(g.scroll.x - dx, g.scroll.y - dy);
  }
  function end(e: PointerEvent) {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    if (g.distance) {
      // Continue a pinch with one finger without selecting or moving artwork.
      pointers.current.delete(e.pointerId);
      const [start] = pointers.current.values();
      const node = stage.current!;
      gesture.current = {
        zoom,
        start,
        moving: true,
        corner: '',
        scroll: { x: node.scrollLeft, y: node.scrollTop },
      };
      return;
    }
    if (edit) {
      if (g.next && g.index !== undefined) {
        if (fits(s, g.next, g.index)) edit.change(g.index, g.next);
        else warn('No room here. Try Swap or resize the region.');
      } else if (!g.moving) edit.select(g.index ?? -1);
    }
    cancel();
  }
  function keys(e: KeyboardEvent, i: number, corner = '') {
    if (!edit) return;
    const n = e.shiftKey ? 10 : 1;
    const dx = e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0;
    const dy = e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    const next = dragItem(s, i, dx, dy, corner, 0);
    if (fits(s, next, i)) {
      edit.change(i, next);
      warn('');
    } else warn('No room here. Try Swap or resize the region.');
  }
  return (
    <>
      <div
        className="cp-stage desk-stage"
        tabIndex={0}
        aria-label={edit ? 'Editable sheet' : 'Generated PDF'}
        ref={stage}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={cancel}
        onLostPointerCapture={(e) => {
          if (pointers.current.has(e.pointerId)) cancel();
        }}
      >
        <div style={{ width: zoom * 100 + '%', height: zoom * 100 + '%' }}>
          <div
            ref={paper}
            className="cp-paper"
            style={{
              width: 'min(100%, ' + (100 * s.width) / s.height + 'cqh)',
              aspectRatio: String(s.width / s.height),
            }}
            onDragOver={(e) => {
              if (edit && e.dataTransfer.types.includes('application/x-intab-region')) e.preventDefault();
            }}
            onDrop={(e) => {
              const id = e.dataTransfer.getData('application/x-intab-region');
              if (edit && id) {
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                edit.drop(id, {
                  x: ((e.clientX - r.left) * s.width) / r.width,
                  y: ((e.clientY - r.top) * s.height) / r.height,
                });
              }
            }}
          >
            <PaperCanvas
              onPreparationChange={onPreparationChange}
              pdf={pdf}
              pages={pages}
              sheet={s}
              previewPage={previewPage}
            />
            {draft && item && (
              <>
                <div className="desk-cover" style={frame(item, s)} />
                <div className="desk-ghost" style={frame(draft, s)}>
                  <canvas ref={ghost} />
                </div>
              </>
            )}
            {edit &&
              s.items.map((a, i) => (
                <button
                  key={a.piece.instance ?? i}
                  data-region={i}
                  aria-label={'Select region ' + (i + 1) + ' · ' + a.piece.label}
                  aria-pressed={active === i}
                  data-invalid={!valid}
                  style={frame(i === active && draft ? draft : a, s)}
                  onClick={(e) => {
                    if (!e.detail) edit.select(i);
                  }}
                  onKeyDown={(e) => keys(e, i)}
                />
              ))}
            {edit &&
              item &&
              (['nw', 'ne', 'sw', 'se'] as const).map((c) => {
                const a = draft ?? item;
                return (
                  <button
                    key={c}
                    data-region={active}
                    data-corner={c}
                    aria-label={'Resize region ' + c}
                    title="Resize · drag or use arrow keys"
                    style={{
                      left: ((a.x + (c.includes('w') ? 0 : a.width)) / s.width) * 100 + '%',
                      top: ((a.y + (c.includes('n') ? 0 : a.height)) / s.height) * 100 + '%',
                      cursor: c + '-resize',
                    }}
                    onKeyDown={(e) => keys(e, active, c)}
                  />
                );
              })}
            {!draft && edit?.invite}
          </div>
        </div>
      </div>
      {(!valid || notice) && (
        <div className="desk-warning" role="status">
          {!valid ? 'Overlaps another region. Release to cancel.' : notice}
        </div>
      )}
      <div className="desk-bar desk-foot">
        {children}
        <span className="crop-space" />
        <Action label="Zoom out" disabled={zoom <= 1} run={() => scale(Math.max(1, zoom / 1.25))}>
          <Minus size={16} />
        </Action>
        <Action label="Fit page" run={() => scale(1)}>
          <Maximize size={15} />
          <span className="desk-wide">{zoom === 1 ? 'Fit page' : Math.round(zoom * 100) + '%'}</span>
        </Action>
        <Action label="Zoom in" disabled={zoom >= 6} run={() => scale(Math.min(6, zoom * 1.25))}>
          <Plus size={16} />
        </Action>
      </div>
    </>
  );
}
