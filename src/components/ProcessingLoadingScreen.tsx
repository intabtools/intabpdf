// Full-screen file-processing loader for heavy operations (merging, compressing, image conversion, etc.).
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { normalizeLoadingProgress, type LoadingProgress } from './loadingOperations';
import './processing.css';

export interface ProcessingLoadingScreenProps {
  message?: string;
  description?: string;
  progress?: LoadingProgress | null;
  className?: string;
  onCancel?: () => void;
}

export default function ProcessingLoadingScreen({
  message = 'Processing PDF…',
  description,
  progress,
  className = '',
  onCancel,
}: ProcessingLoadingScreenProps): ReactNode {
  const [isCancelling, setIsCancelling] = useState(false);
  const normalizedProgress = normalizeLoadingProgress(progress);
  const screenRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    (isCancelling ? screenRef.current : cancelRef.current ?? screenRef.current)?.focus();
  }, [isCancelling, onCancel]);

  const handleCancel = useCallback(() => {
    if (isCancelling || !onCancel) return;
    setIsCancelling(true);
    try {
      onCancel();
    } catch (err) {
      console.error('Cancellation error:', err);
    }
  }, [isCancelling, onCancel]);

  useEffect(() => {
    if (typeof window === 'undefined' || !onCancel) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && e.code !== 'BrowserBack') {
        e.preventDefault();
        e.stopPropagation();
        handleCancel();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleCancel, onCancel]);

  return (
    <div
      className={`processing-full-loading-screen ${className}`}
      ref={screenRef}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        event.preventDefault();
        if (!isCancelling) cancelRef.current?.focus();
      }}
      role="status"
      aria-live="polite"
    >
      <div className="processing-loading-view">
        <div className="processing-loading-spinner" aria-hidden="true">
          <svg viewBox="0 0 52 52" className="processing-spinner-svg">
            {/* Outer Track */}
            <circle
              className="processing-spinner-track"
              cx="26"
              cy="26"
              r="20"
              fill="none"
              strokeWidth="3.5"
            />
            {/* Outer Orbit Arc */}
            <circle
              className="processing-spinner-arc"
              cx="26"
              cy="26"
              r="20"
              fill="none"
              strokeWidth="3.5"
            />
            {/* Inner Counter-Orbit Arc */}
            <circle
              className="processing-spinner-inner"
              cx="26"
              cy="26"
              r="12"
              fill="none"
              strokeWidth="2.5"
            />
          </svg>
        </div>
        <div className="processing-loading-copy">
          <span className="processing-loading-text">{message}</span>
          {description && <p className="processing-loading-description">{description}</p>}
        </div>
        {normalizedProgress && (
          <div className="processing-progress">
            <div
              className="processing-progress-track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={normalizedProgress.percent}
              aria-label={message}
            >
              <div
                className="processing-progress-fill"
                style={{ width: `${normalizedProgress.percent}%` }}
              />
            </div>
            <div className="processing-progress-meta">
              <span>{normalizedProgress.label ?? `${normalizedProgress.current} of ${normalizedProgress.total}`}</span>
              <span className="processing-progress-percent">{normalizedProgress.percent}%</span>
            </div>
          </div>
        )}
        {onCancel && (
          <button
            type="button"
            ref={cancelRef}
            className="processing-cancel-btn"
            onClick={handleCancel}
            disabled={isCancelling}
            aria-label="Cancel processing"
          >
            {isCancelling ? 'Cancelling…' : 'Cancel'}
          </button>
        )}
      </div>
    </div>
  );
}
