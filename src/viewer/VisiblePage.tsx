// Component for rendering a single visible PDF page with canvas, text layer, search highlights, and annotation links.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getPrefersReducedMotion } from '../hooks/useFloatingScrollVisibility';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import {
  beginSelectionRestorationGuard,
  drawPageOnCanvas,
  renderPageAnnotationLayer,
  renderPageTextLayer,
  restoreDocumentSelectionSnapshot,
  snapshotActiveTextSelectionForLayer,
} from './renderPage';
import { rotatePageSize, type SearchMatch, type VisiblePageProps } from './types';

function revealSearchMatch(root: HTMLElement, mark: Element) {
  const view = root.getBoundingClientRect();
  const box = mark.getBoundingClientRect();
  const left = box.left < view.left ? box.left - view.left : Math.max(0, box.right - view.right);
  let top = view.top;
  let bottom = view.bottom;
  // Floating controls only obstruct results in their own horizontal range.
  const controls = root.closest('.viewer-shell')?.querySelectorAll('.viewer-search-bar, .viewer-pill');
  controls?.forEach((control) => {
    const rect = control.getBoundingClientRect();
    if (rect.right <= box.left - left || rect.left >= box.right - left) return;
    if (rect.top < view.top + view.height / 2) top = Math.max(top, rect.bottom);
    else bottom = Math.min(bottom, rect.top);
  });
  const dy = box.top < top ? box.top - top : Math.max(0, box.bottom - bottom);
  if (!left && !dy) return;

  const dx = Math.sign(left) * Math.ceil(Math.abs(left));
  // A distant result at the very edge can leave the previous page at the
  // reading point. Land on the match itself in the same single jump.
  const distant = Math.abs(dy) > view.height;
  const deltaY = distant
    ? (box.top + box.bottom - view.top - view.bottom) / 2
    : Math.sign(dy) * Math.ceil(Math.abs(dy));
  if (getPrefersReducedMotion() || distant) {
    root.scrollBy({ left: dx, top: deltaY, behavior: 'instant' });
    return;
  }

  // A native smooth scroll can consume the first wheel delta even when
  // interrupted. Own only this short reveal, yielding on any other movement.
  const x = root.scrollLeft;
  const y = root.scrollTop;
  let lastX = x;
  let lastY = y;
  const start = performance.now();
  const duration = Math.min(320, 18 * Math.sqrt(Math.hypot(dx, deltaY)));
  const cancel = () => {
    cancelAnimationFrame(frame);
    root.removeEventListener('wheel', cancel);
    root.removeEventListener('pointerdown', cancel);
  };
  const step = (now: number) => {
    if (root.scrollLeft !== lastX || root.scrollTop !== lastY) return cancel();
    const progress = Math.min(1, Math.max(0, now - start) / duration);
    const eased = 1 - (1 - progress) ** 2;
    root.scrollTo({ left: x + dx * eased, top: y + deltaY * eased, behavior: 'instant' });
    lastX = root.scrollLeft;
    lastY = root.scrollTop;
    if (progress < 1) frame = requestAnimationFrame(step);
    else cancel();
  };
  let frame = requestAnimationFrame(step);
  // Stop before the browser applies input, even if React hasn't committed yet.
  root.addEventListener('wheel', cancel, { passive: true });
  root.addEventListener('pointerdown', cancel);
  return cancel;
}

function selectionIntersectsNode(node: HTMLElement | null): boolean {
  if (!node || typeof window === 'undefined') return false;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  for (let i = 0; i < selection.rangeCount; i += 1) {
    const range = selection.getRangeAt(i);
    if (range.intersectsNode(node)) {
      return true;
    }
  }
  return false;
}

