import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getPlatformType, platform, type OpenedFile } from '../platform';
import { useToast } from '../hooks/useToast';
import type { PageSize, PdfDocument } from './renderPage';
import {
  ViewerContext,
  resolveViewerNavigationTarget,
  type ExternalFileGuard,
} from './viewerContextDef';
import type { ViewRotation } from './types';

const destroyingDocs = new WeakSet<object>();

async function safelyDestroyPdf(doc: PdfDocument): Promise<void> {
  if (!doc || destroyingDocs.has(doc)) return;
  destroyingDocs.add(doc);
  try {
    const { destroyPdf } = await import('./renderPage');
    await destroyPdf(doc).catch(() => undefined);
  } catch {
    // Ignore dynamic import failure during teardown
  }
}

export function ViewerProvider({ children }: { children: ReactNode }) {
  const { showToast } = useToast();
  const [currentFile, setCurrentFile] = useState<OpenedFile | null>(null);
  const [initialHasPending] = useState(() => platform.hasPendingFile?.() ?? false);
  const [isLoading, setIsLoading] = useState(initialHasPending);
  const location = useLocation();
  const locationRef = useRef(location);
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  const externalFileGuardRef = useRef<ExternalFileGuard | null>(null);
  const setExternalFileGuard = useCallback((guard: ExternalFileGuard | null) => {
    externalFileGuardRef.current = guard;
  }, []);

  // Preserved viewer document & reading session state across navigation
  const [activePdfDoc, setActivePdfDoc] = useState<PdfDocument | null>(null);
  const [activeDocFile, setActiveDocFile] = useState<OpenedFile | null>(null);
  const [activeFileName, setActiveFileName] = useState('');
  const [activePageSizes, setActivePageSizes] = useState<PageSize[]>([]);
  const [savedAllowCopying, setSavedAllowCopying] = useState(true);
  const [savedCurrentPage, setSavedCurrentPage] = useState(1);
  const [savedZoom, setSavedZoom] = useState(100);
  const [savedIsFitToWidth, setSavedIsFitToWidth] = useState(true);
  const [savedViewRotation, setSavedViewRotation] = useState<ViewRotation>(0);

  const activePdfDocRef = useRef<PdfDocument | null>(null);
  const activeDocFileRef = useRef<OpenedFile | null>(null);
  useEffect(() => {
    activePdfDocRef.current = activePdfDoc;
  }, [activePdfDoc]);
  useEffect(() => {
    activeDocFileRef.current = activeDocFile;
  }, [activeDocFile]);

  // Clean up PDF.js document when ViewerProvider unmounts (e.g. app shutdown or test tear-down)
  useEffect(() => {
    return () => {
      if (activePdfDocRef.current) {
        void safelyDestroyPdf(activePdfDocRef.current);
      }
    };
  }, []);

  useEffect(() => {
    locationRef.current = location;
  }, [location]);

  useEffect(() => {
    navigateRef.current = navigate;
  }, [navigate]);

  const coldStartHandledRef = useRef(false);

  const navigateToViewer = useCallback(
    (nav: (to: string) => void) => {
      const target = resolveViewerNavigationTarget(
        locationRef.current.pathname,
        locationRef.current.search,
        typeof window !== 'undefined' ? window.location.search : '',
      );
      if (target) {
        nav(target);
      }
    },
    [],
  );

  // On cold start with pending file, immediately navigate to viewer exactly once
  useEffect(() => {
    if (initialHasPending && !coldStartHandledRef.current && getPlatformType() !== 'web') {
      coldStartHandledRef.current = true;
      navigateToViewer(navigate);
    }
  }, [initialHasPending, navigate, navigateToViewer]);

  // Listen to platform file open events (e.g. Electron file associations, Android intent, drag onto dock)
  useEffect(() => {
    const applyOpenedFile = (file: OpenedFile) => {
      const prev = activePdfDocRef.current;
      if (prev) {
        activePdfDocRef.current = null;
        void safelyDestroyPdf(prev);
      }
      activeDocFileRef.current = null;
      setActivePdfDoc(null);
      setActiveDocFile(null);
      setActiveFileName('');
      setActivePageSizes([]);
      setSavedAllowCopying(true);
      setSavedCurrentPage(1);
      setSavedViewRotation(0);
      setIsLoading(true);
      setCurrentFile(file);
      if (getPlatformType() !== 'web') {
        navigateToViewer(navigateRef.current);
      }
    };

    const unsubStart = platform.onFileOpenStart?.(() => {
      // Do not hide an unsaved Editor session under PdfLoadingScreen while reading incoming OS files.
      if (externalFileGuardRef?.current) return;
      setIsLoading(true);
      if (getPlatformType() !== 'web') {
        navigateToViewer(navigateRef.current);
      }
    });
    const unsubOpened = platform.onFileOpened((file) => {
      const guard = externalFileGuardRef?.current;
      if (guard) {
        guard({ file, onProceed: () => applyOpenedFile(file) });
        return;
      }
      applyOpenedFile(file);
    });
    const unsubError = platform.onFileOpenError?.((message) => {
      if (externalFileGuardRef.current) {
        externalFileGuardRef.current({ onProceed: () => {} });
        return;
      }
      setIsLoading(false);
      if (activePdfDocRef.current) {
        showToast(message || 'Could not open this PDF.', undefined, 'error');
      }
      if (getPlatformType() !== 'web') {
        navigateToViewer(navigateRef.current);
      }
    });
    const unsubCancel = platform.onFileOpenCancel?.(() => {
      setIsLoading(false);
    });
    return () => {
      unsubStart?.();
      unsubOpened();
      unsubError?.();
      unsubCancel?.();
    };
  }, [externalFileGuardRef, navigateToViewer, showToast]);

  const loadFile = useCallback(
    (file: OpenedFile) => {
      const prev = activePdfDocRef.current;
      if (prev) {
        activePdfDocRef.current = null;
        void safelyDestroyPdf(prev);
      }
      activeDocFileRef.current = null;
      setActivePdfDoc(null);
      setActiveDocFile(null);
      setActiveFileName('');
      setActivePageSizes([]);
      setSavedAllowCopying(true);
      setSavedCurrentPage(1);
      setSavedViewRotation(0);
      setIsLoading(true);
      setCurrentFile(file);
      if (import.meta.env.DEV || getPlatformType() !== 'web') {
        navigateToViewer(navigate);
      }
    },
    [navigate, navigateToViewer]
  );

  const saveViewerDocument = useCallback(
    (doc: PdfDocument, file: OpenedFile, pageSizes: PageSize[], allowCopying = true) => {
      const prev = activePdfDocRef.current;
      if (prev && prev !== doc) {
        activePdfDocRef.current = null;
        void safelyDestroyPdf(prev);
      }
      activePdfDocRef.current = doc;
      activeDocFileRef.current = file;
      setActivePdfDoc(doc);
      setActiveDocFile(file);
      setCurrentFile(file);
      setActiveFileName(file.name);
      setActivePageSizes(pageSizes);
      setSavedAllowCopying(allowCopying);
      if (prev !== doc) {
        setSavedCurrentPage(1);
        setSavedViewRotation(0);
      }
    },
    []
  );

  const updateReadingState = useCallback(
    (state: { currentPage?: number; zoom?: number; isFitToWidth?: boolean; viewRotation?: ViewRotation }) => {
      if (state.currentPage !== undefined) {
        setSavedCurrentPage(state.currentPage);
      }
      if (state.zoom !== undefined) {
        setSavedZoom(state.zoom);
      }
      if (state.isFitToWidth !== undefined) {
        setSavedIsFitToWidth(state.isFitToWidth);
      }
      if (state.viewRotation !== undefined) {
        setSavedViewRotation(state.viewRotation);
      }
    },
    []
  );

  const clearDocumentSession = useCallback(async () => {
    const doc = activePdfDocRef.current;
    activePdfDocRef.current = null;
    activeDocFileRef.current = null;
    setActiveDocFile(null);
    if (doc) {
      await safelyDestroyPdf(doc);
    }
    setActivePdfDoc(null);
    setCurrentFile(null);
    setActiveFileName('');
    setActivePageSizes([]);
    setSavedAllowCopying(true);
    setSavedCurrentPage(1);
    setSavedZoom(100);
    setSavedIsFitToWidth(true);
    setSavedViewRotation(0);
  }, []);

  const openPdfPicker = useCallback(
    async (onStart?: (fileName: string) => void): Promise<OpenedFile | null> => {
      try {
        const file = await platform.pickPdfFile((fileName) => {
          setIsLoading(true);
          if (getPlatformType() !== 'web') {
            navigateToViewer(navigate);
          }
          onStart?.(fileName);
        });
        if (file) {
          loadFile(file);
        } else {
          setIsLoading(false);
        }
        return file;
      } catch {
        setIsLoading(false);
        console.error('Failed to pick PDF file.');
        return null;
      }
    },
    [loadFile, navigate, navigateToViewer]
  );

  const value = useMemo(
    () => ({
      currentFile,
      setCurrentFile,
      openPdfPicker,
      loadFile,
      isLoading,
      setIsLoading,
      pdfDoc: activePdfDoc,
      activeDocFile,
      fileName: activeFileName,
      pageSizes: activePageSizes,
      allowCopying: savedAllowCopying,
      currentPage: savedCurrentPage,
      zoom: savedZoom,
      isFitToWidth: savedIsFitToWidth,
      viewRotation: savedViewRotation,
      saveViewerDocument,
      updateReadingState,
      clearDocumentSession,
      setExternalFileGuard,
    }),
    [
      currentFile,
      openPdfPicker,
      loadFile,
      isLoading,
      activePdfDoc,
      activeDocFile,
      activeFileName,
      activePageSizes,
      savedAllowCopying,
      savedCurrentPage,
      savedZoom,
      savedIsFitToWidth,
      savedViewRotation,
      saveViewerDocument,
      updateReadingState,
      clearDocumentSession,
      setExternalFileGuard,
    ]
  );

  return (
    <ViewerContext.Provider value={value}>
      {children}
    </ViewerContext.Provider>
  );
}
