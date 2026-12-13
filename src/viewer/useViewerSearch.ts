// Custom hook managing in-document text search and match cycling in the PDF viewer.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';
import type { PdfDocument } from './renderPage';
import type { SearchMatch } from './types';
import { extractPagesBatch } from './textCache';

export interface UseViewerSearchOptions {
  pdfDoc: PdfDocument | null;
  currentPage?: number;
  scrollRootRef: RefObject<HTMLElement | null>;
}

export interface UseViewerSearchResult {
  isSearchOpen: boolean;
  setIsSearchOpen: (open: boolean) => void;
  cancelSearchReveal: () => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  matches: SearchMatch[];
  currentMatchIndex: number;
  selectedMatch: SearchMatch | null;
  isSearching: boolean;
  setIsSearching: (searching: boolean) => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  goToNextMatch: () => void;
  goToPrevMatch: () => void;
  handleToggleSearch: () => void;
  handleSearchInputKeyDown: (e: ReactKeyboardEvent<HTMLInputElement>) => void;
}

/**
 * Builds an array of page numbers starting from startPage up to numPages,
 * wrapping around from 1 to startPage - 1.
 */
export function buildPageSequence(numPages: number, startPage: number): number[] {
  if (numPages <= 0) return [];
  const pages: number[] = [];
  const clampedStart = Math.max(1, Math.min(numPages, startPage));
  for (let p = clampedStart; p <= numPages; p++) {
    pages.push(p);
  }
  for (let p = 1; p < clampedStart; p++) {
    pages.push(p);
  }
  return pages;
}

