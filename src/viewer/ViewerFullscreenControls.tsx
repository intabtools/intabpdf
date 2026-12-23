// Floating pill controls for distraction-free and fullscreen reading modes.
import type { CSSProperties, Dispatch, FocusEvent, PointerEvent, ReactNode, RefObject, SetStateAction } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Minimize2,
  Minus,
  Plus,
  Search,
} from 'lucide-react';
import ThumbnailPanelIcon from './ThumbnailPanelIcon';

interface ViewerFullscreenControlsProps {
  controlsVisible: boolean;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onFocus: () => void;
  onBlur: (e: FocusEvent<HTMLDivElement>) => void;
  onExitFullscreen: () => void;
  isSearchOpen: boolean;
  onToggleSearch: () => void;
  showThumbnails: boolean;
  usesThumbnailDrawer?: boolean;
  mobileThumbnailsOpen: boolean;
  setShowThumbnails: Dispatch<SetStateAction<boolean>>;
  setMobileThumbnailsOpen: Dispatch<SetStateAction<boolean>>;
  currentPage: number;
  numPages: number;
  onJumpToPage: (page: number) => void;
  isEditingPage: boolean;
  setIsEditingPage: (editing: boolean) => void;
  pageInputRef: RefObject<HTMLInputElement | null>;
  pageInputValue: string;
  setPageInputValue: (value: string) => void;
  onPageJumpSubmit: () => void;
  onStartPageEdit: () => void;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  isFitToWidth: boolean;
  fitScale: number;
  onToggleFitOrZoom: () => void;
}

