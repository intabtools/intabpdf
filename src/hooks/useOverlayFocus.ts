import { useId, useLayoutEffect, useRef, type RefObject } from 'react';
import { getFocusableElements, isTopModal, popModal, pushModal } from '../components/modalDialogUtils';

// The preview and command palette have custom chrome but share the modal stack.
export function useOverlayFocus(open: boolean, initialFocus: RefObject<HTMLElement | null>) {
  const id = useId();
  const backdrop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = backdrop.current;
    if (!open || !root) return;

    const previous = document.activeElement;
    pushModal({ id, backdropEl: root, dialogEl: root });
    initialFocus.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !isTopModal(id)) return;
      const items = getFocusableElements(root);
      const first = items[0];
      const last = items[items.length - 1];
      if (!root.contains(document.activeElement) || document.activeElement === (e.shiftKey ? first : last)) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      const { wasTop } = popModal(id);
      if (wasTop && previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open, initialFocus, id]);
  return backdrop;
}
