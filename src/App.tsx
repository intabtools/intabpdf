import { Component, Suspense, lazy, useContext, useEffect } from 'react';
import type { ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import ShellContainer from './components/ShellContainer';
import { ToastProvider } from './components/ToastContext';
import { ProcessingProvider } from './components/ProcessingContext';
import { ProcessingContext } from './components/processingContextDef';
import { FileConflictProvider } from './components/FileConflictDialog';
import { SaveRecoveryProvider } from './components/SaveRecoveryDialog';
import { ViewerProvider } from './viewer/ViewerContext';
import { ViewerContext } from './viewer/viewerContextDef';
import { getInitialDestination, isScreenEnabled, resolveDestination } from './config/screens';
import { getPlatformType } from './platform';
import { setKeepScreenAwake } from './platform/screenAwake';

import HomePage from './pages/HomePage';

// On-demand lazy-loaded secondary screens; HomePage loads eagerly for instant initial paint
const EditorPage = import.meta.env.DEV ? lazy(() => import('./editor/EditorPage')) : null;
const ViewerPage = lazy(() => import('./viewer/ViewerPage'));
const AboutPage = lazy(() => import('./pages/AboutPage'));
const ToolPage = lazy(() => import('./pages/ToolPage'));

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ScreenErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="cnt" style={{ padding: '32px 16px' }}>
          <div className="card busy" style={{ padding: '36px 20px', textAlign: 'center' }}>
            <b style={{ fontSize: '18px' }}>Failed to load screen</b>
            <p className="lede" style={{ margin: '8px 0 20px' }}>
              {this.state.error?.message || 'An unexpected loading error occurred.'}
            </p>
            <button
              type="button"
              className="cta"
              onClick={() => {
                this.setState({ hasError: false, error: null });
                window.location.reload();
              }}
            >
              Reload application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function PageSuspenseFallback() {
  return (
    <div
      className="cnt"
      style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        minHeight: '260px',
        padding: '32px',
      }}
    >
      <div className="spin" />
    </div>
  );
}

function ToolRouteGuard() {
  const location = useLocation();
  const platform = getPlatformType();
  const resolved = resolveDestination(location.pathname, platform);

  if (resolved !== location.pathname) {
    return <Navigate to={resolved} replace />;
  }

  return <ToolPage key={location.pathname} />;
}

function ScreenAwakeSync(): null {
  const processing = useContext(ProcessingContext);
  const viewer = useContext(ViewerContext);
  const isBusy = Boolean(processing?.isProcessing || viewer?.isLoading);

  useEffect(() => {
    void setKeepScreenAwake(isBusy);
  }, [isBusy]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const rafId = window.requestAnimationFrame(() => {
      const nativeBridge = (window as Window & {
        NativeIntent?: { notifyInitialUiReady?: () => void };
      }).NativeIntent;
      nativeBridge?.notifyInitialUiReady?.();
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    return () => {
      void setKeepScreenAwake(false);
    };
  }, []);

  return null;
}

export default function App(): ReactNode {
  const platform = getPlatformType();
  const initialDest = getInitialDestination(platform);

  return (
    <ToastProvider>
      <ProcessingProvider>
        <FileConflictProvider>
          <SaveRecoveryProvider>
            <ViewerProvider>
            <ScreenAwakeSync />
            <ShellContainer>
              <ScreenErrorBoundary>
                <Suspense fallback={<PageSuspenseFallback />}>
                  <Routes>
                    {EditorPage && <Route path="/editor" element={<EditorPage />} />}
                    <Route
                      path="/"
                      element={
                        !isScreenEnabled('home', platform) ? (
                          <Navigate to={initialDest} replace />
                        ) : initialDest !== '/' ? (
                          <Navigate to={initialDest} replace />
                        ) : (
                          <HomePage />
                        )
                      }
                    />
                    <Route
                      path="/viewer"
                      element={
                        isScreenEnabled('viewer', platform) ? (
                          <ViewerPage />
                        ) : (
                          <Navigate to={initialDest} replace />
                        )
                      }
                    />
                    <Route
                      path="/about"
                      element={
                        isScreenEnabled('about', platform) ? (
                          <AboutPage />
                        ) : (
                          <Navigate to={initialDest} replace />
                        )
                      }
                    />
                    <Route
                      path="/tool/:toolId"
                      element={
                        isScreenEnabled('tool', platform) ? (
                          <ToolRouteGuard />
                        ) : (
                          <Navigate to={initialDest} replace />
                        )
                      }
                    />
                    <Route path="*" element={<Navigate to={initialDest} replace />} />
                  </Routes>
                </Suspense>
              </ScreenErrorBoundary>
            </ShellContainer>
            </ViewerProvider>
          </SaveRecoveryProvider>
        </FileConflictProvider>
      </ProcessingProvider>
    </ToastProvider>
);
}
