import { printDocument } from './printDocument';
import ProcessingLoadingScreen from '../components/ProcessingLoadingScreen';
import { useDocumentTitle } from '../platform/useDocumentTitle';
// Screen component coordinating PDF viewer lifecycle, platform integrations, and sub-views.
import type { Session } from '../editor/prepare';
import { editorEligibility } from '../core/editor/limits';
import { EDITOR_ENABLED } from '../config/features';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent as ReactClipboardEvent, ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useShell } from '../hooks/useShell';
import { useToast } from '../hooks/useToast';
import { getPlatformType, platform } from '../platform';
import { sharePdfDocument } from '../platform/share';
import './viewer.css';

import ViewerToolbar from './ViewerToolbar';
import ViewerFullscreenControls from './ViewerFullscreenControls';
import ViewerSearchBar from './ViewerSearchBar';
import ViewerThumbnails from './ViewerThumbnails';
import ViewerPagesView from './ViewerPagesView';
import ViewerSelectionMenu from './ViewerSelectionMenu';
import PasswordDialog from '../components/PasswordDialog';
import { createPdfLinkService, notifyPdfExternalLinkOutcome } from './pdfLinks';
import { useViewer } from '../hooks/useViewer';
import { useViewerFullscreen } from './useViewerFullscreen';
import { useLoadingStage } from '../hooks/useLoadingStage';
import { useViewerWheelZoom } from './useViewerWheelZoom';
import { useViewerZoom } from './useViewerZoom';
import { useViewerSearch } from './useViewerSearch';
import { useViewerShortcuts } from './useViewerShortcuts';
import { usePdfDocumentLoader } from './usePdfDocumentLoader';
import { getReadingPosition, restoreReadingPosition, useViewerScrollSync } from './useViewerScrollSync';
import { rotatePageSize, type ViewRotation } from './types';
import {
  clampSelectionToPdfTextLayers,
  isSelectionInsidePdfTextLayer,
  resolveSelectionPageNumber,
  selectAllTextNativeInPdfPage,
  selectAllTextOnPage,
} from './pageTextSelection';

function compactReading() {
  return window.matchMedia('(max-width: 599.98px), (pointer: coarse) and (max-width: 959.98px)').matches;
}

export type { SearchMatch } from './types';

