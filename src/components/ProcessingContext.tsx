// Provider managing global file-processing loading state, operation descriptors, and genuine progress.
import { useLoadingStage } from '../hooks/useLoadingStage';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ProcessingContext, type ProcessingContextType } from './processingContextDef';
import {
  normalizeLoadingDescriptor,
  type LoadingOperationDescriptor,
  type LoadingProgress,
} from './loadingOperations';

export function ProcessingProvider({ children }: { children: ReactNode }) {
  const [importDescriptor, setImportDescriptor] = useState<LoadingOperationDescriptor | null>(null);
  const [operationDescriptor, setOperationDescriptor] = useState<LoadingOperationDescriptor | null>(null);
  const [progress, setProgress] = useState<LoadingProgress | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelHandler, setCancelHandlerState] = useState<(() => void) | null>(null);
  const importRequestId = useRef(0);
  const activeController = useRef<AbortController | null>(null);

  const cancelProcessing = useCallback(() => {
    activeController.current?.abort();
  }, []);

  const startProcessing = useCallback((messageOrConfig: string | LoadingOperationDescriptor): number => {
    const id = ++importRequestId.current;
    setImportDescriptor(normalizeLoadingDescriptor(messageOrConfig));
    return id;
  }, []);

  const stopProcessing = useCallback((id: number) => {
    if (id === importRequestId.current) setImportDescriptor(null);
  }, []);

  const runWithProcessing = useCallback(
    async <T,>(
      messageOrConfig: string | LoadingOperationDescriptor,
      task: (
        signal: AbortSignal,
        updateMessage: (message: string) => void,
        updateProgress?: (progress: LoadingProgress | null) => void,
      ) => Promise<T>,
      controller = new AbortController(),
    ): Promise<T> => {
      if (activeController.current) {
        throw new Error('Another operation is already in progress. Please wait for it to complete or cancel it.');
      }
      controller.signal.throwIfAborted();
      activeController.current = controller;
      const onAbort = () => setIsCancelling(true);
      controller.signal.addEventListener('abort', onAbort, { once: true });
      setOperationDescriptor(normalizeLoadingDescriptor(messageOrConfig));
      setProgress(null);
      setIsCancelling(false);
      setCancelHandlerState(() => () => {
        if (activeController.current === controller) controller.abort();
      });

      try {
        // Yield once for input and cancellation before potentially synchronous work.
        await new Promise((resolve) => setTimeout(resolve, 0));
        controller.signal.throwIfAborted();
        const result = await task(
          controller.signal,
          (message) => {
            if (activeController.current === controller && !controller.signal.aborted) {
              setOperationDescriptor((prev) => (prev ? { ...prev, message } : null));
            }
          },
          (nextProgress) => {
            if (activeController.current === controller && !controller.signal.aborted) {
              setProgress(nextProgress);
            }
          },
        );
        controller.signal.throwIfAborted();
        return result;
      } finally {
        controller.signal.removeEventListener('abort', onAbort);
        activeController.current = null;
        setOperationDescriptor(null);
        setProgress(null);
        setIsCancelling(false);
        setCancelHandlerState(null);
      }
    }, []
  );

  const activeDescriptor = operationDescriptor ?? importDescriptor;
  const delayed = useLoadingStage(activeDescriptor !== null && !activeDescriptor.immediate);
  const feedback = activeDescriptor?.immediate ? 'full' : delayed;
  const activeProgress = operationDescriptor ? progress : null;

  const value = useMemo<ProcessingContextType>(() => ({
    isProcessing: activeDescriptor !== null,
    feedback,
    isCancelling,
    message: activeDescriptor?.message ?? 'Processing PDF…',
    description: activeDescriptor?.description,
    progress: activeProgress,
    startProcessing,
    stopProcessing,
    runWithProcessing,
    cancelProcessing,
    cancelHandler,
  }), [
    activeDescriptor, activeProgress, feedback, isCancelling, startProcessing, stopProcessing,
    runWithProcessing, cancelProcessing, cancelHandler,
  ]);

  return (
    <ProcessingContext.Provider value={value}>
      {children}
    </ProcessingContext.Provider>
  );
}