export default function ViewerFullscreenControls({
  controlsVisible,
  onPointerEnter,
  onPointerLeave,
  onFocus,
  onBlur,
  onExitFullscreen,
  isSearchOpen,
  onToggleSearch,
  showThumbnails,
  usesThumbnailDrawer = false,
  mobileThumbnailsOpen,
  setShowThumbnails,
  setMobileThumbnailsOpen,
  currentPage,
  numPages,
  onJumpToPage,
  isEditingPage,
  setIsEditingPage,
  pageInputRef,
  pageInputValue,
  setPageInputValue,
  onPageJumpSubmit,
  onStartPageEdit,
  zoom,
  onZoomIn,
  onZoomOut,
  isFitToWidth,
  fitScale,
  onToggleFitOrZoom,
}: ViewerFullscreenControlsProps): ReactNode {
  // Android WebView can synthesize mouse hover at the last control position
  // as the pills reappear, even though the touch ended on the document.
  const ignoreHover = (event: PointerEvent) =>
    event.pointerType === 'mouse' && window.matchMedia('(pointer: coarse) and (max-width: 959.98px)').matches;
  const enter = (event: PointerEvent) => { if (!ignoreHover(event)) onPointerEnter(); };
  const leave = (event: PointerEvent) => { if (!ignoreHover(event)) onPointerLeave(); };
  const pageDigits = Math.max(2, String(numPages).length);
  const parsedInput = parseInt(pageInputValue.trim(), 10);
  const isInvalidInput =
    pageInputValue.trim().length > 0 &&
    (isNaN(parsedInput) || parsedInput < 1 || parsedInput > numPages);

  return (
    <>
      {/* Top-Left: Exit Fullscreen */}
      <div
        className={`viewer-pill viewer-pill-tl ${controlsVisible ? 'visible' : 'hidden'}`}
        onPointerEnter={enter}
        onPointerLeave={leave}
        onFocus={onFocus}
        onBlur={onBlur}
      >
        <button
          type="button"
          className="viewer-pill-btn"
          onClick={onExitFullscreen}
          aria-label="Exit full screen (Esc or F)"
          title="Exit full screen (Esc or F)"
        >
          <Minimize2 size={15} strokeWidth={1.8} />
          <span className="viewer-pill-label">Exit</span>
        </button>
      </div>

      {/* Top-Right: Search and Thumbnails */}
      <div
        className={`viewer-pill viewer-pill-tr ${controlsVisible ? 'visible' : 'hidden'}`}
        onPointerEnter={enter}
        onPointerLeave={leave}
        onFocus={onFocus}
        onBlur={onBlur}
      >
        <button
          type="button"
          className={`viewer-pill-btn ${isSearchOpen ? 'active' : ''}`}
          onClick={onToggleSearch}
          aria-label="Find text in document (Ctrl+F)"
          title="Find text in document (Ctrl+F)"
        >
          <Search size={15} strokeWidth={1.8} />
        </button>
        <button
          type="button"
          className={`viewer-pill-btn ${showThumbnails || mobileThumbnailsOpen ? 'active' : ''}`}
          onClick={() => {
            if (usesThumbnailDrawer) {
              setMobileThumbnailsOpen((prev) => !prev);
            } else {
              setShowThumbnails((prev) => !prev);
            }
          }}
          aria-expanded={showThumbnails || mobileThumbnailsOpen}
          aria-label="Toggle thumbnails"
          title="Toggle thumbnails"
        >
          <ThumbnailPanelIcon size={15} right={usesThumbnailDrawer} />
        </button>
      </div>

      {/* Bottom-Center: Page Navigation */}
      <div
        className={`viewer-pill viewer-pill-bc ${controlsVisible ? 'visible' : 'hidden'}`}
        onPointerEnter={enter}
        onPointerLeave={leave}
        onFocus={onFocus}
        onBlur={onBlur}
        role="navigation"
        aria-label="Page navigation"
      >
        <button
          type="button"
          className="viewer-pill-btn"
          onClick={() => onJumpToPage(currentPage - 1)}
          disabled={currentPage <= 1}
          aria-label="Previous page"
          title="Previous page"
        >
          <ChevronLeft size={15} strokeWidth={1.8} />
        </button>
        {isEditingPage ? (
          <form
            className="vtb-page-form"
            onSubmit={(e) => {
              e.preventDefault();
              onPageJumpSubmit();
            }}
          >
            <input
              ref={pageInputRef}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={pageInputValue}
              onChange={(e) => setPageInputValue(e.target.value.replace(/[^0-9]/g, ''))}
              className="vtb-page-input"
              style={{ '--vtb-page-digits': pageDigits } as CSSProperties}
              aria-label={`Jump to page number (1 to ${numPages})`}
              aria-invalid={isInvalidInput || undefined}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setIsEditingPage(false);
                }
              }}
              onBlur={onPageJumpSubmit}
            />
            <span className="vtb-page-total">/ {numPages}</span>
          </form>
        ) : (
          <button
            type="button"
            className="viewer-pill-badge"
            onClick={onStartPageEdit}
            aria-label={`Page ${currentPage} of ${numPages}. Click to enter page number`}
            title="Click to enter page number"
          >
            <span>{currentPage}<span className="viewer-counter-total"> / {numPages}</span></span>
          </button>
        )}
        <button
          type="button"
          className="viewer-pill-btn"
          onClick={() => onJumpToPage(currentPage + 1)}
          disabled={currentPage >= numPages}
          aria-label="Next page"
          title="Next page"
        >
          <ChevronRight size={15} strokeWidth={1.8} />
        </button>
      </div>

      {/* Bottom-Right: Zoom Controls */}
      <div
        className={`viewer-pill viewer-pill-br ${controlsVisible ? 'visible' : 'hidden'}`}
        onPointerEnter={enter}
        onPointerLeave={leave}
        onFocus={onFocus}
        onBlur={onBlur}
        role="group"
        aria-label="Zoom controls"
      >
        <button
          type="button"
          className="viewer-pill-btn"
          onClick={onZoomOut}
          disabled={isFitToWidth ? Math.round(fitScale * 100) <= 25 : zoom <= 25}
          aria-label="Zoom out"
          title="Zoom out"
        >
          <Minus size={15} strokeWidth={1.8} />
        </button>
        <button
          type="button"
          className={`viewer-pill-badge ${isFitToWidth ? 'is-fit' : ''}`}
          onClick={onToggleFitOrZoom}
          aria-label={
            isFitToWidth
              ? `Fit to width (${Math.round(fitScale * 100)}%) active. Click to zoom 100%`
              : `Current zoom ${zoom}%. Click to fit to width`
          }
          title={
            isFitToWidth
              ? `Fit to width (${Math.round(fitScale * 100)}%) - click for 100%`
              : `Zoom level: ${zoom}% - click to fit to width`
          }
        >
          {isFitToWidth ? (
            <span><span className="zoom-label-full">Fit (</span>{Math.round(fitScale * 100)}%<span className="zoom-label-full">)</span></span>
          ) : `${zoom}%`}
        </button>
        <button
          type="button"
          className="viewer-pill-btn"
          onClick={onZoomIn}
          disabled={isFitToWidth ? Math.round(fitScale * 100) >= 400 : zoom >= 400}
          aria-label="Zoom in"
          title="Zoom in"
        >
          <Plus size={15} strokeWidth={1.8} />
        </button>
      </div>
    </>
  );
}
