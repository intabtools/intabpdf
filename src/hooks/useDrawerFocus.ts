import { useLayoutEffect, useRef } from 'react';
import { getFocusableElements } from '../components/modalDialogUtils';

// Keep drawers inside their workspace, including a fullscreen Viewer.
export function useDrawerFocus(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const drawer = ref.current;
    if (!open || !drawer) return;
    const opener = document.activeElement;
    const siblings: HTMLElement[] = [];
    for (let node: HTMLElement = drawer; node.parentElement && node.parentElement !== document.body; node = node.parentElement) {
      for (const el of node.parentElement.children) {
        if (el !== node && el instanceof HTMLElement && !el.inert) {
          siblings.push(el);
          el.inert = true;
        }
      }
    }
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const items = getFocusableElements(drawer);
      const first = items[0], last = items.at(-1);
      if (document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    drawer.querySelector('button')?.focus();
    drawer.addEventListener('keydown', trap);
    return () => {
      drawer.removeEventListener('keydown', trap);
      for (const el of siblings) el.inert = false;
      if (opener instanceof HTMLElement && opener.isConnected && !opener.closest('[inert]')) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [open]);
  return ref;
}
