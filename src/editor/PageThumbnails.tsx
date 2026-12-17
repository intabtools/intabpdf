import { useEffect, useRef, useState } from 'react';
import type { Geometry } from '../core/editor/scene';
import { drawPageOnCanvas, type PdfDocument } from '../viewer/renderPage';

interface ThumbnailItemProps {
  pdf: PdfDocument;
  pageIndex: number;
  geometry: Geometry;
  isActive: boolean;
  disabled: boolean;
  editCount: number;
  scrollRoot: HTMLElement | null;
  onSelect: (index: number) => void;
}

const THUMB_WIDTH = 96;

function ThumbnailItem({
  pdf,
  pageIndex,
  geometry,
  isActive,
  disabled,
  editCount,
  scrollRoot,
  onSelect,
}: ThumbnailItemProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);

  const aspect = geometry.height / geometry.width;
  const thumbHeight = Math.max(40, Math.min(180, Math.round(THUMB_WIDTH * aspect)));
  const thumbScale = THUMB_WIDTH / geometry.width;

  useEffect(() => {
    const el = buttonRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { root: scrollRoot, rootMargin: '160px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [scrollRoot]);

  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, [visible]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!visible || !canvas) return;
    const job = drawPageOnCanvas(pdf, pageIndex + 1, canvas, thumbScale);
    job.promise.catch(() => {
      // Thumbnail cancellation/errors are non-fatal
    });
    return () => {
      job.cancel();
    };
  }, [pdf, pageIndex, thumbScale, visible]);

  return (
    <button
      ref={buttonRef}
      type="button"
      className={`ed-thumb ${isActive ? 'is-active' : ''}`}
      disabled={disabled}
      aria-current={isActive ? 'page' : undefined}
      title={
        editCount > 0
          ? `${editCount} editable ${editCount === 1 ? 'object' : 'objects'} on page ${pageIndex + 1}`
          : `Page ${pageIndex + 1}`
      }
      aria-label={`Page ${pageIndex + 1}${editCount > 0 ? ` (${editCount} edited)` : ''}`}
      onClick={() => onSelect(pageIndex)}
    >
      <span
        className="ed-thumb-frame"
        style={{ width: `${THUMB_WIDTH}px`, height: `${thumbHeight}px` }}
      >
        {visible ? (
          <canvas ref={canvasRef} />
        ) : (
          <span className="ed-thumb-placeholder">{pageIndex + 1}</span>
        )}
        {editCount > 0 && <span className="ed-thumb-count">{editCount}</span>}
      </span>
      <span className="ed-thumb-num">{pageIndex + 1}</span>
    </button>
  );
}

interface PageThumbnailsProps {
  pdf: PdfDocument;
  pages: Geometry[];
  activePage: number;
  editCounts: Map<number, number>;
  busy: boolean;
  onSelectPage: (index: number) => void;
}

export default function PageThumbnails({
  pdf,
  pages,
  activePage,
  editCounts,
  busy,
  onSelectPage,
}: PageThumbnailsProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollRoot, setScrollRoot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setScrollRoot(listRef.current);
  }, []);

  return (
    <div ref={listRef} className="ed-thumb-list" role="list" aria-label="Page thumbnails">
      {pages.map((g, index) => (
        <div key={index} role="listitem">
          <ThumbnailItem
            pdf={pdf}
            pageIndex={index}
            geometry={g}
            isActive={index === activePage}
            disabled={busy}
            editCount={editCounts.get(index) ?? 0}
            scrollRoot={scrollRoot}
            onSelect={onSelectPage}
          />
        </div>
      ))}
    </div>
  );
}
