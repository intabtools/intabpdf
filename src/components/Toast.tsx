import type { ReactNode } from 'react';
import type { ToastTone } from './toastContextDef';
import './toast.css';

interface ToastProps {
  message: string;
  tone?: ToastTone;
}

export default function Toast({ message, tone = 'neutral' }: ToastProps): ReactNode {
  const className = tone === 'neutral' ? 'intab-toast' : `intab-toast intab-toast--${tone}`;
  return (
    <div className={className} role="status" aria-live="polite">
      <span className="intab-toast-msg">{message}</span>
    </div>
  );
}
