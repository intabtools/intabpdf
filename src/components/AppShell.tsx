import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { useShell } from '../hooks/useShell';
import { useRouteScrollRestoration } from '../hooks/useRouteScrollRestoration';
import { ViewerContext } from '../viewer/viewerContextDef';
import { ProcessingContext } from './processingContextDef';
import PdfLoadingScreen from '../viewer/PdfLoadingScreen';
import ProcessingLoadingScreen from './ProcessingLoadingScreen';
import AppHeader from './AppHeader';
import BottomNav from './BottomNav';
import CommandPalette from './CommandPalette';
import NavigationRail from './NavigationRail';
import Sidebar from './Sidebar';
import StatusBar from './StatusBar';
import { getPlatformType } from '../platform';
import { getToolById } from '../tools/registry';
import { EDITOR_ENABLED } from '../config/features';

// The phone header is tinted. Wider layouts and full-bleed screens use
// different surfaces, so sample the rendered colors after each layout change.
function surfaceRgb(element: Element): number {
  const rgb = getComputedStyle(element).backgroundColor.match(/\d+/g);
  if (!rgb || rgb.length !== 3) return -1;
  return (Number(rgb[0]) << 16) | (Number(rgb[1]) << 8) | Number(rgb[2]);
}

// Capacitor insets the WebView below the transparent system bar. Composite
// the same CSS scrim over its decor backing, including intermediate fade frames.
function overlayRgb(base: number, style: CSSStyleDeclaration): number {
  const rgba = style.backgroundColor.match(/[\d.]+/g)?.map(Number);
  if (!rgba || rgba.length < 3) return base;
  const alpha = (rgba[3] ?? 1) * Number(style.opacity);
  const channel = (shift: number, i: number) =>
    Math.round(((base >> shift) & 255) * (1 - alpha) + rgba[i] * alpha);
  return (channel(16, 0) << 16) | (channel(8, 1) << 8) | channel(0, 2);
}

interface AppShellProps {
  children: ReactNode;
  onSwitchToWeb?: () => void;
  showAppLayout?: boolean;
}

