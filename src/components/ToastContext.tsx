import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import Toast from './Toast';
import { ToastContext } from './toastContextDef';
import type { ToastTone } from './toastContextDef';

interface ToastState {
  message: string;
  tone: ToastTone;
}

export function ToastProvider({ children }: { children: ReactNode }): ReactNode {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const showToast = useCallback((message: string, duration = 2500, tone: ToastTone = 'neutral') => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    setToast({ message, tone });
    timerRef.current = setTimeout(() => {
      setToast(null);
      timerRef.current = null;
    }, duration);
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {toast && <Toast message={toast.message} tone={toast.tone} />}
    </ToastContext.Provider>
  );
}
