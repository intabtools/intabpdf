// Keep the full header in flow so a change of scroll direction cannot move the page.
import { useLayoutEffect, type RefObject } from 'react';

export function useWebHeader(scrollRef: RefObject<HTMLElement | null>, enabled: boolean, routeKey: string) {
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const header = scroller?.querySelector<HTMLElement>('.wh');
    const nav = header?.querySelector<HTMLElement>('.wnav');
    if (!enabled || !scroller || !header || !nav) return;

    let anchor = scroller.scrollTop;
    let twoRows = false;
    let frame = 0;
    const viewport = window.visualViewport;
    const compact = (hidden: boolean) => {
      if (nav.inert === hidden) return;
      nav.inert = hidden;
      header.toggleAttribute('data-compact', hidden);
    };
    const measure = () => {
      twoRows = nav.offsetTop >= (header.querySelector('.wlogo')?.getBoundingClientRect().height ?? 0);
      if (!twoRows) compact(false);
      anchor = scroller.scrollTop;
    };
    const onScroll = () => {
      if (!twoRows) return;
      const top = Math.max(0, Math.min(scroller.scrollTop, scroller.scrollHeight - scroller.clientHeight));
      if (top <= 2) compact(false);
      else if (top - anchor >= 24 && top > nav.offsetHeight && !nav.contains(document.activeElement)) {
        compact(true);
      } else if (anchor - top >= 16) compact(false);
      // Accumulate small movements, resetting at a change of direction.
      anchor = nav.inert ? Math.max(top, anchor) : Math.min(top, anchor);
      if (top <= 2) anchor = top;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Tab' && !document.querySelector('[aria-modal=true]')) {
        compact(false);
        anchor = scroller.scrollTop;
      }
    };
    const revealField = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const field = document.activeElement;
        if (!(field instanceof HTMLElement) || !scroller.contains(field) || header.contains(field)) return;
        if (!field.matches('input, textarea, [contenteditable=true], :focus-visible')) return;
        const rect = field.getBoundingClientRect();
        const top = Math.max(header.getBoundingClientRect().bottom, viewport?.offsetTop ?? 0) + 8;
        const bottom = (viewport ? viewport.height + viewport.offsetTop : scroller.clientHeight) - 8;
        if (field.matches('.done')) return;
        if (rect.height > bottom - top) {
          // A tall editor can outgrow the viewport above the on-screen keyboard.
          // Use all that space without undoing a scroll to the caret further down.
          if (rect.top > top || rect.bottom <= top) scroller.scrollTop += rect.top - top;
        } else if (rect.top < top) scroller.scrollTop += rect.top - top;
        else if (rect.bottom > bottom) scroller.scrollTop += rect.bottom - bottom;
        anchor = scroller.scrollTop;
      });
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    scroller.addEventListener('scroll', onScroll, { passive: true });
    scroller.addEventListener('focusin', revealField);
    viewport?.addEventListener('resize', revealField);
    window.addEventListener('keydown', onKey, true);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('focusin', revealField);
      viewport?.removeEventListener('resize', revealField);
      window.removeEventListener('keydown', onKey, true);
      compact(false);
    };
  }, [scrollRef, enabled, routeKey]);
}
