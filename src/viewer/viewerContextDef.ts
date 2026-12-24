import { createContext } from 'react';
import type { OpenedFile } from '../platform';
import type { PageSize, PdfDocument } from './renderPage';
import type { ViewRotation } from './types';

export type ExternalFileGuard = (incoming: {
  file?: OpenedFile;
  onProceed: () => void;
}) => void;

export interface ViewerContextType {
  currentFile: OpenedFile | null;
  setCurrentFile: (file: OpenedFile | null) => void;
  openPdfPicker: (onStart?: (fileName: string) => void) => Promise<OpenedFile | null>;
  loadFile: (file: OpenedFile) => void;
  isLoading: boolean;
  setIsLoading: (loading: boolean) => void;

  // Preserved viewer document & reading session state across navigation
  pdfDoc?: PdfDocument | null;
  activeDocFile?: OpenedFile | null;
  fileName?: string;
  pageSizes?: PageSize[];
  allowCopying?: boolean;
  currentPage?: number;
  zoom?: number;
  isFitToWidth?: boolean;
  viewRotation?: ViewRotation;
  saveViewerDocument?: (
    doc: PdfDocument,
    file: OpenedFile,
    pageSizes: PageSize[],
    allowCopying?: boolean,
  ) => void;
  updateReadingState?: (state: {
    currentPage?: number;
    zoom?: number;
    isFitToWidth?: boolean;
    viewRotation?: ViewRotation;
  }) => void;
  clearDocumentSession?: () => Promise<void>;
  setExternalFileGuard?: (guard: ExternalFileGuard | null) => void;
}

export const ViewerContext = createContext<ViewerContextType | null>(null);

export function resolveViewerNavigationTarget(
  routerPathname: string,
  routerSearch: string,
  windowSearch = '',
): string | null {
  if (routerPathname === '/viewer' || routerPathname.startsWith('/viewer/')) {
    return null;
  }
  const search = routerSearch || windowSearch || '';
  return `/viewer${search}`;
}
