export interface SelectOption<T extends string | number = string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export interface SelectMenuLayout {
  placement: 'bottom' | 'top';
  left: number;
  width: number;
  maxHeight: number;
  top?: number;
  bottom?: number;
}

export function findFirstEnabledIndex<T extends string | number>(
  options: readonly SelectOption<T>[],
): number {
  return options.findIndex((opt) => !opt.disabled);
}

export function findLastEnabledIndex<T extends string | number>(
  options: readonly SelectOption<T>[],
): number {
  for (let i = options.length - 1; i >= 0; i--) {
    if (!options[i].disabled) return i;
  }
  return -1;
}

export function findNextEnabledIndex<T extends string | number>(
  options: readonly SelectOption<T>[],
  currentIndex: number,
  delta: 1 | -1,
): number {
  if (options.length === 0) return -1;
  let next = currentIndex;
  while (true) {
    next += delta;
    if (next < 0 || next >= options.length) {
      return currentIndex;
    }
    if (!options[next].disabled) {
      return next;
    }
  }
}

export function findTypeaheadIndex<T extends string | number>(
  options: readonly SelectOption<T>[],
  query: string,
  currentIndex: number,
): number {
  const normalized = query.trim().toLowerCase();
  if (!normalized || options.length === 0) return -1;

  const isSingleChar = normalized.length === 1;
  const start = isSingleChar && currentIndex >= 0
    ? (currentIndex + 1) % options.length
    : Math.max(0, currentIndex);

  for (let offset = 0; offset < options.length; offset++) {
    const idx = (start + offset) % options.length;
    const opt = options[idx];
    if (!opt.disabled && opt.label.trim().toLowerCase().startsWith(normalized)) {
      return idx;
    }
  }

  return -1;
}

export function computeSelectMenuLayout(params: {
  triggerRect: { left: number; right: number; top: number; bottom: number; width: number };
  viewportW: number;
  viewportH: number;
  safeTop?: number;
  safeBottom?: number;
  optionCount: number;
  compact?: boolean;
}): SelectMenuLayout {
  const {
    triggerRect,
    viewportW,
    viewportH,
    safeTop = 0,
    safeBottom = viewportH,
    optionCount,
    compact = false,
  } = params;
  const margin = 8;
  const gap = 6;
  const maxMenuHeight = 260;

  const topBound = Math.max(margin, safeTop + margin);
  const bottomBound = Math.min(viewportH - margin, safeBottom - margin);

  const targetWidth = Math.max(triggerRect.width, compact ? 96 : 168);
  const width = Math.min(targetWidth, Math.max(80, viewportW - margin * 2));
  const rawLeft = compact ? triggerRect.right - width : triggerRect.left;
  const left = Math.max(margin, Math.min(rawLeft, viewportW - width - margin));

  const estimatedHeight = Math.min(maxMenuHeight, Math.max(48, optionCount * 38 + 12));
  const spaceBelow = Math.max(0, bottomBound - (triggerRect.bottom + gap));
  const spaceAbove = Math.max(0, triggerRect.top - gap - topBound);

  if (spaceBelow < Math.min(estimatedHeight, 220) && spaceAbove > spaceBelow) {
    return {
      placement: 'top',
      left,
      width,
      maxHeight: Math.max(96, Math.min(maxMenuHeight, spaceAbove)),
      bottom: Math.max(margin, viewportH - triggerRect.top + gap),
    };
  }

  return {
    placement: 'bottom',
    left,
    width,
    maxHeight: Math.max(96, Math.min(maxMenuHeight, spaceBelow)),
    top: triggerRect.bottom + gap,
  };
}
