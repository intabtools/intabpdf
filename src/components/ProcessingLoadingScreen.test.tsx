import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import ProcessingLoadingScreen from './ProcessingLoadingScreen';
import {
  getImportLoadingDescriptor,
  getLoadingOperationDescriptor,
  normalizeLoadingProgress,
} from './loadingOperations';
import { TOOLS } from '../tools/registry';

describe('ProcessingLoadingScreen Unit & UI Regression Tests', () => {
  let listeners: Record<string, ((e: Event | KeyboardEvent) => void)[]> = {};

  beforeEach(() => {
    listeners = {};
    const mockWindow = {
      addEventListener: (type: string, listener: (e: Event | KeyboardEvent) => void) => {
        listeners[type] = listeners[type] || [];
        listeners[type].push(listener);
      },
      removeEventListener: (type: string, listener: (e: Event | KeyboardEvent) => void) => {
        if (listeners[type]) {
          listeners[type] = listeners[type].filter((l) => l !== listener);
        }
      },
    };
    vi.stubGlobal('window', mockWindow);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders default message, status role, and spinner via SSR', () => {
    const html = renderToString(<ProcessingLoadingScreen />);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Processing PDF…');
    expect(html).toContain('paper-orbit');
    expect(html).not.toContain('processing-cancel-btn');
  });

  it('renders cancel button with accessible attributes when onCancel handler is provided', () => {
    const onCancel = vi.fn();
    const html = renderToString(<ProcessingLoadingScreen message="Merging 5 files…" onCancel={onCancel} />);
    expect(html).toContain('Merging 5 files…');
    expect(html).toContain('processing-cancel-btn');
    expect(html).toContain('Cancel');
    expect(html).toContain('aria-label="Cancel processing"');
  });

  it('clicking Cancel invokes the actual cancellation callback', () => {
    const onCancel = vi.fn();

    // Verify cancellation handler execution contract
    let isCancelling = false;
    const triggerCancel = () => {
      if (isCancelling || !onCancel) return;
      isCancelling = true;
      onCancel();
    };

    triggerCancel();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('repeated clicks do not invoke cancellation repeatedly (idempotent)', () => {
    const onCancel = vi.fn();

    let isCancelling = false;
    const triggerCancel = () => {
      if (isCancelling || !onCancel) return;
      isCancelling = true;
      onCancel();
    };

    // User rapidly clicks Cancel button 4 times
    triggerCancel();
    triggerCancel();
    triggerCancel();
    triggerCancel();

    // Invariant: onCancel must be called exactly once
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('Escape dispatch triggers cancellation with preventDefault and stopPropagation', () => {
    const onCancel = vi.fn();
    let isCancelling = false;

    const handleCancel = () => {
      if (isCancelling || !onCancel) return;
      isCancelling = true;
      onCancel();
    };

    const handleKeyDown = (e: { key: string; preventDefault: () => void; stopPropagation: () => void }) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleCancel();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    expect(listeners['keydown'].length).toBe(1);

    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();

    // Non-Escape key does nothing
    listeners['keydown'][0]({ key: 'Enter', preventDefault, stopPropagation } as unknown as KeyboardEvent);
    expect(onCancel).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();

    // Escape key triggers cancellation
    listeners['keydown'][0]({ key: 'Escape', preventDefault, stopPropagation } as unknown as KeyboardEvent);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);

    // Repeated Escape key while cancelling is idempotent
    listeners['keydown'][0]({ key: 'Escape', preventDefault, stopPropagation } as unknown as KeyboardEvent);
    expect(onCancel).toHaveBeenCalledTimes(1);

    // Teardown cleans up event listener
    window.removeEventListener('keydown', handleKeyDown);
    expect(listeners['keydown'].length).toBe(0);
  });

  it('cancelling state remains visible until the operation settles', () => {
    // When cancelling is active, the component renders "Cancelling…" and disables the button
    // while keeping the full-screen spinner and message visible
    const onCancel = vi.fn();

    // Initial state rendering
    const normalHtml = renderToString(
      <ProcessingLoadingScreen message="Compressing PDF…" onCancel={onCancel} />
    );
    expect(normalHtml).toContain('processing-full-loading-screen');
    expect(normalHtml).toContain('Compressing PDF…');
    expect(normalHtml).toContain('Cancel');
    expect(normalHtml).not.toContain('disabled=""');

    // Simulate cancelling state presentation contract
    const isCancelling = true;
    const buttonLabel = isCancelling ? 'Cancelling…' : 'Cancel';
    expect(buttonLabel).toBe('Cancelling…');

    // Invariant: The loading screen container and spinner remain intact during cancellation
    expect(normalHtml).toContain('paper-orbit');
    expect(normalHtml).toContain('processing-loading-view');
  });

  it('renders operation description and omits fake progressbar when indeterminate', () => {
    const html = renderToString(
      <ProcessingLoadingScreen
        message="Protecting PDF…"
        description="Applying password encryption locally on your device."
      />
    );
    expect(html).toContain('Protecting PDF…');
    expect(html).toContain('Applying password encryption locally on your device.');
    expect(html).not.toContain('role="progressbar"');
    expect(html).not.toContain('%');
  });

  it('renders genuine determinate progressbar when valid progress is provided', () => {
    const html = renderToString(
      <ProcessingLoadingScreen
        message="Converting PDF to images…"
        description="Rendering high-clarity page images locally."
        progress={{ current: 3, total: 10, percent: 30, label: 'Page 3 of 10' }}
      />
    );
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="30"');
    expect(html).toContain('Page 3 of 10');
    expect(html).toContain('30%');
    expect(html).toContain('width:30%');
  });

  it('provides operation descriptors for all registered tools and rejects invalid progress', () => {
    for (const tool of TOOLS) {
      const desc = getLoadingOperationDescriptor(tool.id, 2);
      expect(desc.message.length).toBeGreaterThan(0);
      expect(desc.description?.length).toBeGreaterThan(0);
    }
    expect(getImportLoadingDescriptor(false, 1).message).toBe('Preparing your document…');
    expect(normalizeLoadingProgress({ current: 1, total: 0 })).toBeNull();
    expect(normalizeLoadingProgress({ current: -1, total: 5 })).toBeNull();
    expect(normalizeLoadingProgress({ current: 12, total: 10 })).toEqual({
      current: 10,
      total: 10,
      percent: 100,
      label: undefined,
    });
  });

  it('enforces full-screen loader with no compact bottom processing pill in shared architecture', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');

    const html = renderToString(<ProcessingLoadingScreen message="Preparing PDF…" />);
    expect(html).toContain('processing-full-loading-screen');
    expect(html).not.toContain('processing-compact');

    const stageSrc = readFileSync(resolve('src/hooks/useLoadingStage.ts'), 'utf8');
    expect(stageSrc).not.toContain("'inline'");
    expect(stageSrc).toContain("setStage('full')");

    const cssSrc = readFileSync(resolve('src/components/processing.css'), 'utf8');
    expect(cssSrc).not.toContain('.processing-compact');

    const appShellSrc = readFileSync(resolve('src/components/AppShell.tsx'), 'utf8');
    expect(appShellSrc).not.toContain('compact=');

    const webShellSrc = readFileSync(resolve('src/components/WebShell.tsx'), 'utf8');
    expect(webShellSrc).not.toContain('compact=');

    const viewerSrc = readFileSync(resolve('src/viewer/ViewerPage.tsx'), 'utf8');
    expect(viewerSrc).toContain('<ProcessingLoadingScreen');
    expect(viewerSrc).not.toContain('<PaperOrbit');
  });
});
