// Electron exposes touchpad pinches as Ctrl + precise pixel wheel events.
import { useLayoutEffect, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { PdfDocument } from './renderPage';

interface WheelZoomOptions {
  doc: PdfDocument | null;
  scrollRootRef: RefObject<HTMLElement | null>;
  pagesWrapperRef: RefObject<HTMLDivElement | null>;
  effectiveScale: number;
  setZoom: (zoom: number) => void;
  singlePageRoot?: RefObject<HTMLElement | null>;
  setIsFitToWidth?: (fit: boolean) => void;
}

function captureAnchor(wrap: HTMLElement, event: Pick<WheelEvent, 'clientX' | 'clientY' | 'target'>) {
  const page = event.target instanceof Element ? event.target.closest('.pg-item') : null;
  const target = page ?? wrap;
  const bounds = target.getBoundingClientRect();
  const origin = wrap.getBoundingClientRect();
  const { clientX, clientY } = event;
  return {
    target,
    clientX,
    clientY,
    x: (clientX - bounds.left) / bounds.width,
    y: (clientY - bounds.top) / bounds.height,
    origin: `${clientX - origin.left}px ${clientY - origin.top}px`,
  };
}

export function useViewerWheelZoom({
  doc, scrollRootRef, pagesWrapperRef, effectiveScale, setZoom, setIsFitToWidth, singlePageRoot,
}: WheelZoomOptions) {
  useLayoutEffect(() => {
    const root = scrollRootRef.current;
    const wrap = pagesWrapperRef.current;
    if (!doc || !root || !wrap) return;

    // The Editor owns pinch gestures throughout its workspace. Only gestures
    // over the viewport transform the paper. The Viewer keeps its scroll root.
    const surface = singlePageRoot?.current ?? root;
    let anchor: ReturnType<typeof captureAnchor> | null = null;
    let pinch: { distance: number; dx: number; dy: number } | null = null;
    let scale = effectiveScale;
    let frame = 0;
    let quietFrames = 0;

    const clearPreview = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      pinch = null;
      if (!anchor) return;
      wrap.style.transform = '';
      wrap.style.transformOrigin = '';
      anchor = null;
      scale = effectiveScale;
    };

    const commit = () => {
      const point = anchor;
      const movement = pinch;
      const zoom = Math.round(scale * 100);
      clearPreview();
      if (!point) return;
      const changed = zoom !== Math.round(effectiveScale * 100);
      if (!changed && !movement) return;

      // Replace the preview and restore the page point in the same paint. Page
      // gaps, margins and centered mixed-size pages don't scale with the PDF.
      if (changed) flushSync(() => {
        setIsFitToWidth?.(false);
        setZoom(zoom);
      });
      if (!root.contains(point.target)) return;
      const rect = point.target.getBoundingClientRect();
      root.scrollBy({
        left: rect.left + point.x * rect.width - point.clientX - (movement?.dx ?? 0),
        top: rect.top + point.y * rect.height - point.clientY - (movement?.dy ?? 0),
        behavior: 'instant',
      });
    };

    // Wheel has no portable gesture-end event. Preview on the next frame, then
    // request PDF.js rasterization once the input stream has gone quiet.
    const paint = () => {
      if (++quietFrames > 3) {
        commit();
        return;
      }
      if (quietFrames === 1) wrap.style.transform = `scale(${scale / effectiveScale})`;
      frame = requestAnimationFrame(paint);
    };

    const onWheel = (event: WheelEvent) => {
      if (singlePageRoot && event.ctrlKey && (pinch || !root.contains(event.target as Node))) {
        if (event.cancelable) event.preventDefault();
        return;
      }
      if (pinch) return;
      if (!event.ctrlKey || (!singlePageRoot && event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) ||
          event.defaultPrevented || event.altKey || event.metaKey || event.shiftKey) {
        if (anchor) commit();
        return;
      }
      if (!event.deltaY || !Number.isFinite(event.deltaY)) return;
      if (event.cancelable) event.preventDefault();
      if (singlePageRoot) {
        event.stopPropagation();
        // Never change the coordinate system mid-stroke or mid-transform.
        if (event.buttons) return;
      }
      // Fit Width may already exceed the manual bounds. Never reverse direction.
      if ((scale >= 4 && event.deltaY < 0) || (scale <= 0.25 && event.deltaY > 0)) return;
      if (!anchor) {
        anchor = captureAnchor(wrap, event);
        wrap.style.transformOrigin = anchor.origin;
      }
      // Invert Chromium's logarithmic pinch-to-wheel mapping, preserving fractions.
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? root.clientHeight : 1;
      scale = Math.max(0.25, Math.min(4, scale * Math.exp(-event.deltaY * unit / 100)));
      quietFrames = 0;
      if (!frame) frame = requestAnimationFrame(paint);
    };

    // The multi-page Viewer has its own page-gap handling. A single page can
    // share the exact same preview and point restoration as a trackpad.
    const distance = (a: Touch, b: Touch) => Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
    const touchStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      if (event.cancelable) event.preventDefault();
      const [a, b] = event.touches;
      if (!root.contains(a.target as Node) && !root.contains(b.target as Node)) return;
      const initial = distance(a, b);
      if (initial < 15) return;
      clearPreview();
      anchor = captureAnchor(wrap, {
        target: wrap, clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2,
      });
      wrap.style.transformOrigin = anchor.origin;
      pinch = { distance: initial, dx: 0, dy: 0 };
    };
    const touchMove = (event: TouchEvent) => {
      if (!pinch || !anchor) return;
      if (event.cancelable) event.preventDefault();
      if (event.touches.length !== 2) return;
      const [a, b] = event.touches;
      const ratio = distance(a, b) / pinch.distance;
      scale = Math.max(Math.min(0.25, effectiveScale), Math.min(4, effectiveScale * ratio));
      pinch.dx = (a.clientX + b.clientX) / 2 - anchor.clientX;
      pinch.dy = (a.clientY + b.clientY) / 2 - anchor.clientY;
      wrap.style.transform = `translate(${pinch.dx}px,${pinch.dy}px) scale(${scale / effectiveScale})`;
    };
    const touchEnd = (event: TouchEvent) => {
      if (pinch && event.touches.length < 2) commit();
    };
    if (singlePageRoot) {
      surface.addEventListener('touchstart', touchStart, { passive: false });
      surface.addEventListener('touchmove', touchMove, { passive: false });
      surface.addEventListener('touchend', touchEnd);
      surface.addEventListener('touchcancel', clearPreview);
    }
    surface.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('pointerdown', commit, true);
    window.addEventListener('keydown', commit, true);
    window.addEventListener('blur', commit);
    return () => {
      clearPreview();
      surface.removeEventListener('wheel', onWheel);
      surface.removeEventListener('touchstart', touchStart);
      surface.removeEventListener('touchmove', touchMove);
      surface.removeEventListener('touchend', touchEnd);
      surface.removeEventListener('touchcancel', clearPreview);
      window.removeEventListener('pointerdown', commit, true);
      window.removeEventListener('keydown', commit, true);
      window.removeEventListener('blur', commit);
    };
  }, [doc, scrollRootRef, pagesWrapperRef, effectiveScale, setZoom, setIsFitToWidth, singlePageRoot]);
}
