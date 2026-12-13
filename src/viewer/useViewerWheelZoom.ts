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
  setIsFitToWidth: (fit: boolean) => void;
}

function captureAnchor(wrap: HTMLElement, event: WheelEvent) {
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
  doc, scrollRootRef, pagesWrapperRef, effectiveScale, setZoom, setIsFitToWidth,
}: WheelZoomOptions) {
  useLayoutEffect(() => {
    const root = scrollRootRef.current;
    const wrap = pagesWrapperRef.current;
    if (!doc || !root || !wrap) return;

    let anchor: ReturnType<typeof captureAnchor> | null = null;
    let scale = effectiveScale;
    let frame = 0;
    let quietFrames = 0;

    const clearPreview = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!anchor) return;
      wrap.style.transform = '';
      wrap.style.transformOrigin = '';
      anchor = null;
      scale = effectiveScale;
    };

    const commit = () => {
      const point = anchor;
      const zoom = Math.round(scale * 100);
      clearPreview();
      if (!point || zoom === Math.round(effectiveScale * 100)) return;

      // Replace the preview and restore the page point in the same paint. Page
      // gaps, margins and centered mixed-size pages don't scale with the PDF.
      flushSync(() => {
        setIsFitToWidth(false);
        setZoom(zoom);
      });
      if (!root.contains(point.target)) return;
      const rect = point.target.getBoundingClientRect();
      root.scrollBy({
        left: rect.left + point.x * rect.width - point.clientX,
        top: rect.top + point.y * rect.height - point.clientY,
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
      if (!event.ctrlKey || event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
          event.defaultPrevented || event.altKey || event.metaKey || event.shiftKey) {
        if (anchor) commit();
        return;
      }
      if (!event.deltaY || !Number.isFinite(event.deltaY)) return;
      if (event.cancelable) event.preventDefault();
      // Fit Width may already exceed the manual bounds. Never reverse direction.
      if ((scale >= 4 && event.deltaY < 0) || (scale <= 0.25 && event.deltaY > 0)) return;
      if (!anchor) {
        anchor = captureAnchor(wrap, event);
        wrap.style.transformOrigin = anchor.origin;
      }
      // Invert Chromium's logarithmic pinch-to-wheel mapping, preserving fractions.
      scale = Math.max(0.25, Math.min(4, scale * Math.exp(-event.deltaY / 100)));
      quietFrames = 0;
      if (!frame) frame = requestAnimationFrame(paint);
    };

    root.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('pointerdown', commit, true);
    window.addEventListener('keydown', commit, true);
    window.addEventListener('blur', commit);
    return () => {
      clearPreview();
      root.removeEventListener('wheel', onWheel);
      window.removeEventListener('pointerdown', commit, true);
      window.removeEventListener('keydown', commit, true);
      window.removeEventListener('blur', commit);
    };
  }, [doc, scrollRootRef, pagesWrapperRef, effectiveScale, setZoom, setIsFitToWidth]);
}
