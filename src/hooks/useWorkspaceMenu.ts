import { positionPopup } from './positionPopup';
import { useLayoutEffect, useRef } from 'react';

export function useWorkspaceMenu(open: boolean, setOpen: (open: false) => void, point?: DOMRect) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const openerRef = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const panel = menu.current;
    if (!open || !panel || (!point && !trigger.current)) {
      openerRef.current = null;
      return;
    }
    if (!openerRef.current || !openerRef.current.isConnected || panel.contains(openerRef.current)) {
      const candidate = point ? document.activeElement : trigger.current;
      openerRef.current = candidate && !panel.contains(candidate) ? candidate : trigger.current;
    }
    const opener = openerRef.current;
    const items = () =>
      Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [role="menuitem"]:not(:disabled):not([aria-disabled="true"]), [role="menuitemcheckbox"]:not(:disabled):not([aria-disabled="true"]), [role="menuitemradio"]:not(:disabled):not([aria-disabled="true"])',
        ),
      ).filter(item => item.offsetWidth > 0);
    const stopPositioning = positionPopup(panel, point ?? trigger.current!);
    const dismiss = (event: Event) => {
      if (!panel.contains(event.target as Node) && (point || !trigger.current?.contains(event.target as Node))) setOpen(false);
    };
    const keyboard = (event: KeyboardEvent) => {
      if (panel.closest('[inert]')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        return;
      }
      const list = items();
      if (!list.length || !panel.contains(document.activeElement)) return;
      const index = list.indexOf(document.activeElement as HTMLElement);
      let next: number;
      switch (event.key) {
        case 'Home': next = 0; break;
        case 'End': next = list.length - 1; break;
        case 'ArrowDown': next = index === -1 ? 0 : (index + 1) % list.length; break;
        case 'ArrowUp': next = index <= 0 ? list.length - 1 : index - 1; break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (next !== index) list[next]?.focus();
    };
    items()[0]?.focus();
    document.addEventListener('keydown', keyboard, true);
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('keydown', keyboard, true);
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss);
      stopPositioning();
      if (panel.contains(document.activeElement) || document.activeElement === document.body) {
        if ((opener instanceof HTMLElement || opener instanceof SVGElement) && opener.isConnected) {
          opener.focus({ preventScroll: true });
        }
      }
    };
  }, [open, setOpen, point]);
  return { trigger, menu };
}
