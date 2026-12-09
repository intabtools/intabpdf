// Context definition for the global file-processing loader across InTabPDF.
import { createContext } from 'react';

export interface ProcessingContextType {
  isProcessing: boolean;
  isCancelling?: boolean;
  message: string;
  startProcessing: (message: string) => number;
  stopProcessing: (requestId: number) => void;
  runWithProcessing: <T>(
    message: string,
    task: (signal: AbortSignal, updateMessage: (message: string) => void) => Promise<T>,
    controller?: AbortController,
  ) => Promise<T>;
  cancelProcessing?: () => void;
  cancelHandler?: (() => void) | null;
}

export const ProcessingContext = createContext<ProcessingContextType | null>(null);
