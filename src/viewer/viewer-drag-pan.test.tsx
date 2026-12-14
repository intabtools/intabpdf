import { describe, expect, it } from 'vitest';
import { canScrollContainerPan, isPanBlockedTarget } from './useViewerDragPan';

describe('Viewer Drag-to-Pan Helpers', () => {
  it('activates pan only when content overflows the scroll container horizontally or vertically', () => {
    expect(canScrollContainerPan(1920, 1920, 1080, 1080)).toBe(false);
    expect(canScrollContainerPan(1921, 1920, 1080, 1080)).toBe(false); // within 1px rounding tolerance
    expect(canScrollContainerPan(2380, 1920, 1080, 1080)).toBe(true);
    expect(canScrollContainerPan(1920, 1920, 2600, 1080)).toBe(true);
    expect(canScrollContainerPan(2412, 1920, 3400, 1440)).toBe(true);
  });

  it('blocks panning over interactive controls, links, and selectable text spans while allowing empty page space', () => {
    const makeEl = (matchedSelector: string | null, roleAttr: string | null = null) =>
      ({
        closest: (selector: string) => {
          if (!matchedSelector) return null;
          if (selector.includes(matchedSelector)) {
            return { getAttribute: () => roleAttr } as unknown as Element;
          }
          return null;
        },
      }) as unknown as Element;

    const fakeSpan = {
      closest: (sel: string) =>
        sel.includes('.textLayer span')
          ? ({ getAttribute: () => null } as unknown as Element)
          : null,
    } as unknown as Element;

    // Text span blocks panning when copying is allowed, allows panning when copying is restricted
    expect(isPanBlockedTarget(fakeSpan, true)).toBe(true);
    expect(isPanBlockedTarget(fakeSpan, false)).toBe(false);

    // Non-text canvas / page surface allows panning
    expect(isPanBlockedTarget(makeEl(null), true)).toBe(false);

    // Image overlay span with role="img" allows panning
    const imgSpan = {
      closest: (sel: string) =>
        sel.includes('.textLayer span')
          ? ({ getAttribute: () => 'img' } as unknown as Element)
          : null,
    } as unknown as Element;
    expect(isPanBlockedTarget(imgSpan, true)).toBe(false);

    // Links, buttons, and floating controls block panning
    const fakeButton = {
      closest: (sel: string) => (sel.includes('button') ? ({} as Element) : null),
    } as unknown as Element;
    expect(isPanBlockedTarget(fakeButton, true)).toBe(true);
    expect(isPanBlockedTarget(fakeButton, false)).toBe(true);
  });
});