export function useViewerSearch({
  pdfDoc,
  currentPage,
  scrollRootRef,
}: UseViewerSearchOptions): UseViewerSearchResult {
  const [isSearchOpen, setOpen] = useState(false);
  // A page jump or direct manipulation supersedes even a still-pending search.
  // Keep the query and match counter so Enter can explicitly resume navigation.
  const [revealRequested, setRevealRequested] = useState(false);
  const cancelSearchReveal = useCallback(() => setRevealRequested(false), []);
  const setIsSearchOpen = useCallback((open: boolean) => {
    setOpen(open);
    if (!open) cancelSearchReveal();
  }, [cancelSearchReveal]);

  useLayoutEffect(() => {
    const root = scrollRootRef.current;
    if (!root || !revealRequested) return;
    root.addEventListener('wheel', cancelSearchReveal, { passive: true });
    root.addEventListener('pointerdown', cancelSearchReveal);
    return () => {
      root.removeEventListener('wheel', cancelSearchReveal);
      root.removeEventListener('pointerdown', cancelSearchReveal);
    };
  }, [revealRequested, scrollRootRef, cancelSearchReveal]);

  const [searchQuery, updateQuery] = useState('');
  const [matches, setMatches] = useState<SearchMatch[]>([]);
  // Published IDs can move when extraction wraps around to earlier pages.
  const [selectedMatch, selectMatch] = useState<SearchMatch | null>(null);
  const currentMatchIndex = useMemo(() => {
    if (!selectedMatch) return -1;
    return matches.findIndex((match) =>
      match.pageNumber === selectedMatch.pageNumber &&
      match.matchIndexOnPage === selectedMatch.matchIndexOnPage
    );
  }, [matches, selectedMatch]);
  const [isSearching, setIsSearching] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [searchDoc, setSearchDoc] = useState(pdfDoc);
  if (searchDoc !== pdfDoc) {
    setSearchDoc(pdfDoc);
    setIsSearchOpen(false);
    updateQuery('');
    setMatches([]);
    selectMatch(null);
    setIsSearching(false);
  }

  const currentPageRef = useRef(currentPage ?? 1);
  useEffect(() => {
    currentPageRef.current = currentPage ?? 1;
  }, [currentPage]);

  const setSearchQuery = (value: string) => {
    if (value === searchQuery) return;
    updateQuery(value);
    setRevealRequested(Boolean(value.trim()));
    setMatches([]);
    selectMatch(null);
  };

  // Text search asynchronously across loaded document pages with batched extraction starting from current reading page,
  // progressive match streaming, and responsive event-loop yielding
  useEffect(() => {
    const q = searchQuery.trim().toLowerCase();
    let active = true;

    const timer = setTimeout(async () => {
      if (!q || !pdfDoc) {
        if (active) {
          setMatches([]);
          selectMatch(null);
          setIsSearching(false);
        }
        return;
      }

      const readingPage = currentPageRef.current || 1;
      setIsSearching(true);
      try {
        const foundMatches: SearchMatch[] = [];
        let publishedCount = 0;
        let lastPublishTime = 0;
        const publish = () => {
          if (foundMatches.length === publishedCount) return;
          // Copy before sorting so later batches cannot mutate a rendered snapshot.
          const snapshot = [...foundMatches]
            .sort((a, b) => a.pageNumber - b.pageNumber || a.matchIndexOnPage - b.matchIndexOnPage)
            .map((match, id) => ({ ...match, id }));
          setMatches(snapshot);
          if (publishedCount === 0) {
            // Extraction starts at the reading page, before sorting into document order.
            selectMatch(foundMatches[0]);
          }
          publishedCount = snapshot.length;
          lastPublishTime = performance.now();
        };
        const BATCH_SIZE = 6;

        const pageSequence = buildPageSequence(pdfDoc.numPages, readingPage);

        for (let batchIdx = 0; batchIdx < pageSequence.length; batchIdx += BATCH_SIZE) {
          if (!active) return;

          const batchPages = pageSequence.slice(batchIdx, batchIdx + BATCH_SIZE);
          const pageTexts = await extractPagesBatch(pdfDoc, batchPages);
          if (!active) return;

          for (const pageText of pageTexts) {
            // Fast rejection: skip pages that do not contain the query string
            if (!pageText.fullLowerText.includes(q)) continue;

            let matchOnPage = 0;
            for (const item of pageText.lowerItems) {
              let pos = 0;
              while ((pos = item.indexOf(q, pos)) !== -1) {
                foundMatches.push({
                  id: 0, // Assigned after sorting
                  pageNumber: pageText.pageNumber,
                  matchIndexOnPage: matchOnPage++,
                });
                pos += q.length;
              }
            }
          }

          if (!publishedCount || performance.now() - lastPublishTime > 150) publish();

          // Yield to event loop between batches so Android WebView remains fluid at 60 FPS
          if (batchIdx + BATCH_SIZE < pageSequence.length) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            if (!active) return;
          }
        }

        if (!active) return;

        publish();
        setIsSearching(false);
      } catch (err) {
        if (!active) return;
        console.warn('Text search encountered an error:', err);
        setMatches([]);
        selectMatch(null);
        setIsSearching(false);
      }
    }, 150);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [searchQuery, pdfDoc]);

  const moveMatch = (direction: number) => {
    if (!matches.length) return;
    const index = (currentMatchIndex + direction + matches.length) % matches.length;
    // A new request also allows Enter to revisit a single result after manual scrolling.
    setRevealRequested(true);
    selectMatch({ ...matches[index] });
  };
  const goToNextMatch = () => moveMatch(1);
  const goToPrevMatch = () => moveMatch(-1);

  const handleToggleSearch = () => {
    setIsSearchOpen(!isSearchOpen);
  };

  useLayoutEffect(() => {
    if (isSearchOpen) searchInputRef.current?.focus();
  }, [isSearchOpen]);

  const handleSearchInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) {
        goToPrevMatch();
      } else {
        goToNextMatch();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsSearchOpen(false);
    }
  };

  return {
    isSearchOpen,
    setIsSearchOpen,
    searchQuery,
    setSearchQuery,
    matches,
    currentMatchIndex,
    selectedMatch: revealRequested ? selectedMatch : null,
    cancelSearchReveal,
    isSearching,
    setIsSearching,
    searchInputRef,
    goToNextMatch,
    goToPrevMatch,
    handleToggleSearch,
    handleSearchInputKeyDown,
  };
}
