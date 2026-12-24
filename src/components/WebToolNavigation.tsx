// Shared web-only two-stage tool navigation loading feedback.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getPlatformType } from '../platform';
import { LOADING_ANTI_FLASH_DELAY_MS } from '../hooks/useLoadingStage';
import PaperOrbit from './PaperOrbit';
import {
  WebToolNavigationContext,
  getDestinationLabel,
  isWebPreloadablePath,
  preloadRouteModule,
  type WebNavError,
  type WebNavPending,
} from './webToolNavigationDef';

// Subtle delay avoids flashing a spinner on warm-cache or instant imports.
export const CARD_SPINNER_DELAY_MS = 40;

export function WebWorkspaceLoader({
  label,
  error,
  onRetry,
  onDismiss,
}: {
  label: string;
  error?: string | null;
  onRetry?: () => void;
  onDismiss?: () => void;
}): ReactNode {
  if (error) {
    return (
      <div className="web-ws-loader" role="alert">
        <div className="web-ws-loader-error">
          <b>Could not load {label}</b>
          <p>{error}</p>
          <div className="web-ws-loader-actions">
            {onRetry && (
              <button type="button" className="cta" onClick={onRetry}>
                Retry
              </button>
            )}
            {onDismiss && (
              <button type="button" className="btn btn-secondary" onClick={onDismiss}>
                All tools
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="web-ws-loader" role="status" aria-live="polite" aria-busy="true">
      <div className="web-ws-loader-anchor">
        <PaperOrbit size={72} />
      </div>
      <p className="web-ws-loader-label">Loading {label}…</p>
    </div>
  );
}

export function WebToolNavigationProvider({ children }: { children: ReactNode }): ReactNode {
  const enabled = getPlatformType() === 'web';
  const navigate = useNavigate();
  const location = useLocation();
  const [pending, setPending] = useState<WebNavPending | null>(null);
  const [error, setError] = useState<WebNavError | null>(null);
  const requestIdRef = useRef(0);
  const spinnerTimerRef = useRef<number | null>(null);
  const workspaceTimerRef = useRef<number | null>(null);
  const pendingPathRef = useRef<string | null>(null);
  const lastLocationKeyRef = useRef(location.key);

  const clearTimers = useCallback(() => {
    if (spinnerTimerRef.current !== null) {
      window.clearTimeout(spinnerTimerRef.current);
      spinnerTimerRef.current = null;
    }
    if (workspaceTimerRef.current !== null) {
      window.clearTimeout(workspaceTimerRef.current);
      workspaceTimerRef.current = null;
    }
  }, []);

  const cancelNavigation = useCallback(() => {
    requestIdRef.current += 1;
    pendingPathRef.current = null;
    clearTimers();
    setPending(null);
    setError(null);
  }, [clearTimers]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  // Cancel any in-flight preload if the user navigates elsewhere (Back/Forward/header link).
  useEffect(() => {
    if (lastLocationKeyRef.current !== location.key) {
      lastLocationKeyRef.current = location.key;
      if (pendingPathRef.current !== null || error !== null) {
        requestIdRef.current += 1;
        pendingPathRef.current = null;
        clearTimers();
        const resetTimer = window.setTimeout(() => {
          setPending(null);
          setError(null);
        }, 0);
        return () => window.clearTimeout(resetTimer);
      }
    }
  }, [location.key, error, clearTimers]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const startLoad = useCallback(
    (path: string, explicitLabel?: string): boolean => {
      if (!enabled || !isWebPreloadablePath(path)) return false;
      if (pendingPathRef.current === path) return true;
      if (location.pathname === path) return true;

      clearTimers();
      const label = getDestinationLabel(path, explicitLabel);
      const id = ++requestIdRef.current;
      pendingPathRef.current = path;
      setError(null);
      setPending({ path, label, stage: 'activating' });

      spinnerTimerRef.current = window.setTimeout(() => {
        spinnerTimerRef.current = null;
        if (requestIdRef.current !== id) return;
        setPending((prev) => (prev && prev.path === path ? { ...prev, stage: 'spinner' } : prev));
      }, CARD_SPINNER_DELAY_MS);

      workspaceTimerRef.current = window.setTimeout(() => {
        workspaceTimerRef.current = null;
        if (requestIdRef.current !== id) return;
        setPending((prev) => (prev && prev.path === path ? { ...prev, stage: 'workspace' } : prev));
      }, LOADING_ANTI_FLASH_DELAY_MS);

      preloadRouteModule(path).then(
        () => {
          if (requestIdRef.current !== id) return;
          clearTimers();
          pendingPathRef.current = null;
          setPending(null);
          setError(null);
          navigate(path);
        },
        (err: unknown) => {
          if (requestIdRef.current !== id) return;
          clearTimers();
          pendingPathRef.current = null;
          setPending(null);
          const detail = err instanceof Error && err.message ? err.message : 'Network or module loading failed.';
          setError({ path, label, message: `Check your connection and try again. (${detail})` });
        },
      );

      return true;
    },
    [enabled, location.pathname, clearTimers, navigate],
  );

  const retryNavigation = useCallback(() => {
    if (!error) return;
    const { path, label } = error;
    startLoad(path, label);
  }, [error, startLoad]);

  const value = useMemo(
    () => ({
      enabled,
      pending: enabled ? pending : null,
      error: enabled ? error : null,
      navigateToTool: startLoad,
      cancelNavigation,
      retryNavigation,
      clearError,
    }),
    [enabled, pending, error, startLoad, cancelNavigation, retryNavigation, clearError],
  );

  const announcement =
    enabled && pending
      ? pending.stage === 'workspace'
        ? `Loading ${pending.label}…`
        : pending.stage === 'spinner'
          ? `Opening ${pending.label}…`
          : ''
      : '';

  return (
    <WebToolNavigationContext.Provider value={value}>
      {children}
      {enabled && (
        <span className="web-nav-sr-only" aria-live="polite" aria-atomic="true">
          {announcement}
        </span>
      )}
    </WebToolNavigationContext.Provider>
  );
}
