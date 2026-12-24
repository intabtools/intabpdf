// Web layout shell for standalone browser usage with sticky navigation header, breadcrumbs, and footer.
import { useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Moon, Search, Sun } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import CommandPalette from './CommandPalette';
import Logo from './Logo';
import { WebWorkspaceLoader } from './WebToolNavigation';
import { useWebToolNavigation } from './webToolNavigationDef';
import { useWebHeader } from '../hooks/useWebHeader';
import { useShell } from '../hooks/useShell';
import { useRouteScrollRestoration } from '../hooks/useRouteScrollRestoration';
import { APP_VERSION } from '../config';
import { ViewerContext } from '../viewer/viewerContextDef';
import { ProcessingContext } from './processingContextDef';
import PdfLoadingScreen from '../viewer/PdfLoadingScreen';
import ProcessingLoadingScreen from './ProcessingLoadingScreen';

interface WebShellProps {
  children: ReactNode;
  onSwitchToApp?: () => void;
  onSwitchToDesktop?: () => void;
  showAppLayout?: boolean;
}

export default function WebShell({
  children,
  onSwitchToApp,
  onSwitchToDesktop,
  showAppLayout = true,
}: WebShellProps): ReactNode {
  const location = useLocation();
  const navigate = useNavigate();
  const webNav = useWebToolNavigation();
  const isWebWorkspaceLoading =
    webNav.enabled && (webNav.pending?.stage === 'workspace' || webNav.error !== null);
  const { setShowAppLayout, activeWorkspace = 'none', isDark: ctxDark, toggleTheme: ctxToggleTheme } = useShell();
  const webScrollRef = useRef<HTMLDivElement>(null);
  useRouteScrollRestoration(webScrollRef);

  const [localDark, setLocalDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('intab.theme');
      if (saved) return saved === 'dark';
    } catch {
      // Ignore
    }
    return (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    );
  });

  const [isPaletteOpen, setIsPaletteOpen] = useState(false);

  useEffect(() => {
    if (ctxDark !== undefined) return;
    document.documentElement.dataset.theme = localDark ? 'dark' : 'light';
    try {
      localStorage.setItem('intab.theme', localDark ? 'dark' : 'light');
    } catch {
      // Ignore
    }
  }, [ctxDark, localDark]);

  const viewer = useContext(ViewerContext);
  const processing = useContext(ProcessingContext);
  const isViewerLoading = viewer?.isLoading ?? false;
  const isProcessingActive = processing?.isProcessing ?? false;
  const feedback = processing?.feedback ?? 'full';
  const isFullScreenOverlay = isViewerLoading || (isProcessingActive && feedback === 'full');
  const isDedicatedWorkspace = activeWorkspace !== 'none';
  const showWebChrome = showAppLayout && !isFullScreenOverlay && !isDedicatedWorkspace;
  useWebHeader(webScrollRef, showWebChrome, location.key);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isMod = e.ctrlKey || e.metaKey;
      if (isProcessingActive) {
        if (isMod && ['k', 'b'].includes(e.key.toLowerCase())) e.preventDefault();
        return;
      }
      if (isMod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsPaletteOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        if (!showAppLayout) {
          setShowAppLayout(true);
        } else if (isPaletteOpen) {
          setIsPaletteOpen(false);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isProcessingActive, isPaletteOpen, showAppLayout, setShowAppLayout]);

  const isHomeActive = location.pathname === '/' || location.pathname.startsWith('/tool/');
  const isAboutActive = location.pathname === '/about';


  return (
    <div
      className={`app web ${!showAppLayout || isFullScreenOverlay || isDedicatedWorkspace ? 'full-bleed' : ''} ${
        isDedicatedWorkspace ? 'is-workspace' : ''
      } ${isWebWorkspaceLoading ? 'is-web-nav-loading' : ''} ${isViewerLoading ? 'is-loading-pdf' : ''} ${isProcessingActive ? 'is-loading-processing' : ''}`}
      style={!showAppLayout || isDedicatedWorkspace ? { height: '100%', overflow: 'hidden' } : undefined}
    >
      {isViewerLoading && <PdfLoadingScreen message="Opening PDF…" />}
      {!isViewerLoading && isProcessingActive && feedback !== 'pending' && (
        <ProcessingLoadingScreen
          message={processing?.message || 'Processing PDF…'}
          description={processing?.description}
          progress={processing?.progress}
          onCancel={processing?.cancelHandler ?? undefined}
        />
      )}

      <div
        ref={webScrollRef}
        className="wscroll"
        id="m"
        style={
          isFullScreenOverlay
            ? { display: 'none' }
            : isDedicatedWorkspace
              ? { display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }
              : undefined
        }
        inert={isProcessingActive || undefined}
        aria-hidden={isFullScreenOverlay ? true : undefined}
      >
        {showWebChrome && (
          <header
            className="wh"
            onClick={(e) => {
              if (webNav.enabled && (webNav.pending || webNav.error) && (e.target as Element | null)?.closest('a')) {
                webNav.cancelNavigation();
              }
            }}
          >
          <div className="whi">
            <Link to="/" className="wlogo" aria-label="InTab PDF home">
              <Logo size={30} />
              <b>InTab</b>
              <em>PDF</em>
            </Link>

            <nav className="wnav" aria-label="Main navigation">
              <Link
                to="/"
                className={isHomeActive ? 'on' : ''}
                aria-current={location.pathname === '/' ? 'page' : undefined}
              >
                Tools
              </Link>
              {import.meta.env.DEV && (
                <Link to="/viewer" aria-current={location.pathname === '/viewer' ? 'page' : undefined}>
                  Viewer
                </Link>
              )}
              <Link
                to="/about"
                className={isAboutActive ? 'on' : ''}
                aria-current={isAboutActive ? 'page' : undefined}
              >
                About
              </Link>
              <a
                href="https://github.com/intabtools/intabpdf"
                target="_blank"
                rel="noopener noreferrer"
              >
                Source code
              </a>
              {Boolean(import.meta.env.DEV) && (onSwitchToApp || onSwitchToDesktop) && (
                <>
                  <button
                    type="button"
                    onClick={onSwitchToApp || onSwitchToDesktop}
                    title="Switch to App shell view"
                    style={{ opacity: 0.8 }}
                  >
                    App view
                  </button>
                  <button
                    type="button"
                    onClick={onSwitchToDesktop || onSwitchToApp}
                    title="Switch to Desktop view"
                    style={{ opacity: 0.8 }}
                  >
                    Desktop view
                  </button>
                </>
              )}
            </nav>

            <span className="wsp" />

            <button
              type="button"
              className="wsb"
              onClick={() => setIsPaletteOpen(true)}
              aria-label="Search tools (Ctrl+K)"
            >
              <Search size={16} strokeWidth={1.8} />
              <span>Search tools</span>
              <kbd>Ctrl K</kbd>
            </button>

            <button
              type="button"
              className="ib wsi"
              onClick={() => setIsPaletteOpen(true)}
              aria-label="Search tools"
            >
              <Search size={22} strokeWidth={1.8} />
            </button>

            <button
              type="button"
              className="ib"
              onClick={() => (ctxToggleTheme ? ctxToggleTheme() : setLocalDark((prev) => !prev))}
              aria-label="Toggle light/dark theme"
            >
              <Sun className="theme-sun" size={22} strokeWidth={1.8} />
              <Moon className="theme-moon" size={22} strokeWidth={1.8} />
            </button>
          </div>
        </header>
      )}

      <main className={`wmain ${isDedicatedWorkspace ? 'flush' : ''}`}>
        {isWebWorkspaceLoading ? (
          <WebWorkspaceLoader
            label={webNav.error?.label ?? webNav.pending?.label ?? 'tool'}
            error={webNav.error?.message ?? null}
            onRetry={webNav.retryNavigation}
            onDismiss={() => {
              webNav.clearError();
              if (location.pathname !== '/') navigate('/');
            }}
          />
        ) : (
          children
        )}
      </main>

      {showWebChrome && (
        <footer className="wf">
          <div className="wp wfi">
            <div className="wfa">
              <Logo size={30} />
              <div>
                <b>InTab PDF</b>
                <small>Privacy-first PDF tools published by InTab Tools.</small>
              </div>
            </div>

            <div className="wfl">
              <Link to="/">Tools</Link>
              <Link to="/compress-pdf-to-50kb">50 KB guide</Link>
              <Link to="/compress-pdf-to-100kb">100 KB guide</Link>
              <Link to="/compress-pdf-to-200kb">200 KB guide</Link>
              <Link to="/guides/compress-pdf-for-indian-forms">India forms</Link>
              <Link to="/hi/compress-pdf">Hindi / Hinglish</Link>
              <Link to="/alternatives">Alternatives</Link>
              <Link to="/download">Downloads</Link>
              <Link to="/about">About</Link>
              <a
                href="https://github.com/intabtools/intabpdf"
                target="_blank"
                rel="noopener noreferrer"
              >
                Source code
              </a>
            </div>

            <small className="wfc">MIT license, version {APP_VERSION}</small>
          </div>
        </footer>
      )}
      </div>

      <CommandPalette
        isOpen={isPaletteOpen && !isProcessingActive}
        onClose={() => setIsPaletteOpen(false)}
      />
    </div>
  );
}
