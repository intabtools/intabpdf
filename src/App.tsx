import { Activity, Component, Suspense, lazy, useCallback, useContext, useEffect, useState } from 'react';
import type { Session } from './editor/prepare';
import type { ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import ShellContainer from './components/ShellContainer';
import { ToastProvider } from './components/ToastContext';
import { ProcessingProvider } from './components/ProcessingContext';
import { ProcessingContext } from './components/processingContextDef';
import { FileConflictProvider } from './components/FileConflictDialog';
import { SaveRecoveryProvider } from './components/SaveRecoveryDialog';
import { ViewerProvider } from './viewer/ViewerContext';
import { ViewerContext } from './viewer/viewerContextDef';
import { getInitialDestination, isScreenEnabled, resolveDestination } from './config/screens';
import { EDITOR_ENABLED } from './config/features';
import { getPlatformType } from './platform';
import { setKeepScreenAwake } from './platform/screenAwake';

import { useLoadingStage } from './hooks/useLoadingStage';
import ProcessingLoadingScreen from './components/ProcessingLoadingScreen';
import { WebToolNavigationProvider, WebWorkspaceLoader } from './components/WebToolNavigation';
import {
  getDestinationLabel,
  loadEditorPage,
  loadToolPage,
  loadViewerPage,
} from './components/webToolNavigationDef';
import HomePage from './pages/HomePage';

// On-demand lazy-loaded secondary screens; HomePage loads eagerly for instant initial paint
const EditorPage = EDITOR_ENABLED ? lazy(loadEditorPage) : null;
const ViewerPage = lazy(loadViewerPage);
import AboutPage from './pages/AboutPage';
import GuidePage from './pages/GuidePage';
import { CONTENT_PAGE_LIST } from './web/contentPages';
const ToolPage = lazy(loadToolPage);

// A Viewer-initiated edit keeps the reader's DOM and React state, while
// Activity disconnects shortcuts, subscriptions and rendering effects.
// Only a route token crosses history. The prepared proxy stays in this window.
function DocumentWorkspace() {
  const location = useLocation();
  const navigate = useNavigate();
  const [prepared, setPrepared] = useState<Session | null>(null);
  const [failure, setFailure] = useState('');
  const editing = location.pathname === '/editor';
  const adopted = editing && location.state?.fromViewer && prepared;
  const [previousKey, setPreviousKey] = useState(location.key);
  if (previousKey !== location.key) {
    setPreviousKey(location.key);
    if (!adopted) setPrepared(null);
  }
  useEffect(() => () => {
    if (prepared && !prepared.borrowed) void import('./viewer/renderPage').then(({ destroyPdf }) => destroyPdf(prepared.pdf));
  }, [prepared]);
  const rollback = useCallback((message: string) => {
    setFailure(message);
    navigate(-1);
  }, [navigate]);
  return <>
    {(!editing || adopted) && (
      <Activity mode={editing ? 'hidden' : 'visible'}>
        <ViewerPage onPrepared={setPrepared} failure={failure} clearFailure={() => setFailure('')} />
      </Activity>
    )}
    {editing && EditorPage && <EditorPage prepared={adopted || null} onPreviewFailure={rollback} />}
  </>;
}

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

function EditorFallback() {
  const stage = useLoadingStage(true);
  return stage === 'pending' ? null : (
    <ProcessingLoadingScreen
      message="Loading Editor…"
      description="Preparing the local PDF Editor workspace."
    />
  );
}

function WebRouteFallback({ label }: { label: string }) {
  const stage = useLoadingStage(true);
  return stage === 'pending' ? null : <WebWorkspaceLoader label={label} />;
}

function PageSuspenseFallback() {
  const location = useLocation();
  if (getPlatformType() === 'web') {
    return <WebRouteFallback label={getDestinationLabel(location.pathname)} />;
  }
  if (EDITOR_ENABLED && location.pathname === '/editor') {
    return <EditorFallback />;
  }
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
            <WebToolNavigationProvider>
            <ScreenAwakeSync />
            <ShellContainer>
              <ScreenErrorBoundary>
                <Suspense fallback={<PageSuspenseFallback />}>
                  <Routes>
                    {EditorPage && <Route path="/editor" element={<DocumentWorkspace />} />}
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
                          EDITOR_ENABLED ? <DocumentWorkspace /> : <ViewerPage />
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
                    {CONTENT_PAGE_LIST.map((spec) => (
                      <Route
                        key={spec.path}
                        path={spec.path}
                        element={<GuidePage spec={spec} />}
                      />
                    ))}
                    <Route path="*" element={<Navigate to={initialDest} replace />} />
                  </Routes>
                </Suspense>
              </ScreenErrorBoundary>
            </ShellContainer>
            </WebToolNavigationProvider>
            </ViewerProvider>
          </SaveRecoveryProvider>
        </FileConflictProvider>
      </ProcessingProvider>
    </ToastProvider>
);
}
