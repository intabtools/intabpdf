// Fixed-position panels may live in a body portal. Visual viewport coordinates
// account for pinch zoom, keyboard occlusion and changes in orientation.
export function positionPopup(panel: HTMLElement, anchor: Element | DOMRect) {
  const viewport = window.visualViewport;
  const update = () => {
    const rect = anchor instanceof Element ? anchor.getBoundingClientRect() : anchor;
    const x = (viewport?.offsetLeft ?? 0) + 8;
    const y = (viewport?.offsetTop ?? 0) + 8;
    const width = (viewport?.width ?? innerWidth) - 16;
    const height = (viewport?.height ?? innerHeight) - 16;
    panel.style.maxHeight = `calc(${height}px - env(safe-area-inset-bottom, 0px))`;
    panel.style.maxWidth = `${width}px`;
    panel.style.right = 'auto';
    const w = panel.offsetWidth;
    const h = panel.offsetHeight;
    const left = anchor instanceof Element ? rect.right - w : rect.left;
    const below = rect.bottom + 4;
    const top = below + h <= y + height || rect.top - h - 4 < y ? below : rect.top - h - 4;
    panel.style.left = Math.max(x, Math.min(x + width - w, left)) + 'px';
    panel.style.top = Math.max(y, Math.min(y + height - h, top)) + 'px';
  };
  update();
  const observer = new ResizeObserver(update);
  observer.observe(panel);
  window.addEventListener('resize', update);
  window.addEventListener('scroll', update, true);
  viewport?.addEventListener('resize', update);
  viewport?.addEventListener('scroll', update);
  return () => {
    observer.disconnect();
    window.removeEventListener('resize', update);
    window.removeEventListener('scroll', update, true);
    viewport?.removeEventListener('resize', update);
    viewport?.removeEventListener('scroll', update);
  };
}