export default function VisiblePage({
  doc,
  pageNumber,
  scale,
  baseSize,
  scrollRootRef,
  onDoubleClick,
  searchQuery = '',
  matches = [],
  currentMatchIndex = -1,
  selectedMatch,
  linkService,
  allowCopying = true,
  viewRotation = 0,
}: VisiblePageProps): ReactNode {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const annotationLayerRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(
    () => pageNumber === 1 || typeof IntersectionObserver === 'undefined'
  );
  const [preserveSelectionLayer, setPreserveSelectionLayer] = useState(false);
  const [textLayerReady, setTextLayerReady] = useState(0);

  const displaySize = rotatePageSize(baseSize, viewRotation);
  const width = Math.max(1, Math.round(displaySize.width * scale));
  const height = Math.max(1, Math.round(displaySize.height * scale));
  // A distant result needs its text geometry before scrolling, but no offscreen canvas.
  const isTextLayerMounted = isVisible || preserveSelectionLayer || Boolean(selectedMatch);
  const revealed = useRef<SearchMatch | null>(null);
  const cancelReveal = useRef<(() => void) | undefined>(undefined);
  const readyLayer = useRef<HTMLElement | null>(null);

  // Render canvas/annotations near viewport, while keeping textLayer alive across scroll if selected
  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;

    const root = scrollRootRef?.current || null;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target === element) {
            const nextVisible = entry.isIntersecting;
            if (!nextVisible && selectionIntersectsNode(textLayerRef.current)) {
              setPreserveSelectionLayer(true);
            } else if (nextVisible) {
              setPreserveSelectionLayer(false);
            }
            setIsVisible(nextVisible);
          }
        }
      },
      { root, rootMargin: '400px 0px' },
    );

    observer.observe(element);
    return () => observer.disconnect();
  }, [scrollRootRef]);

  // Release off-screen preserved text layer once selection collapses
  useEffect(() => {
    if (!preserveSelectionLayer || typeof document === 'undefined') return;
    const handleSelectionChange = () => {
      if (!selectionIntersectsNode(textLayerRef.current)) {
        setPreserveSelectionLayer(false);
      }
    };
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, [preserveSelectionLayer]);

  const appliedMatchRange = useRef('');
  const appliedQueryRef = useRef<string>('');
  const appliedLayerReadyRef = useRef<number>(-1);

  // Canvas drawing
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!isVisible || !canvas) return;

    let active = true;
    const job = drawPageOnCanvas(doc, pageNumber, canvas, scale, viewRotation);
    job.promise.catch((error: unknown) => {
      if (!active) return;
      if (
        error instanceof Error &&
        (error.name === 'RenderingCancelledException' || error.name === 'AbortException')
      ) {
        return;
      }
      console.error(`Failed to render PDF page ${pageNumber}.`);
    });

    return () => {
      active = false;
      job.cancel();
    };
  }, [doc, pageNumber, scale, viewRotation, isVisible]);

  // Text layer rendering
  useEffect(() => {
    const textLayer = textLayerRef.current;
    if (!isTextLayerMounted || !textLayer) return;

    let active = true;
    const job = renderPageTextLayer(doc, pageNumber, textLayer, scale, viewRotation);
    job.promise
      .then(() => {
        if (!active) return;
        readyLayer.current = textLayer;
        setTextLayerReady((v) => v + 1);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (
          error instanceof Error &&
          (error.name === 'RenderingCancelledException' || error.name === 'AbortException')
        ) {
          return;
        }
      });

    return () => {
      active = false;
      readyLayer.current = null;
      job.cancel();
    };
  }, [doc, pageNumber, scale, viewRotation, isTextLayerMounted]);

  // Manage .selecting state and .endOfContent expansion while selecting across links/margins
  useEffect(() => {
    const textLayer = textLayerRef.current;
    if (!isTextLayerMounted || !textLayer || typeof document === 'undefined') return;

    const resetSelecting = () => {
      textLayer.classList.remove('selecting');
    };

    const handlePointerDown = () => {
      if (allowCopying) {
        textLayer.classList.add('selecting');
      }
    };

    const handlePointerUp = () => {
      if (!selectionIntersectsNode(textLayer)) {
        resetSelecting();
      }
    };

    const handleSelectionChange = () => {
      if (allowCopying && selectionIntersectsNode(textLayer)) {
        textLayer.classList.add('selecting');
      } else {
        resetSelecting();
      }
    };

    textLayer.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('pointerup', handlePointerUp);
    document.addEventListener('selectionchange', handleSelectionChange);
    window.addEventListener('blur', resetSelecting);

    return () => {
      textLayer.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('pointerup', handlePointerUp);
      document.removeEventListener('selectionchange', handleSelectionChange);
      window.removeEventListener('blur', resetSelecting);
      resetSelecting();
    };
  }, [isTextLayerMounted, allowCopying]);

  // Annotation layer rendering (PDF links & destinations)
  useEffect(() => {
    const annotationLayer = annotationLayerRef.current;
    if (!isVisible || !annotationLayer || !linkService) return;

    let active = true;
    const job = renderPageAnnotationLayer(doc, pageNumber, annotationLayer, scale, linkService, viewRotation);
    job.promise.catch((error: unknown) => {
      if (!active) return;
      if (
        error instanceof Error &&
        (error.name === 'RenderingCancelledException' || error.name === 'AbortException')
      ) {
        return;
      }
      console.error(`Failed to render annotations for PDF page ${pageNumber}.`);
    });

    return () => {
      active = false;
      job.cancel();
    };
  }, [doc, pageNumber, scale, viewRotation, isVisible, linkService]);

  // Visible search highlights application with fast active-match toggling
  useEffect(() => {
    const container = textLayerRef.current;
    if (!container) return;

    const q = searchQuery.trim().toLowerCase();
    const spans = Array.from(
      container.querySelectorAll<HTMLSpanElement>('span:not(.markedContent)')
    );

    if (!q) {
      const hasRawSpans = spans.some((span) => span.dataset.rawText !== undefined);
      if (hasRawSpans) {
        const savedSelection = snapshotActiveTextSelectionForLayer(container);
        const releaseGuard = savedSelection ? beginSelectionRestorationGuard() : null;
        try {
          spans.forEach((span) => {
            if (span.dataset.rawText !== undefined) {
              span.textContent = span.dataset.rawText;
              delete span.dataset.rawText;
            }
          });
          if (savedSelection) {
            restoreDocumentSelectionSnapshot(savedSelection);
          }
        } finally {
          releaseGuard?.();
        }
      }
      appliedQueryRef.current = '';
      appliedLayerReadyRef.current = textLayerReady;
      return;
    }

    if (spans.length === 0) {
      return;
    }

    // Search batches can assign or renumber IDs after the query was painted.
    const pageMatches = matches.filter((m) => m.pageNumber === pageNumber);
    const matchRange = `${pageMatches[0]?.id}:${pageMatches.length}`;
    // Fast-path: if the highlights for this query and text layer are already rendered,
    // only update the active-match class without destroying or re-creating DOM nodes
    if (
      appliedMatchRange.current === matchRange &&
      appliedQueryRef.current === q &&
      appliedLayerReadyRef.current === textLayerReady
    ) {
      const currentActive = container.querySelector<HTMLElement>('.search-highlight.active-match');
      if (currentActive && currentActive.dataset.matchId !== String(currentMatchIndex)) {
        currentActive.classList.remove('active-match');
      }

      if (currentMatchIndex >= 0) {
        const nextActive = container.querySelector<HTMLElement>(
          `.search-highlight[data-match-id="${currentMatchIndex}"]`
        );
        if (nextActive && !nextActive.classList.contains('active-match')) {
          nextActive.classList.add('active-match');
        }
      }
      return;
    }

    let pageMatchCounter = 0;
    const savedSelection = snapshotActiveTextSelectionForLayer(container);
    const releaseGuard = savedSelection ? beginSelectionRestorationGuard() : null;

    try {
      for (const span of spans) {
        if (span.dataset.rawText === undefined) {
          span.dataset.rawText = span.textContent ?? '';
        }
        const rawText = span.dataset.rawText;
        const lower = rawText.toLowerCase();

        if (!lower.includes(q)) {
          span.textContent = rawText;
          continue;
        }

        span.innerHTML = '';
        let lastIndex = 0;
        let pos = lower.indexOf(q, 0);

        while (pos !== -1) {
          if (pos > lastIndex) {
            span.appendChild(document.createTextNode(rawText.slice(lastIndex, pos)));
          }

          const matchedText = rawText.slice(pos, pos + q.length);
          const mark = document.createElement('mark');
          mark.className = 'search-highlight';
          mark.textContent = matchedText;

          const currentMatch = pageMatches[pageMatchCounter];
          if (currentMatch) {
            mark.dataset.matchId = String(currentMatch.id);
            if (currentMatch.id === currentMatchIndex) {
              mark.classList.add('active-match');
            }
          }
          pageMatchCounter++;

          span.appendChild(mark);
          lastIndex = pos + q.length;
          pos = lower.indexOf(q, lastIndex);
        }

        if (lastIndex < rawText.length) {
          span.appendChild(document.createTextNode(rawText.slice(lastIndex)));
        }
      }

      if (savedSelection) {
        restoreDocumentSelectionSnapshot(savedSelection);
      }
    } finally {
      releaseGuard?.();
    }

    appliedMatchRange.current = matchRange;
    appliedQueryRef.current = q;
    appliedLayerReadyRef.current = textLayerReady;
  }, [searchQuery, matches, currentMatchIndex, pageNumber, textLayerReady]);

  useLayoutEffect(() => () => {
    cancelReveal.current?.();
    cancelReveal.current = undefined;
  }, [doc, selectedMatch, scale]);

  // Only an explicit selection can move the viewport. Repainting highlights on
  // zoom, virtualization or a later batch must never pull the reader back.
  useEffect(() => {
    const root = scrollRootRef.current;
    if (!root || !selectedMatch || revealed.current === selectedMatch) return;
    const mark = readyLayer.current?.querySelector('.active-match');
    if (!mark) return;
    revealed.current = selectedMatch;
    cancelReveal.current = revealSearchMatch(root, mark);
  }, [selectedMatch, currentMatchIndex, textLayerReady, scrollRootRef]);

  const handleDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target : null;
    if (allowCopying && target?.closest('.textLayer span, .annotationLayer a')) {
      return;
    }
    const sel = typeof window !== 'undefined' ? window.getSelection() : null;
    if (allowCopying && sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
      return;
    }
    onDoubleClick?.();
  };

  return (
    <div
      ref={containerRef}
      data-page={pageNumber}
      className="pg-item"
      style={{ width: `${width}px`, height: `${height}px` }}
      onDoubleClick={handleDoubleClick}
    >
      {isVisible && (
        <canvas
          ref={canvasRef}
          style={{ width: `${width}px`, height: `${height}px`, objectFit: 'contain' }}
        />
      )}
      {isTextLayerMounted && (
        <div
          ref={textLayerRef}
          className={allowCopying ? 'textLayer' : 'textLayer copy-restricted'}
        />
      )}
      {isVisible && <div ref={annotationLayerRef} className="annotationLayer" />}
      {!isVisible && !isTextLayerMounted && (
        <span className="pg-placeholder" data-label={`Page ${pageNumber}`} aria-hidden="true" />
      )}
    </div>
  );
}
