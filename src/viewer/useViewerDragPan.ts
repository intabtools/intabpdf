// Custom hook adding smooth mouse/pointer drag-to-pan on the PDF viewer scroll container when overflowing.
import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

const DRAG_THRESHOLD_PX = 4;

export function canScrollContainerPan(
  scrollWidth: number,
  clientWidth: number,
  scrollHeight: number,
  clientHeight: number,
): boolean {
  return scrollWidth > clientWidth + 1 || scrollHeight > clientHeight + 1;
}

export function isPanBlockedTarget(
  target: EventTarget | null,
  allowCopying: boolean,
): boolean {
  const el =
    typeof Element !== 'undefined'
      ? target instanceof Element
        ? target
        : null
      : target && typeof (target as Element).closest === 'function'
      ? (target as Element)
      : null;
  if (!el) return true;

  if (
    el.closest(
      'a, button, input, textarea, select, [role="button"], .annotationLayer a, .viewer-selection-menu, .viewer-pill, .viewer-search-bar',
    )
  ) {
    return true;
  }

  if (allowCopying) {
    const textSpan = el.closest('.textLayer span, .textLayer br');
    if (textSpan && textSpan.getAttribute('role') !== 'img') {
      return true;
    }
  }

  return false;
}

export interface UseViewerDragPanOptions {
  scrollRootRef: RefObject<HTMLElement | null>;
  pagesWrapperRef: RefObject<HTMLDivElement | null>;
  enabled: boolean;
  allowCopying: boolean;
  scale: number;
  numPages: number;
}

export interface UseViewerDragPanResult {
  canPan: boolean;
  isPanning: boolean;
}

export function useViewerDragPan({
  scrollRootRef,
  pagesWrapperRef,
  enabled,
  allowCopying,
  scale,
  numPages,
}: UseViewerDragPanOptions): UseViewerDragPanResult {
  const [canPan, setCanPan] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

  const allowCopyingRef = useRef(allowCopying);
  useEffect(() => {
    allowCopyingRef.current = allowCopying;
  }, [allowCopying]);

  const dragStateRef = useRef<{
    active: boolean;
    panning: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
  }>({
    active: false,
    panning: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    startScrollLeft: 0,
    startScrollTop: 0,
  });

  // Track whether the rendered PDF overflows its scroll viewport
  useEffect(() => {
    const root = scrollRootRef.current;
    if (!enabled || !root) {
      const raf = requestAnimationFrame(() => {
        setCanPan(false);
        setIsPanning(false);
      });
      return () => cancelAnimationFrame(raf);
    }

    const measureOverflow = () => {
      const current = scrollRootRef.current;
      if (!current) return;
      const next = canScrollContainerPan(
        current.scrollWidth,
        current.clientWidth,
        current.scrollHeight,
        current.clientHeight,
      );
      setCanPan((prev) => (prev === next ? prev : next));
    };

    const rafId = requestAnimationFrame(measureOverflow);
    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => measureOverflow())
        : null;
    observer?.observe(root);
    if (pagesWrapperRef.current) {
      observer?.observe(pagesWrapperRef.current);
    }
    window.addEventListener('resize', measureOverflow);

    return () => {
      cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener('resize', measureOverflow);
    };
  }, [enabled, scrollRootRef, pagesWrapperRef, scale, numPages]);

  // Attach desktop/mouse pointer drag-to-pan handlers directly to the viewer scroll viewport
  useEffect(() => {
    const root = scrollRootRef.current;
    if (!enabled || !root) return;

    const finishDrag = () => {
      const st = dragStateRef.current;
      if (!st.active) return;
      const pid = st.pointerId;
      st.active = false;
      const wasPanning = st.panning;
      st.panning = false;
      st.pointerId = -1;

      if (wasPanning) {
        setIsPanning(false);
      }

      if (pid >= 0 && typeof root.hasPointerCapture === 'function') {
        try {
          if (root.hasPointerCapture(pid)) {
            root.releasePointerCapture(pid);
          }
        } catch {
          // Ignore environments without active pointer capture
        }
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      if (e.button !== 0) return;
      if (
        !canScrollContainerPan(
          root.scrollWidth,
          root.clientWidth,
          root.scrollHeight,
          root.clientHeight,
        )
      ) {
        return;
      }
      if (isPanBlockedTarget(e.target, allowCopyingRef.current)) {
        return;
      }

      dragStateRef.current = {
        active: true,
        panning: false,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startScrollLeft: root.scrollLeft,
        startScrollTop: root.scrollTop,
      };
    };

    const handlePointerMove = (e: PointerEvent) => {
      const st = dragStateRef.current;
      if (!st.active || e.pointerId !== st.pointerId) return;

      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;

      if (!st.panning) {
        if (dx * dx + dy * dy < DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) {
          return;
        }
        st.panning = true;
        setIsPanning(true);
        try {
          window.getSelection()?.removeAllRanges();
        } catch {
          // Ignore selection cleanup error
        }
        if (typeof root.setPointerCapture === 'function') {
          try {
            root.setPointerCapture(e.pointerId);
          } catch {
            // Ignore synthetic test environments where pointerId is not active
          }
        }
      }

      root.scrollLeft = st.startScrollLeft - dx;
      root.scrollTop = st.startScrollTop - dy;
    };

    const handlePointerUpOrCancel = (e: PointerEvent) => {
      const st = dragStateRef.current;
      if (!st.active || e.pointerId !== st.pointerId) return;
      finishDrag();
    };

    root.addEventListener('pointerdown', handlePointerDown);
    root.addEventListener('lostpointercapture', finishDrag);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUpOrCancel);
    window.addEventListener('pointercancel', handlePointerUpOrCancel);
    window.addEventListener('blur', finishDrag);

    return () => {
      finishDrag();
      root.removeEventListener('pointerdown', handlePointerDown);
      root.removeEventListener('lostpointercapture', finishDrag);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUpOrCancel);
      window.removeEventListener('pointercancel', handlePointerUpOrCancel);
      window.removeEventListener('blur', finishDrag);
    };
  }, [enabled, scrollRootRef]);

  return { canPan, isPanning };
}
