import { useCallback, useEffect, useInsertionEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import AppShell from './AppShell';
import WebShell from './WebShell';
import {
  ShellContext,
  type ActiveWorkspaceMode,
  type ShellMode,
} from './shellContextDef';
import { getPlatformType } from '../platform';
import { getDefaultShellVisibility } from '../config';

export default function ShellContainer({ children }: { children: ReactNode }): ReactNode {
  const [shell, setShellState] = useState<ShellMode>(() => {
    // 1. Check URL param ?shell=
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const urlShell = params.get('shell');
      if (urlShell === 'app' || urlShell === 'web') {
        return urlShell;
      }
      // 2. Check localStorage
      try {
        const saved = localStorage.getItem('intab.shell');
        if (saved === 'app' || saved === 'web') {
          return saved;
        }
      } catch {
        // Ignore
      }
    }

    // 3. Default to 'app' shell for InTabPDF desktop/mobile application
    return getPlatformType() === 'web' ? 'web' : 'app';
  });

  const [showAppLayout, setShowAppLayout] = useState<boolean>(() => {
    return getDefaultShellVisibility(getPlatformType());
  });
  const [activeWorkspace, setActiveWorkspace] = useState<ActiveWorkspaceMode>('none');

  const [isDark, setIsDark] = useState<boolean>(() => {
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

  // WebView can keep :focus-visible after its native picker closes. Mark only
  // completed taps, leaving scroll gestures, keyboard and programmatic focus alone.
  useEffect(() => {
    function touch(event: PointerEvent) {
      if (event.isPrimary && event.pointerType === 'touch' && event.target instanceof HTMLSelectElement) {
        event.target.dataset.touchFocus = '';
      }
    }
    function clear(event: Event) {
      if (event.target instanceof HTMLSelectElement) delete event.target.dataset.touchFocus;
    }
    document.addEventListener('pointerup', touch, true);
    document.addEventListener('keydown', clear, true);
    document.addEventListener('focusout', clear, true);
    return () => {
      document.removeEventListener('pointerup', touch, true);
      document.removeEventListener('keydown', clear, true);
      document.removeEventListener('focusout', clear, true);
    };
  }, []);

  const hasMountedThemeRef = useRef(false);

  // Publish the CSS theme before AppShell measures system bar surfaces in layout.
  // On actual theme switches, disable transition interpolation for the single paint frame
  // so backgrounds, borders, shadows, and text flip together without flickering.
  useInsertionEffect(() => {
    const root = document.documentElement;
    const nextTheme = isDark ? 'dark' : 'light';
    if (!hasMountedThemeRef.current) {
      hasMountedThemeRef.current = true;
      root.dataset.theme = nextTheme;
      return;
    }
    root.dataset.themeSwitching = '';
    root.dataset.theme = nextTheme;
    // Flush style recalculation synchronously under data-theme-switching.
    void getComputedStyle(root).color;
    let innerRaf = 0;
    const outerRaf = window.requestAnimationFrame(() => {
      innerRaf = window.requestAnimationFrame(() => {
        delete root.dataset.themeSwitching;
      });
    });
    return () => {
      window.cancelAnimationFrame(outerRaf);
      if (innerRaf) window.cancelAnimationFrame(innerRaf);
      delete root.dataset.themeSwitching;
    };
  }, [isDark]);

  useLayoutEffect(() => {
    try {
      localStorage.setItem('intab.theme', isDark ? 'dark' : 'light');
    } catch {
      // Ignore
    }
  }, [isDark]);

  const toggleTheme = useCallback(() => {
    setIsDark((prev) => !prev);
  }, []);

  const setShell = (mode: ShellMode) => {
    setShellState(mode);
    try {
      localStorage.setItem('intab.shell', mode);
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    const checkUrl = () => {
      const params = new URLSearchParams(window.location.search);
      const urlShell = params.get('shell');
      if (urlShell === 'app' || urlShell === 'web') {
        setShellState(urlShell);
      }
    };
    window.addEventListener('popstate', checkUrl);
    return () => window.removeEventListener('popstate', checkUrl);
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.platform = getPlatformType();
      document.documentElement.dataset.shell = shell;
    }
  }, [shell]);

  return (
    <ShellContext.Provider
      value={{
        shell,
        setShell,
        showAppLayout,
        setShowAppLayout,
        activeWorkspace,
        setActiveWorkspace,
        isDark,
        toggleTheme,
      }}
    >
      {shell === 'web' ? (
        <WebShell
          onSwitchToApp={() => setShell('app')}
          onSwitchToDesktop={() => setShell('app')}
          showAppLayout={showAppLayout}
        >
          {children}
        </WebShell>
      ) : (
        <AppShell onSwitchToWeb={() => setShell('web')} showAppLayout={showAppLayout}>{children}</AppShell>
      )}
    </ShellContext.Provider>
  );
}

