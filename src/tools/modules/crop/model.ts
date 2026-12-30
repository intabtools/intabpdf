import { displayRectToPdf, type PageGeometry } from '../../../core/pageGeometry';
import type { CompositionPlan } from '../../../core/composition/plan';

// Fractions of the displayed page, independent of zoom, rotation and UserUnit.
export const edges = ['top', 'bottom', 'left', 'right'] as const;
export type Edge = (typeof edges)[number];
export type Margins = Readonly<Record<Edge, number>>;
export const full: Margins = { top: 0, bottom: 0, left: 0, right: 0 };
export const handles = {
  nw: 'top left',
  n: 'top',
  ne: 'top right',
  e: 'right',
  se: 'bottom right',
  s: 'bottom',
  sw: 'bottom left',
  w: 'left',
};
export type Handle = keyof typeof handles | 'move';
export const points = { mm: 72 / 25.4, in: 72, pt: 1 };
export type Unit = keyof typeof points;
export const presets: Record<Edge, Margins> = {
  top: { ...full, bottom: 0.5 },
  bottom: { ...full, top: 0.5 },
  left: { ...full, right: 0.5 },
  right: { ...full, left: 0.5 },
};

export function same(a: Margins, b: Margins) {
  return edges.every((edge) => a[edge] === b[edge]);
}

export function valid(m: Margins) {
  return (
    edges.every((edge) => Number.isFinite(m[edge]) && m[edge] >= 0) &&
    m.left + m.right < 1 &&
    m.top + m.bottom < 1
  );
}

export function clamp(n: number, low: number, high: number) {
  return Math.min(high, Math.max(low, n));
}

export function adjust(
  m: Margins,
  handle: Handle,
  dx: number,
  dy: number,
  minWidth: number,
  minHeight: number,
): Margins {
  if (handle === 'move') {
    const x = clamp(dx, -m.left, m.right),
      y = clamp(dy, -m.top, m.bottom);
    return { left: m.left + x, right: m.right - x, top: m.top + y, bottom: m.bottom - y };
  }
  // A numeric crop can already be smaller than a pointer target. Don't
  // enlarge it just by touching it, or flip an edge through its opposite.
  const limit = (n: number, start: number, opposite: number, min: number) =>
    clamp(n, 0, Math.max(start, 1 - opposite - min));
  return {
    left: handle.includes('w') ? limit(m.left + dx, m.left, m.right, minWidth) : m.left,
    top: handle.includes('n') ? limit(m.top + dy, m.top, m.bottom, minHeight) : m.top,
    right: handle.includes('e') ? limit(m.right - dx, m.right, m.left, minWidth) : m.right,
    bottom: handle.includes('s') ? limit(m.bottom - dy, m.bottom, m.top, minHeight) : m.bottom,
  };
}

// Cancel floating-point noise when restoring decimal point measurements
// from fractions (e.g. 12.75 / 300 * 300). Keep exact page endpoints.
function distance(length: number, fraction: number) {
  const n = length * fraction;
  const rounded = Number(n.toFixed(8));
  return Math.abs(n - rounded) <= Number.EPSILON * n ? rounded : n;
}
export function rect(g: PageGeometry, m: Margins) {
  const x = distance(g.width, m.left),
    y = distance(g.height, m.top);
  return {
    x,
    y,
    width: g.width - x - distance(g.width, m.right),
    height: g.height - y - distance(g.height, m.bottom),
  };
}

export type Settings = { crops: ReadonlyMap<number, Margins>; keepPaper: boolean };
export function apply(settings: Settings, pages: number[], m: Margins): Settings {
  if (!valid(m)) throw new Error('Keep a positive width and height inside the page.');
  if (pages.every((i) => same(settings.crops.get(i) ?? full, m))) return settings;
  const crops = new Map(settings.crops);
  for (const page of pages) {
    if (same(m, full)) crops.delete(page);
    else crops.set(page, m);
  }
  return { ...settings, crops };
}

export function cropPlan(
  sourceId: string,
  pages: PageGeometry[],
  { crops, keepPaper }: Settings,
): CompositionPlan {
  const plan: CompositionPlan = { sourceId, regions: [], sheets: [] };
  pages.forEach((g, page) => {
    const id = String(page);
    const m = crops.get(page);
    if (!m) {
      plan.sheets.push({ id, kind: 'original', page });
      return;
    }
    const display = rect(g, m);
    const box = displayRectToPdf(g, display);
    plan.regions.push({ id, page, box });
    plan.sheets.push(
      keepPaper
        ? {
            id,
            kind: 'composed',
            width: g.width,
            height: g.height,
            placements: [{ region: id, x: display.x, y: display.y, scale: 1, rotation: 0 }],
          }
        : { id, kind: 'crop', region: id },
    );
  });
  return plan;
}
