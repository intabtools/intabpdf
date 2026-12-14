// Hook managing scroll synchronization, viewport width measurement, and page jumping in the PDF viewer.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getPrefersReducedMotion } from '../hooks/useFloatingScrollVisibility';
import type { RefObject } from 'react';
import type { PageSize, PdfDocument } from './renderPage';

export interface UseViewerScrollSyncOptions {
  pdfDoc: PdfDocument | null;
  pageSizes?: PageSize[];
  cancelSearchReveal: () => void;
  currentPage: number;
  setCurrentPage: (page: number) => void;
  numPages: number;
  isFullscreen: boolean;
  showThumbnails: boolean;
  revealControlsTemporarily: (delayMs: number) => void;
  scrollRootRef: RefObject<HTMLElement | null>;
}

export interface UseViewerScrollSyncResult {
  cvsWidth: number;
  jumpToPage: (target: number) => void;
  handleScroll: () => void;
  isEditingPage: boolean;
  setIsEditingPage: (editing: boolean) => void;
  pageInputValue: string;
  setPageInputValue: (val: string) => void;
  pageInputRef: RefObject<HTMLInputElement | null>;
  handleStartPageEdit: () => void;
  handlePageJumpSubmit: () => void;
}

// Use the page containing the focal point. Comparing page centers can choose
// a shorter neighboring sheet even while the reader is inside a tall page.
export function getReadingPosition(root: HTMLElement) {
  const pages = root.querySelectorAll<HTMLElement>('.pg-item[data-page]');
  if (!pages.length) return null;
  // The transformed pages wrapper can be the offset parent. Measure both
  // rectangles in viewport coordinates so padding and page gaps stay fixed.
  const y = root.getBoundingClientRect().top + root.clientHeight / 2;
  let low = 0;
  let high = pages.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    const bottom = pages[mid].getBoundingClientRect().bottom;
    const gapCenter = (bottom + pages[mid + 1].getBoundingClientRect().top) / 2;
    if (y < gapCenter) high = mid;
    else low = mid + 1;
  }
  const page = pages[low];
  const rect = page.getBoundingClientRect();
  return rect.height ? { page, fraction: (y - rect.top) / rect.height } : null;
}

export function restoreReadingPosition(root: HTMLElement, anchor: ReturnType<typeof getReadingPosition>) {
  if (!anchor || !root.contains(anchor.page)) return;
  const rect = anchor.page.getBoundingClientRect();
  const y = root.getBoundingClientRect().top + root.clientHeight / 2;
  root.scrollTop += rect.top + rect.height * anchor.fraction - y;
}