export default function AppShell({ children, onSwitchToWeb, showAppLayout = true }: AppShellProps): ReactNode {
  const location = useLocation();
  const navigate = useNavigate();
  const { setShowAppLayout, activeWorkspace = 'none', isDark: ctxDark, toggleTheme: ctxToggleTheme } = useShell();
  const processing = useContext(ProcessingContext);
  const isProcessingActive = processing?.isProcessing ?? false;
  const isAndroid = getPlatformType() === 'android';

  // Fallback local theme state only when rendered standalone in unit tests without ShellContainer.
  const [localDark, setLocalDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('intab.theme');
      if (saved) return saved === 'dark';
    } catch {
      // Fall through to system preference
    }
    return (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    );
  });
  const isDark = ctxDark ?? localDark;

  // Collapsed sidebar state for desktop
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('intab.sc') === '1';
    } catch {
      return false;
    }
  });

  // Drawer state for mobile/tablet
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  // Command palette state
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);

  // Publish the selected theme before the next paint when running standalone without ShellContainer.
  useLayoutEffect(() => {
    if (ctxDark !== undefined) return;
    document.documentElement.dataset.theme = localDark ? 'dark' : 'light';
    try {
      localStorage.setItem('intab.theme', localDark ? 'dark' : 'light');
    } catch {
      // Ignore
    }
  }, [ctxDark, localDark]);

  const toggleTheme = useCallback(() => {
    if (ctxToggleTheme) ctxToggleTheme();
    else setLocalDark((prev) => !prev);
  }, [ctxToggleTheme]);

  const toggleSidebarCollapse = useCallback(() => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('intab.sc', next ? '1' : '0');
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const handleToggleMenu = useCallback(() => {
    if (typeof window !== 'undefined' && window.innerWidth >= 900) {
      toggleSidebarCollapse();
    } else {
      setIsDrawerOpen((prev) => !prev);
    }
  }, [toggleSidebarCollapse]);

  // Global keyboard shortcuts: Ctrl+K / Ctrl+B / Escape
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
      } else if (isMod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
        if (typeof window !== 'undefined') {
          if (window.innerWidth >= 900) {
            e.preventDefault();
            toggleSidebarCollapse();
          } else if (getPlatformType() === 'electron') {
            e.preventDefault();
            setIsDrawerOpen((prev) => !prev);
          }
        }
      } else if (e.key === 'Escape') {
        if (!showAppLayout) {
          setShowAppLayout(true);
        } else if (isPaletteOpen) {
          setIsPaletteOpen(false);
        } else if (isDrawerOpen) {
          setIsDrawerOpen(false);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isProcessingActive, isPaletteOpen, isDrawerOpen, toggleSidebarCollapse, showAppLayout, setShowAppLayout]);

  // Android hardware back button integration
  useEffect(() => {
    if (typeof window === 'undefined' || !Capacitor.isNativePlatform()) return;

    let cleanup: (() => void) | undefined;
    let isMounted = true;

    App.addListener('backButton', () => {
      const escapeEvent = new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'BrowserBack',
        bubbles: true,
        cancelable: true,
      });
      window.dispatchEvent(escapeEvent);
      if (escapeEvent.defaultPrevented) {
        return;
      }

      if (isProcessingActive && location.pathname.startsWith('/tool/')) {
        navigate(-1);
      } else if (!showAppLayout) {
        setShowAppLayout(true);
      } else if (isPaletteOpen) {
        setIsPaletteOpen(false);
      } else if (isDrawerOpen) {
        setIsDrawerOpen(false);
      } else if (location.pathname !== '/') {
        navigate(-1);
      } else {
        void App.exitApp();
      }
    }).then((handle) => {
      if (!isMounted) {
        handle.remove();
        return;
      }
      cleanup = () => handle.remove();
    }).catch(() => undefined);

    return () => {
      isMounted = false;
      if (cleanup) cleanup();
    };
  }, [isPaletteOpen, isDrawerOpen, isProcessingActive, location.pathname, navigate, showAppLayout, setShowAppLayout]);

  // Close mobile drawer when route changes during render
  const [prevPathname, setPrevPathname] = useState(location.pathname);
  if (prevPathname !== location.pathname) {
    setPrevPathname(location.pathname);
    setIsDrawerOpen(false);
  }

  const isSubPage = location.pathname !== '/';
  const isViewerPage = location.pathname.startsWith('/viewer');
  const mainScrollRef = useRef<HTMLElement>(null);
  const [mountPath] = useState(location.pathname);
  const [hasNavigatedSinceMount, setHasNavigatedSinceMount] = useState(false);
  if (!hasNavigatedSinceMount && location.pathname !== mountPath) {
    setHasNavigatedSinceMount(true);
  }
  const animateMainWrap = !isAndroid || hasNavigatedSinceMount;
  useRouteScrollRestoration(mainScrollRef, { disabled: isViewerPage });
  const viewer = useContext(ViewerContext);
  const isViewerLoading = viewer?.isLoading ?? false;
  const feedback = processing?.feedback ?? 'full';
  const isFullScreenOverlay = isViewerLoading || (isProcessingActive && feedback === 'full');

  // The loading overlay can close before ViewerPage registers its workspace.
  const isDedicatedWorkspace = activeWorkspace !== 'none' || (isViewerPage && Boolean(viewer?.pdfDoc));
  const showShellChrome = showAppLayout && !isFullScreenOverlay && !isDedicatedWorkspace;
  // Combine Pages uses the normal tool scroller for batch selection and page settings.
  const fixedWorkspace = isDedicatedWorkspace && activeWorkspace !== 'combine-pages';

  useLayoutEffect(() => {
    const bridge = window.NativeIntent;
    if (!isAndroid || !bridge?.setSystemBarTheme) return;

    let frame = 0;
    const syncBars = () => {
      cancelAnimationFrame(frame);
      // The reader stays mounted behind Editor. Only sample visible surfaces.
      const header = Array.from(
        document.querySelectorAll<HTMLElement>('.app > .hdr, .vtb, .ed-topbar, .cp-desk'),
      ).find(el => el.offsetHeight > 0);
      const nav = document.querySelector<HTMLElement>('.app > .vt');
      let top = surfaceRgb(header ?? document.body);
      const bottom = surfaceRgb(nav?.offsetHeight ? nav : document.body);
      const layers = document.querySelectorAll<HTMLElement>(
        '.scr, .mobile-thm-backdrop, .ed-drawer-backdrop, .mo, .lightbox-scrim, .pdf-full-loading-screen, .processing-full-loading-screen',
      );
      let fading = false;
      for (const layer of layers) {
        if (!layer.offsetHeight) continue;
        top = overlayRgb(top, getComputedStyle(layer));
        fading ||= layer.getAnimations?.().some(animation =>
          animation.playState === 'running' && animation.effect?.getTiming().iterations === 1,
        );
      }
      bridge.setSystemBarTheme?.(isDark, top, bottom);
      if (fading) frame = requestAnimationFrame(syncBars);
    };
    syncBars();
    // Only observe direct overlay hosts, never PDF rendering or scrolling.
    const observer = new MutationObserver(syncBars);
    observer.observe(document.body, { childList: true });
    for (const host of document.querySelectorAll('.viewer-shell, .vwr, .ed-ws, .tp')) {
      observer.observe(host, { childList: true });
    }
    window.addEventListener('resize', syncBars);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', syncBars);
    };
  }, [isAndroid, isDark, showShellChrome, activeWorkspace, isFullScreenOverlay, showAppLayout, isDrawerOpen]);

  // Derive page title for breadcrumb
  let subTitle: string | undefined;
  const isEditorPage = location.pathname === '/editor' || location.pathname.startsWith('/editor/');
  if (location.pathname === '/viewer' || location.pathname.startsWith('/viewer')) {
    subTitle = undefined;
  } else if (EDITOR_ENABLED && isEditorPage) {
    subTitle = 'PDF Editor';
  } else if (location.pathname === '/about') {
    subTitle = 'About';
  } else if (location.pathname.startsWith('/tool/')) {
    const toolId = location.pathname.replace('/tool/', '');
    subTitle = getToolById(toolId)?.name ?? toolId
      .split('-')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  }

  return (
    <div
      className={`app ${isSubPage ? 'sub' : ''} ${isDrawerOpen ? 'dr' : ''} ${
        isSidebarCollapsed ? 'sc' : ''
      } ${!showAppLayout || isFullScreenOverlay || fixedWorkspace ? 'full-bleed' : ''} ${
        isViewerPage ? 'is-viewer' : ''
      } ${isDedicatedWorkspace ? 'is-workspace' : ''} ${
        isViewerLoading ? 'is-loading-pdf' : ''
      } ${isProcessingActive ? 'is-loading-processing' : ''}`}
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

      {showShellChrome && (
        <AppHeader
          onToggleSidebar={handleToggleMenu}
          onOpenPalette={() => setIsPaletteOpen(true)}
          isDark={isDark}
          onToggleTheme={toggleTheme}
          subTitle={subTitle}
          isSidebarCollapsed={isSidebarCollapsed}
          isDrawerOpen={isDrawerOpen}
          onSwitchToWeb={onSwitchToWeb}
        />
      )}

      <div className="body">
        {showShellChrome && !isViewerPage && <NavigationRail />}
        {showShellChrome && !isViewerPage && (
          <Sidebar
            onCloseDrawer={() => setIsDrawerOpen(false)}
            isCollapsed={isSidebarCollapsed}
          />
        )}
        <main
          ref={mainScrollRef}
          className={`main ${isViewerPage || fixedWorkspace ? 'flush' : ''}`}
          id="main-content"
          style={isFullScreenOverlay ? { display: 'none' } : undefined}
          inert={isProcessingActive || undefined}
          aria-hidden={isFullScreenOverlay ? true : undefined}
        >
          <div className={`${animateMainWrap ? 'an' : ''} ${isViewerPage || fixedWorkspace ? 'flush-wrap' : ''}`.trim()}>{children}</div>
        </main>
      </div>

      {showShellChrome && <BottomNav />}
      {showShellChrome && !isAndroid && (
        <StatusBar onSwitchToWeb={onSwitchToWeb} />
      )}

      <CommandPalette
        isOpen={isPaletteOpen && !isProcessingActive}
        onClose={() => setIsPaletteOpen(false)}
      />
    </div>
  );
}
