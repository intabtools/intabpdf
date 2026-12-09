// Provider managing global file-processing loading state, accurate messages, and stale request protection.
import { useCallback, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ProcessingContext, type ProcessingContextType } from './processingContextDef';

export function ProcessingProvider({ children }: { children: ReactNode }) {
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [operationMessage, setOperationMessage] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelHandler, setCancelHandlerState] = useState<(() => void) | null>(null);
  const importRequestId = useRef(0);
  const activeController = useRef<AbortController | null>(null);

  const cancelProcessing = useCallback(() => {
    activeController.current?.abort();
  }, []);

  const startProcessing = useCallback((msg: string): number => {
    const id = ++importRequestId.current;
    setImportMessage(msg);
    return id;
  }, []);

  const stopProcessing = useCallback((id: number) => {
    if (id === importRequestId.current) setImportMessage(null);
  }, []);

  const runWithProcessing = useCallback(
    async <T,>(
      msg: string,
      task: (signal: AbortSignal, updateMessage: (message: string) => void) => Promise<T>,
      controller = new AbortController(),
    ): Promise<T> => {
      if (activeController.current) {
        throw new Error('Another operation is already in progress. Please wait for it to complete or cancel it.');
      }
      controller.signal.throwIfAborted();
      activeController.current = controller;
      const onAbort = () => setIsCancelling(true);
      controller.signal.addEventListener('abort', onAbort, { once: true });
      setOperationMessage(msg);
      setIsCancelling(false);
      setCancelHandlerState(() => () => {
        if (activeController.current === controller) controller.abort();
      });

      try {
        // Let the shell paint the loader before starting the operation.
        await new Promise((resolve) => setTimeout(resolve, 0));
        controller.signal.throwIfAborted();
        const result = await task(controller.signal, (message) => {
          if (activeController.current === controller && !controller.signal.aborted) {
            setOperationMessage(message);
          }
        });
        controller.signal.throwIfAborted();
        return result;
      } finally {
        controller.signal.removeEventListener('abort', onAbort);
        activeController.current = null;
        setOperationMessage(null);
        setIsCancelling(false);
        setCancelHandlerState(null);
      }
    }, []
  );

  const value = useMemo<ProcessingContextType>(() => ({
    isProcessing: operationMessage !== null || importMessage !== null,
    isCancelling,
    message: operationMessage ?? importMessage ?? 'Processing PDF…',
    startProcessing,
    stopProcessing,
    runWithProcessing,
    cancelProcessing,
    cancelHandler,
  }), [
    operationMessage, importMessage, isCancelling, startProcessing, stopProcessing,
    runWithProcessing, cancelProcessing, cancelHandler,
  ]);

  return (
    <ProcessingContext.Provider value={value}>
      {children}
    </ProcessingContext.Provider>
  );
}