export function useViewerScrollSync({
  pdfDoc,
  pageSizes,
  cancelSearchReveal,
  currentPage,
  setCurrentPage,
  numPages,
  isFullscreen,
  showThumbnails,
  revealControlsTemporarily,
  scrollRootRef,
}: UseViewerScrollSyncOptions): UseViewerScrollSyncResult {
  const [{ width: cvsWidth, height: cvsHeight }, setViewport] = useState({ width: 0, height: 0 });
  const [isEditingPage, setIsEditingPage] = useState(false);
  const [pageInputValue, setPageInputValue] = useState('');

  const pageInputRef = useRef<HTMLInputElement>(null);
  const scrollRafRef = useRef<number | null>(null);
  const isProgrammaticScrollRef = useRef<number | null>(null);
  const programmaticScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readingPosition = useRef<ReturnType<typeof getReadingPosition>>(null);

  useLayoutEffect(() => {
    return () => {
      if (programmaticScrollTimerRef.current) clearTimeout(programmaticScrollTimerRef.current);
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
      isProgrammaticScrollRef.current = null;
      readingPosition.current = null;
    };
  }, [pdfDoc]);

  // Use the last measured reading point, before React changed the page dimensions.
  useLayoutEffect(() => {
    const root = scrollRootRef.current;
    if (root?.classList.contains('fit-mode')) restoreReadingPosition(root, readingPosition.current);
  }, [cvsWidth, cvsHeight, pageSizes, scrollRootRef]);

  useEffect(() => {
    if (isEditingPage) {
      pageInputRef.current?.focus();
      pageInputRef.current?.select();
    }
  }, [isEditingPage]);

  // Observe canvas viewport width for dynamic fit-to-width
  useEffect(() => {
    const root = scrollRootRef.current;
    if (!root) return;

    let rafId: number | null = null;
    const measure = () => {
      const currentRoot = scrollRootRef.current;
      if (!currentRoot) return;
      const style = window.getComputedStyle(currentRoot);
      const paddingLeft = parseFloat(style.paddingLeft) || 0;
      const paddingRight = parseFloat(style.paddingRight) || 0;
      const usable = Math.max(0, currentRoot.clientWidth - paddingLeft - paddingRight);
      if (usable > 0) {
        const height = currentRoot.clientHeight;
        setViewport((prev) => prev.width === usable && prev.height === height ? prev : { width: usable, height });
      }
    };

    measure();

    const observer = new ResizeObserver(() => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(measure);
    });

    observer.observe(root);
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
    };
  }, [scrollRootRef]);

  // Restore scroll position to currentPage on initial mount or document load
  const restoredDocRef = useRef<PdfDocument | null>(null);

  useLayoutEffect(() => {
    if (!pdfDoc) {
      restoredDocRef.current = null;
      return;
    }
    if (restoredDocRef.current === pdfDoc) return;
    if (currentPage > 1) {
      const root = scrollRootRef.current;
      const element = root?.querySelector<HTMLElement>(`[data-page="${currentPage}"]`);
      if (element && root) {
        root.scrollTop = Math.max(0, element.offsetTop - 18);
        restoredDocRef.current = pdfDoc;
      } else {
        const raf = requestAnimationFrame(() => {
          const r = scrollRootRef.current;
          const el = r?.querySelector<HTMLElement>(`[data-page="${currentPage}"]`);
          if (el && r) {
            r.scrollTop = Math.max(0, el.offsetTop - 18);
            restoredDocRef.current = pdfDoc;
          }
        });
        return () => cancelAnimationFrame(raf);
      }
    } else {
      // The scroll container survives replacement, even if a fast load never
      // paints the empty state between two PDFs.
      const root = scrollRootRef.current;
      if (root) {
        root.scrollTop = 0;
        root.scrollLeft = 0;
      }
      restoredDocRef.current = pdfDoc;
    }
  }, [pdfDoc, currentPage, scrollRootRef]);

  // Keep active thumbnail visible in thumbnails strip
  useEffect(() => {
    if (!showThumbnails || !pdfDoc) return;
    const activeThumb = document.querySelector<HTMLElement>('.tn.on');
    if (activeThumb) {
      activeThumb.scrollIntoView({ behavior: getPrefersReducedMotion() ? 'instant' : 'smooth', block: 'nearest' });
    }
  }, [currentPage, showThumbnails, pdfDoc]);

  const jumpToPage = useCallback(
    (target: number) => {
      const root = scrollRootRef.current;
      if (!root || !pdfDoc) return;
      const clamped = Math.max(1, Math.min(pdfDoc.numPages, target));
      const element = root.querySelector<HTMLElement>(`[data-page="${clamped}"]`);
      if (element) {
        cancelSearchReveal();
        if (programmaticScrollTimerRef.current) {
          clearTimeout(programmaticScrollTimerRef.current);
        }
        isProgrammaticScrollRef.current = clamped;
        programmaticScrollTimerRef.current = setTimeout(() => {
          isProgrammaticScrollRef.current = null;
        }, 400);

        const targetTop = Math.max(0, element.offsetTop - 18);
        root.scrollTop = targetTop;
        if (element.offsetWidth <= root.clientWidth + 2) {
          root.scrollLeft = 0;
        }
        setCurrentPage(clamped);
      }
    },
    [pdfDoc, scrollRootRef, setCurrentPage, cancelSearchReveal]
  );

  const handleScroll = useCallback(() => {
    if (isFullscreen) {
      revealControlsTemporarily(1800);
    }
    const root = scrollRootRef.current;
    if (!root || !pdfDoc) return;

    // Do not overwrite preserved page during initial scroll restoration
    if (restoredDocRef.current !== pdfDoc && currentPage > 1) return;

    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const currentRoot = scrollRootRef.current;
      if (!currentRoot) return;

      if (isProgrammaticScrollRef.current !== null) {
        const targetPage = isProgrammaticScrollRef.current;
        const targetEl = currentRoot.querySelector<HTMLElement>(`[data-page="${targetPage}"]`);
        if (targetEl) {
          const targetTop = Math.max(0, targetEl.offsetTop - 18);
          if (Math.abs(currentRoot.scrollTop - targetTop) <= 40) {
            isProgrammaticScrollRef.current = null;
          } else {
            return;
          }
        } else {
          isProgrammaticScrollRef.current = null;
        }
      }

      const anchor = getReadingPosition(currentRoot);
      readingPosition.current = currentRoot.scrollTop > 0 ? anchor : null;
      if (anchor) setCurrentPage(Number(anchor.page.dataset.page));
    });
  }, [isFullscreen, revealControlsTemporarily, pdfDoc, scrollRootRef, setCurrentPage, currentPage]);

  const handleStartPageEdit = useCallback(() => {
    setPageInputValue(String(currentPage));
    setIsEditingPage(true);
  }, [currentPage]);

  const handlePageJumpSubmit = useCallback(() => {
    const val = parseInt(pageInputValue.trim(), 10);
    if (!isNaN(val) && val >= 1 && val <= numPages) {
      jumpToPage(val);
    }
    setIsEditingPage(false);
  }, [pageInputValue, numPages, jumpToPage]);

  return {
    cvsWidth,
    jumpToPage,
    handleScroll,
    isEditingPage,
    setIsEditingPage,
    pageInputValue,
    setPageInputValue,
    pageInputRef,
    handleStartPageEdit,
    handlePageJumpSubmit,
  };
}
