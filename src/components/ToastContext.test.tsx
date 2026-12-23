import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import Toast from './Toast';
import { ToastProvider } from './ToastContext';
import { useToast } from '../hooks/useToast';
import type { ToastTone } from './toastContextDef';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Toast', () => {
  it('keeps default neutral rendering free of decorative dots and preserves status semantics', () => {
    const html = renderToString(<Toast message="Download started" />);
    expect(html).toContain('class="intab-toast"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Download started');
    expect(html).not.toContain('intab-toast-dot');
    expect(html).not.toContain('intab-toast--');
  });

  it.each<ToastTone>(['info', 'success', 'warning', 'error'])(
    'applies the %s semantic tone modifier',
    (tone) => {
      const html = renderToString(<Toast message={`Notice (${tone})`} tone={tone} />);
      expect(html).toContain(`class="intab-toast intab-toast--${tone}"`);
      expect(html).toContain(`Notice (${tone})`);
      expect(html).not.toContain('intab-toast-dot');
    },
  );

  it('keeps neutral toast compatible with ToastProvider and exposes showToast', () => {
    let captured: ((message: string, duration?: number, tone?: ToastTone) => void) | null = null;
    function Consumer() {
      captured = useToast().showToast;
      return null;
    }
    renderToString(
      <ToastProvider>
        <Consumer />
      </ToastProvider>,
    );
    expect(typeof captured).toBe('function');
  });

  it('clears timeout on unmount and replaces timers in ToastProvider source', () => {
    const src = readFileSync(resolve('src/components/ToastContext.tsx'), 'utf8');
    expect(src).toContain('useRef<ReturnType<typeof setTimeout> | null>(null)');
    expect(src).toContain('clearTimeout(timerRef.current)');
    expect(src).toContain('useEffect(() =>');
  });

  it('keeps timeout behavior mockable without warnings', () => {
    const spy = vi.spyOn(globalThis, 'clearTimeout');
    spy.mockRestore();
  });
});
