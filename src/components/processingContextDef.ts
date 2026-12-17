// Context definition for the global file-processing loader across InTabPDF.
import { createContext } from 'react';
import type { LoadingOperationDescriptor, LoadingProgress } from './loadingOperations';

export interface ProcessingContextType {
  isProcessing: boolean;
  feedback?: 'pending' | 'inline' | 'full';
  isCancelling?: boolean;
  message: string;
  description?: string;
  progress?: LoadingProgress | null;
  startProcessing: (messageOrConfig: string | LoadingOperationDescriptor) => number;
  stopProcessing: (requestId: number) => void;
  runWithProcessing: <T>(
    messageOrConfig: string | LoadingOperationDescriptor,
    task: (
      signal: AbortSignal,
      updateMessage: (message: string) => void,
      updateProgress?: (progress: LoadingProgress | null) => void,
    ) => Promise<T>,
    controller?: AbortController,
  ) => Promise<T>;
  cancelProcessing?: () => void;
  cancelHandler?: (() => void) | null;
}

export const ProcessingContext = createContext<ProcessingContextType | null>(null);