export default function ViewerPage({ onPrepared, failure, clearFailure }: {
  onPrepared?: (session: Session) => void; failure?: string; clearFailure?: () => void;
} = {}): ReactNode {
  const navigate = useNavigate();
  const { showAppLayout, setShowAppLayout, setActiveWorkspace, isDark = false, toggleTheme } = useShell();

  const [showThumbnails, setShowThumbnails] = useState(true);
  const [mobileThumbnailsOpen, setMobileThumbnailsOpen] = useState(false);
  // Keep the desktop rail preference when the compact layout uses a drawer.
  const [usesThumbnailDrawer, setUsesThumbnailDrawer] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 520
  );
  const railVisible = !usesThumbnailDrawer && showThumbnails;

  useEffect(() => {
    const rail = window.matchMedia('(min-width: 520px)');
    const syncLayout = () => {
      setUsesThumbnailDrawer(!rail.matches);
      if (rail.matches) setMobileThumbnailsOpen(false);
    };
    rail.addEventListener('change', syncLayout);
    return () => rail.removeEventListener('change', syncLayout);
  }, []);

  const [selectAllSignal, setSelectAllSignal] = useState(0);

  const shellRef = useRef<HTMLDivElement>(null);
  const scrollRootRef = useRef<HTMLElement | null>(null);
  const pagesWrapperRef = useRef<HTMLDivElement>(null);

  const {
    pdfDoc,
    fileName,
    pageSizes,
    allowCopying,
    currentPage,
    setCurrentPage,
    isLoading,
    setLoading,
    error,
    passwordPrompt,
    submitPassword,
    cancelPassword,
    handleOpenClick,
    handleFilesDropped,
    handleDrop,
    resetDocumentState,
  } = usePdfDocumentLoader();

  const {
    activeDocFile = null,
    zoom: savedZoom = 100,
    isFitToWidth: savedIsFitToWidth = true,
    viewRotation: savedViewRotation = 0,
    updateReadingState,
  } = useViewer();
  const { showToast } = useToast();
  useDocumentTitle('viewer', pdfDoc && !error ? fileName : '');
  const isElectron = getPlatformType() === 'electron';
  const [localViewRotation, setLocalViewRotation] = useState<ViewRotation>(0);
  const viewRotation = updateReadingState ? savedViewRotation : localViewRotation;

  // Activity hides the reader during handoff. Release it before Editor's
  // layout effect takes ownership, not during the later passive cleanup.
  useLayoutEffect(() => {
    setActiveWorkspace?.(pdfDoc && !error ? 'viewer' : 'none');
    return () => setActiveWorkspace?.('none');
  }, [pdfDoc, error, setActiveWorkspace]);

  const rotatedPageSizes = useMemo(
    () => pageSizes.map((s) => rotatePageSize(s, viewRotation)),
    [pageSizes, viewRotation],
  );

  const handlePageChange = useCallback(
    (page: number) => {
      setCurrentPage(page);
      updateReadingState?.({ currentPage: page });
    },
    [setCurrentPage, updateReadingState]
  );

  const numPages = pdfDoc?.numPages ?? 0;

  const {
    isFullscreen,
    autoHideControls,
    controlsVisible,
    setControlsVisible,
    clearAutoHideTimer,
    revealControlsTemporarily,
    toggleAutoHide,
    handleControlsPointerEnter,
    handleControlsPointerLeave,
    handleControlsFocus,
    handleControlsBlur,
    exitFullscreen,
    toggleFullscreen,
    normalThumbnailsRef,
  } = useViewerFullscreen({
    shellRef,
    showAppLayout,
    setShowAppLayout,
    showThumbnails,
    setShowThumbnails,
    setMobileThumbnailsOpen,
  });

  const {
    isSearchOpen,
    setIsSearchOpen,
    searchQuery,
    setSearchQuery,
    matches,
    currentMatchIndex,
    selectedMatch,
    cancelSearchReveal,
    isSearching,
    setIsSearching,
    searchInputRef,
    goToNextMatch,
    goToPrevMatch,
    handleToggleSearch,
    handleSearchInputKeyDown,
  } = useViewerSearch({
    pdfDoc,
    currentPage,
    scrollRootRef,
  });

  const {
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
  } = useViewerScrollSync({
    cancelSearchReveal,
    pdfDoc,
    pageSizes: rotatedPageSizes,
    currentPage,
    setCurrentPage: handlePageChange,
    numPages,
    isFullscreen,
    showThumbnails: railVisible,
    revealControlsTemporarily: useCallback((delay: number) => {
      if (!compactReading()) revealControlsTemporarily(delay);
    }, [revealControlsTemporarily]),
    scrollRootRef,
  });

  const linkService = useMemo(
    () => (pdfDoc ? createPdfLinkService(pdfDoc, jumpToPage) : undefined),
    [pdfDoc, jumpToPage]
  );

  useEffect(() => {
    if (!linkService) return;
    linkService.setExternalLinkOutcomeHandler?.((result) => {
      notifyPdfExternalLinkOutcome(result, showToast);
    });
    return () => {
      linkService.setExternalLinkOutcomeHandler?.(undefined);
    };
  }, [linkService, showToast]);

  useEffect(() => {
    linkService?.setCurrentPage(currentPage);
  }, [linkService, currentPage]);

  const {
    zoom,
    setZoom,
    setIsFitToWidth,
    isFitToWidth,
    fitScale,
    effectiveScale,
    zoomIn,
    zoomOut,
    toggleFitOrZoom,
  } = useViewerZoom({
    pageSizes: rotatedPageSizes,
    cvsWidth,
    scrollRootRef,
    pagesWrapperRef,
    initialZoom: savedZoom,
    initialIsFitToWidth: savedIsFitToWidth,
    onZoomChange: (newZoom, newFit) => {
      updateReadingState?.({ zoom: newZoom, isFitToWidth: newFit });
    },
  });

  useViewerWheelZoom({
    doc: isElectron || (import.meta.env.DEV && getPlatformType() === 'web') ? pdfDoc : null,
    scrollRootRef,
    pagesWrapperRef,
    effectiveScale,
    setZoom,
    setIsFitToWidth,
  });

  const handleOpenPalette = () => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }),
    );
  };

  const handleCloseDocument = useCallback(async () => {
    setIsSearchOpen(false);
    await resetDocumentState();
    setSearchQuery('');
    setIsEditingPage(false);
    if (isFullscreen) {
      await exitFullscreen();
    }
    navigate('/');
  }, [
    resetDocumentState,
    isFullscreen,
    exitFullscreen,
    navigate,
    setIsSearchOpen,
    setSearchQuery,
    setIsEditingPage,
  ]);

  const selectCurrentPageText = useCallback(() => {
    if (!allowCopying) {
      showToast('Copying text is restricted by this PDF\'s permissions.', undefined, 'warning');
      return;
    }
    const targetPage = resolveSelectionPageNumber(shellRef.current) ?? currentPage;
    const selected = selectAllTextOnPage(targetPage, shellRef.current);
    if (!selected) {
      showToast(`Page ${targetPage} text is still loading…`, undefined, 'info');
      return;
    }

    setSelectAllSignal((prev) => prev + 1);
  }, [allowCopying, currentPage, showToast]);

  const handleRotateView = useCallback(
    (delta: 90 | 270) => {
      const root = scrollRootRef.current;
      const anchor = root ? getReadingPosition(root) : null;
      const next = (((viewRotation + delta) % 360) as ViewRotation);
      if (updateReadingState) {
        updateReadingState({ viewRotation: next });
      } else {
        setLocalViewRotation(next);
      }
      if (root && anchor) {
        requestAnimationFrame(() => {
          if (scrollRootRef.current === root) restoreReadingPosition(root, anchor);
        });
      }
    },
    [viewRotation, updateReadingState],
  );

  const handleSaveCopy = useCallback(async () => {
    if (!activeDocFile || !platform.saveFile) return;
    try {
      const result = await platform.saveFile(
        activeDocFile.bytes,
        fileName || activeDocFile.name || 'document.pdf',
        'application/pdf',
      );
      if (result?.saved) {
        const isConfirmed = result.outcome === 'saved' || result.outcome === 'replaced';
        showToast(
          result.cleanupWarning?.message || (isConfirmed
            ? 'PDF copy saved.' : 'Download started. Check your downloads.'),
          undefined,
          result.cleanupWarning ? 'warning' : (isConfirmed ? 'success' : 'neutral'),
        );
      } else if (result?.outcome !== 'cancelled') {
        showToast('Could not save a copy of this PDF.', undefined, 'error');
      }
    } catch {
      showToast('Could not save a copy of this PDF.', undefined, 'error');
    }
  }, [activeDocFile, fileName, showToast]);

  const preparing = useRef<AbortController | null>(null);
  const [preparation, setPreparation] = useState('');
  const checking = preparation === 'Preparing Editor…';
  const feedback = useLoadingStage(checking);
  const [preparingFile, setPreparingFile] = useState(activeDocFile);
  if (preparingFile !== activeDocFile) {
    setPreparingFile(activeDocFile);
    setPreparation('');
  }
  const restoreEditFocus = useCallback(() => {
    requestAnimationFrame(() => {
      const button = shellRef.current?.querySelector<HTMLButtonElement>('.vtb-edit-btn');
      const target = button?.offsetWidth ? button : shellRef.current?.querySelector<HTMLButtonElement>('.vtb-more-trigger');
      target?.focus({ preventScroll: true });
    });
  }, []);
  useEffect(() => {
    return () => {
      preparing.current?.abort();
      preparing.current = null;
    };
  }, [activeDocFile, pdfDoc]);
  useEffect(() => {
    if (failure) restoreEditFocus();
  }, [failure, restoreEditFocus]);
  const cancelPreparation = () => {
    preparing.current?.abort();
    preparing.current = null;
    clearFailure?.();
    setPreparation('');
    restoreEditFocus();
  };
  const handleEditPdf = EDITOR_ENABLED && onPrepared && activeDocFile && pdfDoc && !isLoading
    ? async () => {
      if (preparing.current) return;
      clearFailure?.();
      const problem = editorEligibility(activeDocFile.bytes, pdfDoc.numPages);
      if (problem) {
        setPreparation(problem);
        restoreEditFocus();
        return;
      }
      const job = new AbortController();
      preparing.current = job;
      setPreparation('Preparing Editor…');
      try {
        const [{ prepareEditor }] = await Promise.all([import('../editor/prepare'), import('../editor/EditorPage')]);
        if (job.signal.aborted) return;
        const session = await prepareEditor(activeDocFile, job.signal, { page: currentPage - 1, pdf: pdfDoc });
        if (job.signal.aborted) {
          const { destroyPdf } = await import('./renderPage');
          if (!session.borrowed) await destroyPdf(session.pdf);
          return;
        }
        preparing.current = null;
        setPreparation('');
        onPrepared(session);
        navigate({ pathname: '/editor', search: window.location.search }, { state: { fromViewer: true } });
      } catch (e) {
        if (job.signal.aborted) return;
        preparing.current = null;
        setPreparation(e instanceof Error ? e.message : 'Could not prepare this PDF for editing.');
        restoreEditFocus();
      }
    } : undefined;

  const handleSharePdf = useCallback(async () => {
    const outcome = await sharePdfDocument({
      fileName: activeDocFile?.name || fileName,
      bytes: activeDocFile?.bytes,
    });
    if (outcome.status !== 'canceled' && outcome.status !== 'shared') {
      showToast(outcome.message, undefined, outcome.ok ? 'info' : 'error');
    }
  }, [activeDocFile, fileName, showToast]);

  // Synchronize copy permission and Electron native Context Select All listener
  useEffect(() => {
    window.intab?.setViewerCopyAllowed?.(allowCopying);
    return () => {
      window.intab?.setViewerCopyAllowed?.(true);
    };
  }, [allowCopying]);

  useEffect(() => {
    if (!window.intab?.onContextSelectAll) return;
    return window.intab.onContextSelectAll(() => {
      selectCurrentPageText();
    });
  }, [selectCurrentPageText]);

  // Synchronize Android WebView ActionMode "Select all" bridge and clamp any escaped selection range
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const win = window as Window & {
      __intabSelectAllPdfText?: () => boolean;
      __intabHandleNativeSelectAll?: () => 'handled' | 'restricted' | 'passthrough';
      NativeIntent?: { setPdfSelectionActive?: (active: boolean) => void };
    };

    win.__intabHandleNativeSelectAll = () => {
      const activeEl = document.activeElement;
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          (activeEl as HTMLElement).isContentEditable)
      ) {
        return 'passthrough';
      }
      if (!pdfDoc) {
        return 'passthrough';
      }
      if (!allowCopying) {
        showToast('Copying text is restricted by this PDF\'s permissions.', undefined, 'warning');
        return 'restricted';
      }
      const targetPage = resolveSelectionPageNumber(shellRef.current) ?? currentPage;
      const selected = selectAllTextNativeInPdfPage(targetPage, shellRef.current);
      if (selected) {
        clampSelectionToPdfTextLayers(shellRef.current);
      } else {
        showToast(`Page ${targetPage} text is still loading…`, undefined, 'info');
      }
      return 'handled';
    };

    win.__intabSelectAllPdfText = () => {
      if (!pdfDoc || !allowCopying) return false;
      selectCurrentPageText();
      return true;
    };

    const syncNativeSelectionState = () => {
      clampSelectionToPdfTextLayers(shellRef.current);
      const isActive = Boolean(pdfDoc && allowCopying && isSelectionInsidePdfTextLayer(shellRef.current));
      win.NativeIntent?.setPdfSelectionActive?.(isActive);
    };

    syncNativeSelectionState();
    document.addEventListener('selectionchange', syncNativeSelectionState);
    return () => {
      document.removeEventListener('selectionchange', syncNativeSelectionState);
      win.NativeIntent?.setPdfSelectionActive?.(false);
      delete win.__intabSelectAllPdfText;
      delete win.__intabHandleNativeSelectAll;
    };
  }, [pdfDoc, allowCopying, currentPage, selectCurrentPageText, showToast]);

  const printing = useRef<AbortController | null>(null);
  useEffect(() => () => {
    printing.current?.abort();
    printing.current = null;
  }, [pdfDoc, activeDocFile]);
  const handlePrint = useCallback(async () => {
    if (!pdfDoc || !activeDocFile || isLoading || printing.current || document.querySelector('[aria-modal="true"]')) return;
    const job = new AbortController();
    printing.current = job;
    try {
      const feedback = await printDocument(pdfDoc, activeDocFile, job.signal);
      if (feedback && !job.signal.aborted) showToast(feedback, undefined, 'warning');
    } catch {
      if (!job.signal.aborted) showToast('Unable to open printing for this PDF.', undefined, 'error');
    } finally {
      if (printing.current === job) printing.current = null;
    }
  }, [pdfDoc, activeDocFile, isLoading, showToast]);

  useViewerShortcuts({
    onPrint: handlePrint,
    isSearchOpen,
    setIsSearchOpen,
    searchInputRef,
    mobileThumbnailsOpen,
    setMobileThumbnailsOpen,
    isFullscreen,
    exitFullscreen,
    toggleFullscreen,
    jumpToPage,
    currentPage,
    numPages,
    zoomIn,
    zoomOut,
    toggleFitOrZoom,
    onSelectAllPage: selectCurrentPageText,
  });

  const handleShellCopyOrCut = useCallback(
    (event: ReactClipboardEvent<HTMLDivElement>) => {
      if (!allowCopying) {
        event.preventDefault();
        showToast('Copying text is restricted by this PDF\'s permissions.', undefined, 'warning');
      }
    },
    [allowCopying, showToast],
  );

  useEffect(() => {
    if (!isFullscreen || getPlatformType() !== 'android') return;
    const bridge = window.NativeIntent;
    bridge?.setViewerFullscreen?.(true);
    return () => bridge?.setViewerFullscreen?.(false);
  }, [isFullscreen]);

  const tap = useRef<{ id: number; x: number; y: number; time: number } | null>(null);
  const controlsBusy = isSearchOpen || isEditingPage || mobileThumbnailsOpen || !!passwordPrompt;
  useEffect(() => {
    if (!isFullscreen || !compactReading()) return;
    if (controlsBusy) clearAutoHideTimer();
    else revealControlsTemporarily();
  }, [isFullscreen, controlsBusy, clearAutoHideTimer, revealControlsTemporarily]);

  const handleReturnHome = useCallback(async () => {
    await resetDocumentState();
    navigate('/');
  }, [resetDocumentState, navigate]);

  return (
    <div
      ref={shellRef}
      className={`viewer-shell ${isFullscreen ? 'is-fullscreen' : ''} ${railVisible ? 'thm-open' : ''}`}
      onCopy={handleShellCopyOrCut}
      onCut={handleShellCopyOrCut}
      onPointerDownCapture={(event) => {
        tap.current = null;
        if (!isFullscreen || !compactReading() || controlsBusy || !event.isPrimary || event.button !== 0) return;
        const target = event.target as Element;
        if (!target.closest('.cvs') || target.closest('a, button, input, select, textarea, [role="link"], [role="button"], .viewer-selection-menu')
          || !window.getSelection()?.isCollapsed) return;
        tap.current = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp };
      }}
      onPointerMoveCapture={(event) => {
        const start = tap.current;
        if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) tap.current = null;
      }}
      onPointerCancelCapture={() => { tap.current = null; }}
      onPointerUpCapture={(event) => {
        const start = tap.current;
        tap.current = null;
        if (!start || start.id !== event.pointerId || event.timeStamp - start.time > 350 ||
          Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8 ||
          !isFullscreen || controlsBusy || !window.getSelection()?.isCollapsed) return;
        if (controlsVisible) {
          clearAutoHideTimer();
          setControlsVisible(false);
        } else {
          revealControlsTemporarily();
        }
      }}
      onMouseMove={() => {
        if (isFullscreen && !compactReading()) revealControlsTemporarily(3000);
      }}
      onTouchStart={() => {
        if (isFullscreen && !compactReading()) revealControlsTemporarily(3000);
      }}
      onClick={() => {
        if (isFullscreen && !controlsVisible && !compactReading()) {
          revealControlsTemporarily(3500);
        }
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        if (e.dataTransfer.files.length > 1) {
          e.preventDefault();
          showToast('Please drop one PDF at a time.', undefined, 'warning');
          return;
        }
        // The empty card's DropZone already owns accepted and rejected drops.
        if (e.defaultPrevented) return;
        cancelSearchReveal();
        void handleDrop(e);
      }}
    >
      {!isFullscreen && (
        <ViewerToolbar
          pdfDoc={pdfDoc}
          fileName={fileName}
          isLoading={isLoading}
          onOpenClick={() => void handleOpenClick()}
          onOpenPalette={handleOpenPalette}
          onCloseDocument={() => void handleCloseDocument()}
          onSaveCopy={activeDocFile ? () => void handleSaveCopy() : undefined}
          onEditPdf={handleEditPdf}
          viewRotation={viewRotation}
          onRotateViewCw={() => handleRotateView(90)}
          onRotateViewCcw={() => handleRotateView(270)}
          isDark={isDark}
          onToggleTheme={toggleTheme}
          showThumbnails={railVisible}
          usesThumbnailDrawer={usesThumbnailDrawer}
          mobileThumbnailsOpen={mobileThumbnailsOpen}
          onToggleThumbnails={() => {
            if (usesThumbnailDrawer) {
              setMobileThumbnailsOpen((prev) => !prev);
            } else {
              setShowThumbnails((prev) => {
                const next = !prev;
                if (!isFullscreen) {
                  normalThumbnailsRef.current = next;
                }
                return next;
              });
            }
          }}
          currentPage={currentPage}
          numPages={numPages}
          onJumpToPage={jumpToPage}
          isEditingPage={isEditingPage}
          setIsEditingPage={setIsEditingPage}
          pageInputRef={pageInputRef}
          pageInputValue={pageInputValue}
          setPageInputValue={setPageInputValue}
          onPageJumpSubmit={handlePageJumpSubmit}
          onStartPageEdit={handleStartPageEdit}
          zoom={zoom}
          onZoomIn={zoomIn}
          onZoomOut={zoomOut}
          isFitToWidth={isFitToWidth}
          fitScale={fitScale}
          onToggleFitOrZoom={toggleFitOrZoom}
          isSearchOpen={isSearchOpen}
          onToggleSearch={handleToggleSearch}
          onPrint={pdfDoc && activeDocFile && !isLoading ? handlePrint : undefined}
          onSharePdf={!isElectron && pdfDoc ? () => void handleSharePdf() : undefined}
          isFullscreen={isFullscreen}
          onToggleFullscreen={() => void toggleFullscreen()}
          autoHideControls={autoHideControls}
          onToggleAutoHide={toggleAutoHide}
        />
      )}

      {pdfDoc && isFullscreen && (
        <ViewerFullscreenControls
          controlsVisible={controlsVisible || (controlsBusy && compactReading())}
          onPointerEnter={handleControlsPointerEnter}
          onPointerLeave={handleControlsPointerLeave}
          onFocus={handleControlsFocus}
          onBlur={handleControlsBlur}
          onExitFullscreen={() => void exitFullscreen()}
          isSearchOpen={isSearchOpen}
          onToggleSearch={handleToggleSearch}
          showThumbnails={railVisible}
          usesThumbnailDrawer={usesThumbnailDrawer}
          mobileThumbnailsOpen={mobileThumbnailsOpen}
          setShowThumbnails={setShowThumbnails}
          setMobileThumbnailsOpen={setMobileThumbnailsOpen}
          currentPage={currentPage}
          numPages={numPages}
          onJumpToPage={jumpToPage}
          isEditingPage={isEditingPage}
          setIsEditingPage={setIsEditingPage}
          pageInputRef={pageInputRef}
          pageInputValue={pageInputValue}
          setPageInputValue={setPageInputValue}
          onPageJumpSubmit={handlePageJumpSubmit}
          onStartPageEdit={handleStartPageEdit}
          zoom={zoom}
          onZoomIn={zoomIn}
          onZoomOut={zoomOut}
          isFitToWidth={isFitToWidth}
          fitScale={fitScale}
          onToggleFitOrZoom={toggleFitOrZoom}
        />
      )}

      {EDITOR_ENABLED && checking && feedback === 'full' && (
        <ProcessingLoadingScreen
          message="Preparing Editor…"
          description="Verifying document compatibility and structure locally."
          onCancel={cancelPreparation}
        />
      )}
      {EDITOR_ENABLED && !checking && (failure || preparation) && (
        <div className="viewer-edit-feedback" data-find-open={isSearchOpen}>
          <span role="status">{failure || preparation} You can keep reading here.</span>
          <button type="button" className="btn btn-secondary" onClick={handleEditPdf}>Retry</button>
          <button type="button" className="btn btn-secondary" onClick={cancelPreparation}>
            Dismiss
          </button>
        </div>
      )}
      {pdfDoc && !error && !allowCopying && (
        <div className="viewer-permission-banner" role="status" aria-live="polite">
          <ShieldAlert size={14} aria-hidden="true" />
          <span>Copying text is disabled by this PDF&apos;s permissions. Reading, search, and navigation remain available.</span>
        </div>
      )}

      <div className="vwr">
        {isSearchOpen && pdfDoc && (
          <ViewerSearchBar
            searchInputRef={searchInputRef}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            isSearching={isSearching}
            setIsSearching={setIsSearching}
            matches={matches}
            currentMatchIndex={currentMatchIndex}
            onKeyDown={handleSearchInputKeyDown}
            onPrevMatch={goToPrevMatch}
            onNextMatch={goToNextMatch}
            onClose={() => setIsSearchOpen(false)}
          />
        )}

        {pdfDoc && !error && (
          <ViewerThumbnails
            pdfDoc={pdfDoc}
            fileName={fileName}
            numPages={numPages}
            pageSizes={pageSizes}
            currentPage={currentPage}
            viewRotation={viewRotation}
            showThumbnails={railVisible}
            mobileThumbnailsOpen={mobileThumbnailsOpen}
            setMobileThumbnailsOpen={setMobileThumbnailsOpen}
            jumpToPage={jumpToPage}
            onPointerEnter={handleControlsPointerEnter}
            onPointerLeave={handleControlsPointerLeave}
            onFocus={handleControlsFocus}
            onBlur={handleControlsBlur}
            onThumbnailScroll={() => {
              if (isFullscreen) {
                revealControlsTemporarily(3000);
              }
            }}
          />
        )}

        <ViewerPagesView
          pdfDoc={pdfDoc}
          fileName={fileName}
          numPages={numPages}
          pageSizes={pageSizes}
          viewRotation={viewRotation}
          isLoading={isLoading}
          error={error}
          scrollRootRef={scrollRootRef}
          pagesWrapperRef={pagesWrapperRef}
          isFitToWidth={isFitToWidth}
          effectiveScale={effectiveScale}
          onScroll={handleScroll}
          onOpenClick={() => void handleOpenClick()}
          onFilesDroppedStart={() => setLoading(true)}
          onFilesDropped={handleFilesDropped}
          onReturnHome={() => void handleReturnHome()}
          onDoubleClickPage={toggleFitOrZoom}
          searchQuery={searchQuery}
          matches={matches}
          currentMatchIndex={currentMatchIndex}
          selectedMatch={selectedMatch}
          linkService={linkService}
          allowCopying={allowCopying}
        />
      </div>

      <ViewerSelectionMenu
        containerRef={shellRef}
        currentPage={currentPage}
        allowCopying={allowCopying}
        onSelectAllPage={selectCurrentPageText}
        selectAllSignal={selectAllSignal}
        isFullscreen={isFullscreen}
      />

      {passwordPrompt && (
        <PasswordDialog
          fileName={passwordPrompt.fileName}
          isIncorrect={passwordPrompt.isIncorrect}
          isSubmitting={passwordPrompt.isSubmitting}
          onSubmit={submitPassword}
          onCancel={cancelPassword}
        />
      )}
    </div>
  );
}
