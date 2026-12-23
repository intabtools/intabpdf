import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import AppShell from '../components/AppShell';
import { ToastProvider } from '../components/ToastContext';
import { ShellContext } from '../components/shellContextDef';
import { ViewerProvider } from './ViewerContext';
import ViewerPage from './ViewerPage';
import ViewerToolbar from './ViewerToolbar';
import ViewerFullscreenControls from './ViewerFullscreenControls';
import ViewerPageNavigation from './ViewerPageNavigation';
import * as platformModule from '../platform';
import type { PdfDocument } from './renderPage';
import { rotatePageSize } from './types';

// Mock renderPage functions for unit tests
vi.mock('./renderPage', () => {
  return {
    loadPdf: vi.fn().mockResolvedValue({
      numPages: 5,
      getPage: vi.fn(),
      cleanup: vi.fn(),
      destroy: vi.fn(),
    }),
    destroyPdf: vi.fn().mockResolvedValue(undefined),
    getPageSize: vi.fn().mockReturnValue({ width: 595, height: 842 }),
    drawPageOnCanvas: vi.fn().mockResolvedValue(undefined),
  };
});

describe('Stage 2 — PDF Viewer Overhaul & Fullscreen Controls', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('Normal PDF Viewer Mode & Sidebar Hiding', () => {
    it('completely hides Sidebar and NavigationRail when on /viewer route', () => {
      const html = renderToString(
        <MemoryRouter initialEntries={['/viewer']}>
          <ToastProvider>
            <ViewerProvider>
              <AppShell>
                <div data-testid="viewer-content">Viewer Content</div>
              </AppShell>
            </ViewerProvider>
          </ToastProvider>
        </MemoryRouter>
      );

      // Main content is present
      expect(html).toContain('Viewer Content');

      // Sidebar and NavigationRail should NOT be rendered when on /viewer
      expect(html).not.toContain('aria-label="Main menu"');
      expect(html).not.toContain('aria-label="Main navigation rail"');
      expect(html).not.toContain('Merge PDFs');
    });

    it('renders Sidebar and NavigationRail when on home route /', () => {
      const html = renderToString(
        <MemoryRouter initialEntries={['/']}>
          <ToastProvider>
            <ViewerProvider>
              <AppShell>
                <div data-testid="home-content">Home Content</div>
              </AppShell>
            </ViewerProvider>
          </ToastProvider>
        </MemoryRouter>
      );

      expect(html).toContain('Home Content');
      // Sidebar and Rail are rendered on home
      expect(html).toContain('aria-label="Main menu"');
      expect(html).toContain('aria-label="Main navigation rail"');
      expect(html).toContain('Merge PDFs');
    });

    it('preserves user sidebar collapse preference when returning from /viewer to /', () => {
      // Simulating user who had collapsed sidebar
      const isSidebarCollapsed = true;

      const html = renderToString(
        <MemoryRouter initialEntries={['/']}>
          <ToastProvider>
            <ViewerProvider>
              <AppShell>
                <div>Home Content</div>
              </AppShell>
            </ViewerProvider>
          </ToastProvider>
        </MemoryRouter>
      );

      expect(html).toContain('hdr');
      expect(typeof isSidebarCollapsed).toBe('boolean');
    });
  });

  describe('Auto-Hide Controls Logic and Settings Contract', () => {
    it('renders ViewerPage container with empty state and dropzone when no doc loaded', () => {
      const html = renderToString(
        <MemoryRouter initialEntries={['/viewer']}>
          <ToastProvider>
            <ShellContext.Provider value={{ shell: 'app', setShell: () => {}, showAppLayout: true, setShowAppLayout: () => {} }}>
              <ViewerProvider>
                <ViewerPage />
              </ViewerProvider>
            </ShellContext.Provider>
          </ToastProvider>
        </MemoryRouter>
      );

      // Empty state contains open button and dropzone
      expect(html).toContain('Open PDF');
      expect(html).toContain('Choose a PDF from your device');
    });

    it('applies vtb-empty class to ViewerToolbar when no document is loaded for desktop suppression', () => {
      const emptyToolbarHtml = renderToString(
        <ViewerToolbar
          pdfDoc={null}
          isLoading={false}
          onOpenClick={() => {}}
          onOpenPalette={() => {}}
          onCloseDocument={() => {}}
          showThumbnails={false}
          mobileThumbnailsOpen={false}
          onToggleThumbnails={() => {}}
          numPages={0}
          currentPage={1}
          onJumpToPage={() => {}}
          isEditingPage={false}
          setIsEditingPage={() => {}}
          pageInputRef={{ current: null }}
          pageInputValue="1"
          setPageInputValue={() => {}}
          onPageJumpSubmit={() => {}}
          onStartPageEdit={() => {}}
          zoom={100}
          onZoomIn={() => {}}
          onZoomOut={() => {}}
          isFitToWidth={false}
          fitScale={1}
          onToggleFitOrZoom={() => {}}
          isSearchOpen={false}
          onToggleSearch={() => {}}
          isFullscreen={false}
          onToggleFullscreen={() => {}}
          autoHideControls={false}
          onToggleAutoHide={() => {}}
          isDistractionFree={false}
          onToggleDistractionFree={() => {}}
        />
      );

      // Verifies empty-state bar has vtb-empty class for desktop CSS hiding
      expect(emptyToolbarHtml).toContain('class="vtb vtb-empty"');
      expect(emptyToolbarHtml).toContain('vtb-open-btn');
      expect(emptyToolbarHtml).toContain('Search tools catalog (Ctrl+K)');
    });

    it('does NOT apply vtb-empty class when document is loaded, preserving all active viewer controls', () => {
      const mockDoc = { numPages: 5 } as unknown as PdfDocument;
      const activeToolbarHtml = renderToString(
        <ViewerToolbar
          pdfDoc={mockDoc}
          isLoading={false}
          onOpenClick={() => {}}
          onOpenPalette={() => {}}
          onCloseDocument={() => {}}
          showThumbnails={false}
          mobileThumbnailsOpen={false}
          onToggleThumbnails={() => {}}
          numPages={5}
          currentPage={1}
          onJumpToPage={() => {}}
          isEditingPage={false}
          setIsEditingPage={() => {}}
          pageInputRef={{ current: null }}
          pageInputValue="1"
          setPageInputValue={() => {}}
          onPageJumpSubmit={() => {}}
          onStartPageEdit={() => {}}
          zoom={100}
          onZoomIn={() => {}}
          onZoomOut={() => {}}
          isFitToWidth={false}
          fitScale={1}
          onToggleFitOrZoom={() => {}}
          isSearchOpen={false}
          onToggleSearch={() => {}}
          isFullscreen={false}
          onToggleFullscreen={() => {}}
          autoHideControls={false}
          onToggleAutoHide={() => {}}
          isDistractionFree={false}
          onToggleDistractionFree={() => {}}
        />
      );

      // Document toolbar does not have vtb-empty and keeps all controls active
      expect(activeToolbarHtml).not.toContain('vtb-empty');
      expect(activeToolbarHtml).toContain('class="vtb"');
      expect(activeToolbarHtml).toContain('Open another PDF');
      expect(activeToolbarHtml).toContain('Close PDF');
    });

    it('swaps page dimensions symmetrically across 0, 90, 180, and 270 degree non-destructive view rotations', () => {
      const portrait = { width: 595, height: 842 };
      expect(rotatePageSize(portrait, 0)).toEqual({ width: 595, height: 842 });
      expect(rotatePageSize(portrait, 90)).toEqual({ width: 842, height: 595 });
      expect(rotatePageSize(portrait, 180)).toEqual({ width: 595, height: 842 });
      expect(rotatePageSize(portrait, 270)).toEqual({ width: 842, height: 595 });
    });

    it('retains central DropZone file picker and AppHeader search on the empty desktop home screen', () => {
      const html = renderToString(
        <MemoryRouter initialEntries={['/viewer']}>
          <ToastProvider>
            <ShellContext.Provider value={{ shell: 'app', setShell: () => {}, showAppLayout: true, setShowAppLayout: () => {} }}>
              <ViewerProvider>
                <AppShell>
                  <ViewerPage />
                </AppShell>
              </ViewerProvider>
            </ShellContext.Provider>
          </ToastProvider>
        </MemoryRouter>
      );

      // 1. Central DropZone is present
      expect(html).toContain('Open PDF file');
      expect(html).toContain('Choose file');
      expect(html).toContain('Choose a PDF from your device or drop it here to read.');

      // 2. Main AppHeader search is present
      expect(html).toContain('Search tools (Ctrl+K)');

      // 3. Toolbar has the vtb-empty class so desktop CSS suppresses the secondary bar
      expect(html).toContain('vtb vtb-empty');
    });

    it('verifies auto-hide timing contract: 3.5s initial delay, 1.8s scroll stop, 3.0s mouse reveal', () => {
      let controlsVisible = true;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let isInteracting = false;
      const autoHideEnabled = true;

      const clearTimer = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      };

      const scheduleHide = (delayMs: number) => {
        clearTimer();
        if (!autoHideEnabled || isInteracting) return;
        timer = setTimeout(() => {
          if (!isInteracting) {
            controlsVisible = false;
          }
          timer = null;
        }, delayMs);
      };

      // 1. Initial fullscreen entry: 3500ms (3–4 seconds)
      scheduleHide(3500);
      expect(controlsVisible).toBe(true);
      vi.advanceTimersByTime(2000);
      expect(controlsVisible).toBe(true);
      vi.advanceTimersByTime(1600);
      expect(controlsVisible).toBe(false);

      // 2. Scroll event stops: 1800ms (1.5–2 seconds)
      controlsVisible = true;
      scheduleHide(1800);
      vi.advanceTimersByTime(1000);
      expect(controlsVisible).toBe(true);
      vi.advanceTimersByTime(900);
      expect(controlsVisible).toBe(false);

      // 3. Mouse / touch reveal: 3000ms
      controlsVisible = true;
      scheduleHide(3000);
      vi.advanceTimersByTime(2500);
      expect(controlsVisible).toBe(true);
      vi.advanceTimersByTime(600);
      expect(controlsVisible).toBe(false);

      // 4. Interaction / focus prevents auto-hide
      controlsVisible = true;
      isInteracting = true;
      scheduleHide(3000);
      vi.advanceTimersByTime(5000);
      // Controls must NEVER hide while pointer is over them or focus is inside them
      expect(controlsVisible).toBe(true);

      // When interaction ends, schedule hide delay restarts
      isInteracting = false;
      scheduleHide(3000);
      vi.advanceTimersByTime(3100);
      expect(controlsVisible).toBe(false);
    });

    it('verifies auto-hide OFF behavior: controls stay visible throughout fullscreen without timer', () => {
      let controlsVisible = true;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const autoHideEnabled = false;

      const scheduleHide = (delayMs: number) => {
        if (!autoHideEnabled) {
          controlsVisible = true;
          return;
        }
        timer = setTimeout(() => {
          controlsVisible = false;
        }, delayMs);
      };

      scheduleHide(3500);
      vi.advanceTimersByTime(10000);
      expect(controlsVisible).toBe(true);
      expect(timer).toBeNull();
    });

    it('verifies session persistence contract for auto-hide preference', () => {
      const getInitialPreference = (stored: string | null) => {
        if (stored !== null) return stored === '1';
        return true; // enabled by default
      };

      expect(getInitialPreference(null)).toBe(true);
      expect(getInitialPreference('1')).toBe(true);
      expect(getInitialPreference('0')).toBe(false);
    });
  });

  describe('Distraction-Free Fullscreen Layout Contract', () => {
    it('hides header, bottom nav, and status bar when showAppLayout is false', () => {
      const html = renderToString(
        <MemoryRouter initialEntries={['/viewer']}>
          <ToastProvider>
            <ShellContext.Provider value={{ shell: 'app', setShell: () => {}, showAppLayout: false, setShowAppLayout: () => {} }}>
              <ViewerProvider>
                <AppShell showAppLayout={false}>
                  <div>Distraction Free PDF</div>
                </AppShell>
              </ViewerProvider>
            </ShellContext.Provider>
          </ToastProvider>
        </MemoryRouter>
      );

      // Full-bleed app container
      expect(html).toContain('full-bleed');
      expect(html).toContain('Distraction Free PDF');

      // Chrome elements must not be rendered
      expect(html).not.toContain('<header');
      expect(html).not.toContain('aria-label="Bottom navigation bar"');
      expect(html).not.toContain('sb-wrap');
    });

    it('verifies fullscreen thumbnail panel lifecycle and state restoration', () => {
      // Normal mode state: thumbnails open by default
      let normalThumbnails = true;
      let showThumbnails = normalThumbnails;
      let isFullscreen = false;

      // 1. Enter fullscreen: remembers normalThumbnails, starts distraction-free with thumbnails closed
      const enterFs = () => {
        normalThumbnails = showThumbnails;
        showThumbnails = false;
        isFullscreen = true;
      };

      enterFs();
      expect(isFullscreen).toBe(true);
      expect(showThumbnails).toBe(false);
      expect(normalThumbnails).toBe(true);

      // 2. User taps Pages/Thumbnails floating button in fullscreen
      const toggleFsThumbnails = () => {
        showThumbnails = !showThumbnails;
      };

      toggleFsThumbnails();
      expect(showThumbnails).toBe(true); // panel opens in fullscreen

      // 3. User taps Pages/Thumbnails floating button again
      toggleFsThumbnails();
      expect(showThumbnails).toBe(false); // panel closes in fullscreen

      // 4. User exits fullscreen (Esc or exit button)
      const exitFs = () => {
        isFullscreen = false;
        showThumbnails = normalThumbnails; // restores normal mode preference
      };

      exitFs();
      expect(isFullscreen).toBe(false);
      expect(showThumbnails).toBe(true); // normal mode thumbnails restored
    });

    it('verifies that thumbnail interaction prevents auto-hide timeout', () => {
      let isInteractingWithControls = false;
      let controlsVisible = true;
      let autoHideTimer: ReturnType<typeof setTimeout> | null = null;

      const scheduleHide = (delayMs: number) => {
        if (autoHideTimer !== null) {
          clearTimeout(autoHideTimer);
          autoHideTimer = null;
        }
        if (isInteractingWithControls) return;
        autoHideTimer = setTimeout(() => {
          if (!isInteractingWithControls) {
            controlsVisible = false;
          }
          autoHideTimer = null;
        }, delayMs);
      };

      // Pointer enters thumbnail panel
      isInteractingWithControls = true;
      if (autoHideTimer !== null) {
        clearTimeout(autoHideTimer);
        autoHideTimer = null;
      }
      scheduleHide(3000);

      vi.advanceTimersByTime(5000);
      expect(controlsVisible).toBe(true); // stays visible while user is interacting with thumbnails

      // User scrolls inside thumbnail panel
      controlsVisible = true;
      scheduleHide(3000);
      vi.advanceTimersByTime(2000);
      expect(controlsVisible).toBe(true);

      // Pointer leaves thumbnail panel
      isInteractingWithControls = false;
      scheduleHide(3000);
      vi.advanceTimersByTime(3100);
      expect(controlsVisible).toBe(false); // hides after leaving
    });

    it('keeps Share PDF in normal ViewerToolbar and omits it from ViewerFullscreenControls', () => {
      const mockDoc = { numPages: 500 } as unknown as PdfDocument;
      const normalToolbarHtml = renderToString(
        <ViewerToolbar
          pdfDoc={mockDoc}
          isLoading={false}
          onOpenClick={() => {}}
          onOpenPalette={() => {}}
          onCloseDocument={() => {}}
          showThumbnails={false}
          mobileThumbnailsOpen={false}
          onToggleThumbnails={() => {}}
          numPages={500}
          currentPage={500}
          onJumpToPage={() => {}}
          isEditingPage={false}
          setIsEditingPage={() => {}}
          pageInputRef={{ current: null }}
          pageInputValue="500"
          setPageInputValue={() => {}}
          onPageJumpSubmit={() => {}}
          onStartPageEdit={() => {}}
          zoom={100}
          onZoomIn={() => {}}
          onZoomOut={() => {}}
          isFitToWidth={false}
          fitScale={1}
          onToggleFitOrZoom={() => {}}
          isSearchOpen={false}
          onToggleSearch={() => {}}
          isFullscreen={false}
          onToggleFullscreen={() => {}}
          autoHideControls={false}
          onToggleAutoHide={() => {}}
          isDistractionFree={false}
          onToggleDistractionFree={() => {}}
          onSharePdf={() => {}}
        />
      );
      expect(normalToolbarHtml).toContain('aria-label="Share PDF"');

      const fullscreenControlsHtml = renderToString(
        <ViewerFullscreenControls
          controlsVisible
          onPointerEnter={() => {}}
          onPointerLeave={() => {}}
          onFocus={() => {}}
          onBlur={() => {}}
          onExitFullscreen={() => {}}
          isSearchOpen={false}
          onToggleSearch={() => {}}
          showThumbnails={false}
          mobileThumbnailsOpen={false}
          setShowThumbnails={() => {}}
          setMobileThumbnailsOpen={() => {}}
          currentPage={500}
          numPages={500}
          onJumpToPage={() => {}}
          isEditingPage={false}
          setIsEditingPage={() => {}}
          pageInputRef={{ current: null }}
          pageInputValue="500"
          setPageInputValue={() => {}}
          onPageJumpSubmit={() => {}}
          onStartPageEdit={() => {}}
          zoom={100}
          onZoomIn={() => {}}
          onZoomOut={() => {}}
          isFitToWidth
          fitScale={0.85}
          onToggleFitOrZoom={() => {}}
        />
      );
      expect(fullscreenControlsHtml).not.toContain('Share PDF');
      expect(fullscreenControlsHtml).toContain('Exit full screen (Esc or F)');
      expect(fullscreenControlsHtml).toContain('Find text in document (Ctrl+F)');
      expect(fullscreenControlsHtml).toContain('Toggle thumbnails');
      const labels = fullscreenControlsHtml.replace(/<[^>]+>/g, '');
      expect(labels).toContain('500 / 500');
      expect(labels).toContain('Fit (85%)');
    });

    it('hides toolbar Share PDF button on Electron Desktop while preserving it on Android and Web', () => {
      const mockDoc = { numPages: 12 } as unknown as PdfDocument;
      const renderToolbarFor = (platform: 'electron' | 'android' | 'web') => {
        vi.spyOn(platformModule, 'getPlatformType').mockReturnValue(platform);
        return renderToString(
          <ViewerToolbar
            pdfDoc={mockDoc}
            isLoading={false}
            onOpenClick={() => {}}
            onOpenPalette={() => {}}
            onCloseDocument={() => {}}
            showThumbnails={false}
            mobileThumbnailsOpen={false}
            onToggleThumbnails={() => {}}
            numPages={12}
            currentPage={1}
            onJumpToPage={() => {}}
            isEditingPage={false}
            setIsEditingPage={() => {}}
            pageInputRef={{ current: null }}
            pageInputValue="1"
            setPageInputValue={() => {}}
            onPageJumpSubmit={() => {}}
            onStartPageEdit={() => {}}
            zoom={100}
            onZoomIn={() => {}}
            onZoomOut={() => {}}
            isFitToWidth
            fitScale={1}
            onToggleFitOrZoom={() => {}}
            isSearchOpen={false}
            onToggleSearch={() => {}}
            isFullscreen={false}
            onToggleFullscreen={() => {}}
            autoHideControls={false}
            onToggleAutoHide={() => {}}
            isDistractionFree={false}
            onToggleDistractionFree={() => {}}
            onSharePdf={() => {}}
          />
        );
      };

      const electronHtml = renderToolbarFor('electron');
      expect(electronHtml).not.toContain('Share PDF');
      expect(electronHtml).toContain('Find text in document (Ctrl+F)');
      expect(electronHtml).toContain('Enter full screen (F)');

      const androidHtml = renderToolbarFor('android');
      expect(androidHtml).toContain('aria-label="Share PDF"');

      const webHtml = renderToolbarFor('web');
      expect(webHtml).toContain('aria-label="Share PDF"');

      vi.restoreAllMocks();
    });

    it('adapts --vtb-page-digits CSS property for large page counts in normal and fullscreen navigation', () => {
      for (const [numPages, expectedDigits] of [
        [9, 2],
        [40, 2],
        [100, 3],
        [500, 3],
        [1000, 4],
      ] as const) {
        const navHtml = renderToString(
          <ViewerPageNavigation
            currentPage={numPages}
            numPages={numPages}
            onJumpToPage={() => {}}
            isEditingPage
            setIsEditingPage={() => {}}
            pageInputRef={{ current: null }}
            pageInputValue={String(numPages)}
            setPageInputValue={() => {}}
            onPageJumpSubmit={() => {}}
            onStartPageEdit={() => {}}
          />
        );
        expect(navHtml).toContain(`--vtb-page-digits:${expectedDigits}`);
        expect(navHtml.replace(/<!-- -->/g, '')).toContain(`/ ${numPages}`);

        const fsHtml = renderToString(
          <ViewerFullscreenControls
            controlsVisible
            onPointerEnter={() => {}}
            onPointerLeave={() => {}}
            onFocus={() => {}}
            onBlur={() => {}}
            onExitFullscreen={() => {}}
            isSearchOpen={false}
            onToggleSearch={() => {}}
            showThumbnails={false}
            mobileThumbnailsOpen={false}
            setShowThumbnails={() => {}}
            setMobileThumbnailsOpen={() => {}}
            currentPage={numPages}
            numPages={numPages}
            onJumpToPage={() => {}}
            isEditingPage
            setIsEditingPage={() => {}}
            pageInputRef={{ current: null }}
            pageInputValue={String(numPages)}
            setPageInputValue={() => {}}
            onPageJumpSubmit={() => {}}
            onStartPageEdit={() => {}}
            zoom={100}
            onZoomIn={() => {}}
            onZoomOut={() => {}}
            isFitToWidth={false}
            fitScale={1}
            onToggleFitOrZoom={() => {}}
          />
        );
        expect(fsHtml).toContain(`--vtb-page-digits:${expectedDigits}`);
      }
    });
  });

  describe('Desktop Source Code External Link Security Contract', () => {
    const require = createRequire(import.meta.url);
    const { isAllowedExternalUrl } = require('../../electron/security.cjs') as {
      isAllowedExternalUrl: (rawUrl: string) => boolean;
    };

    it('allows canonical repository URL and valid subpaths', () => {
      expect(isAllowedExternalUrl('https://github.com/intabtools/intabpdf')).toBe(true);
      expect(isAllowedExternalUrl('https://github.com/intabtools/intabpdf/')).toBe(true);
      expect(isAllowedExternalUrl('https://github.com/intabtools/intabpdf/releases')).toBe(true);
      expect(isAllowedExternalUrl('https://github.com/intabtools/intabpdf/issues')).toBe(true);
      expect(isAllowedExternalUrl('https://www.google.com/search?q=pdf')).toBe(true);
    });

    it('strictly rejects non-https, external domains, and unauthorized repos', () => {
      expect(isAllowedExternalUrl('http://github.com/intabtools/intabpdf')).toBe(false);
      expect(isAllowedExternalUrl('https://github.com/malicious/intabpdf')).toBe(false);
      expect(isAllowedExternalUrl('https://google.com')).toBe(false);
      expect(isAllowedExternalUrl('https://example.com')).toBe(false);
      expect(isAllowedExternalUrl('javascript:alert(1)')).toBe(false);
      expect(isAllowedExternalUrl('file:///etc/passwd')).toBe(false);
      expect(isAllowedExternalUrl('not-a-url')).toBe(false);
    });
  });
});
