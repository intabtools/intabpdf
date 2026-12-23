import { createContext } from 'react';

export type ToastTone = 'neutral' | 'info' | 'success' | 'warning' | 'error';

export interface ToastContextType {
  showToast: (message: string, duration?: number, tone?: ToastTone) => void;
}

export const ToastContext = createContext<ToastContextType | null>(null);
