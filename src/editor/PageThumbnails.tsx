import { useEffect, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import type { Geometry } from '../core/editor/scene';
import { drawPageOnCanvas, type PdfDocument } from '../viewer/renderPage';

interface ThumbnailItemProps {
  pdf: PdfDocument;
  pageIndex: number;
  geometry: Geometry;
  isActive: boolean;
  disabled: boolean;
  locked: boolean;
  isEditedPage: boolean;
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
  locked,
  isEditedPage,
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
    if (!visible || !canvas) return;
    const job = drawPageOnCanvas(pdf, pageIndex + 1, canvas, thumbScale);
    job.promise.catch(() => {
      // Thumbnail cancellation/errors are non-fatal
    });
    return () => {
      job.cancel();
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [pdf, pageIndex, thumbScale, visible]);

  const unavailable = locked && !isActive;

  return (
    <button
      ref={buttonRef}
      type="button"
      className={`ed-thumb ${isActive ? 'is-active' : ''}`}
      disabled={disabled && !isActive}
      aria-current={isActive ? 'page' : undefined}
      title={
        isEditedPage
          ? 'Edits are locked to this page (one page per session)'
          : unavailable
            ? 'Only one page can be edited per session. Delete all rectangles on the current page to switch pages.'
            : undefined
      }
      aria-label={`Page ${pageIndex + 1}${
        isEditedPage
          ? ' (active edited page; single-page editing)'
          : unavailable
            ? ' (unavailable while another page has edits)'
            : ''
      }`}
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
        {isEditedPage && (
          <span
            className="ed-thumb-badge"
            title="Edits are locked to this page (one page per session)"
          >
            <Lock size={11} aria-hidden="true" />
          </span>
        )}
      </span>
      <span className="ed-thumb-num">{pageIndex + 1}</span>
    </button>
  );
}

interface PageThumbnailsProps {
  pdf: PdfDocument;
  pages: Geometry[];
  activePage: number;
  locked: boolean;
  busy: boolean;
  onSelectPage: (index: number) => void;
}

export default function PageThumbnails({
  pdf,
  pages,
  activePage,
  locked,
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
      {locked && pages.length > 1 && (
        <p className="ed-thumb-lock-note" role="note">
          Editing is limited to one page at a time.
        </p>
      )}
      {pages.map((g, index) => (
        <div key={index} role="listitem">
          <ThumbnailItem
            pdf={pdf}
            pageIndex={index}
            geometry={g}
            isActive={index === activePage}
            disabled={locked || busy}
            locked={locked}
            isEditedPage={locked && index === activePage}
            scrollRoot={scrollRoot}
            onSelect={onSelectPage}
          />
        </div>
      ))}
    </div>
  );
}
