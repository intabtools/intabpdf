import type { CompositionPlan } from '../../../core/composition/plan';
import { displayRectToPdf, type PageGeometry } from '../../../core/pageGeometry';
import { full, rect, same, points, type Margins } from '../crop/model';

export type Paper = { width: number; height: number };
export type Layout = Paper & {
  mode: 'Compact' | 'Grid';
  across: boolean;
  cells: 2 | 4 | 6;
  margin: number;
  gap: number;
  align: 'Start' | 'Center' | 'End';
  percent: number;
};
export type Piece = {
  id: string;
  page: number;
  margins: Margins;
  label: string;
  originalLeaf?: boolean;
  instance?: string;
  rotation?: 0 | 90 | 180 | 270;
};
export type Position = { x: number; y: number; scale: number };
export type Group = { uid?: string; fixed?: Position[]; items: Piece[]; layout: Layout | null };
export type Book = { groups: Group[]; saved: Piece[] };
export type Item = Paper & { piece: Piece; scale: number; x: number; y: number };
export type Output = Paper & {
  uid?: string;
  fixed?: Position[];
  items: Item[];
  group: number;
  offset: number;
  layout: Layout | null;
};
export const mm = points.mm;
export const paperSizes = {
  A4: [210 * mm, 297 * mm],
  A3: [297 * mm, 420 * mm],
  A5: [148 * mm, 210 * mm],
  Letter: [612, 792],
  Legal: [612, 1008],
};
export const sizeLabel = (p: Paper) =>
  [p.width, p.height].map((x) => Number((x / mm).toFixed(1))).join(' × ') + ' mm';
export const original = (page: number): Piece => ({
  page,
  id: 'p' + page,
  margins: full,
  label: 'Page ' + (page + 1),
});
export const single = (piece: Piece): Group => ({ layout: null, items: [piece] });
export function initial(pages: PageGeometry[]): Book {
  return { groups: pages.map((_, i) => single({ ...original(i), originalLeaf: true })), saved: [] };
}
export function layoutFor({ width, height }: Paper, mode: Layout['mode'] = 'Compact'): Layout {
  // Original leaves can exceed the default-unit limit through UserUnit.
  // Fit only the initial paper for a new layout, keeping the full aspect ratio.
  const extent = Math.max(width, height);
  if (extent > 14400) {
    width = (width / extent) * 14400;
    height = (height / extent) * 14400;
  }
  return { width, height, mode, across: false, cells: 2, margin: 0, gap: 0, align: 'Center', percent: 100 };
}
export function check(l: Layout) {
  if (![l.width, l.height].every((n) => Number.isFinite(n) && n > 0 && n <= 14400))
    return 'Use paper dimensions above zero and up to 5,080 mm.';
  if (![l.gap, l.margin].every((n) => Number.isFinite(n) && n >= 0))
    return 'Use non-negative margins and spacing.';
  if (!(l.percent >= 1 && l.percent <= 100)) return 'Choose a scale between 1% and 100%.';
  const [cols, rows] = grid(l);
  if (l.width <= 2 * l.margin + l.gap * (cols - 1) || l.height <= 2 * l.margin + l.gap * (rows - 1))
    return 'Reduce margins or spacing to leave room for content.';
}
function grid(l: Layout) {
  if (l.mode === 'Compact') return [1, 1];
  const cols = l.cells === 2 ? 1 : 2,
    rows = l.cells / cols;
  return l.across ? [rows, cols] : [cols, rows];
}
export function natural(pages: PageGeometry[], piece: Piece) {
  const { width, height } = rect(pages[piece.page], piece.margins);
  return piece.rotation && piece.rotation % 180 ? { width: height, height: width } : { width, height };
}
export function positioned(pages: PageGeometry[], piece: Piece, pos: Position): Item {
  const b = natural(pages, piece);
  return { ...pos, piece, width: b.width * pos.scale, height: b.height * pos.scale };
}
function arrange(pages: PageGeometry[], { items, layout: l, fixed, uid }: Group, group: number): Output[] {
  const box = (p: Piece) => natural(pages, p);
  if (fixed && l)
    return [
      {
        uid,
        group,
        offset: 0,
        width: l.width,
        height: l.height,
        layout: l,
        fixed,
        items: items.map((p, i) => positioned(pages, p, fixed[i])),
      },
    ];

  if (!l) {
    const piece = items[0],
      { width, height } = box(piece);
    return [
      {
        uid,
        group,
        offset: 0,
        width,
        height,
        layout: null,
        items: [{ piece, x: 0, y: 0, width, height, scale: 1 }],
      },
    ];
  }
  const error = check(l);
  if (error) throw new Error(error);
  const { width, height, gap, margin, across } = l;
  const [cols, rows] = grid(l);
  const w = (width - 2 * margin - (cols - 1) * gap) / cols,
    h = (height - 2 * margin - (rows - 1) * gap) / rows;
  const align = l.align === 'Start' ? 0 : l.align === 'Center' ? 0.5 : 1;
  const sheets: Output[] = [];
  let cursor = 0;
  function next(offset: number) {
    cursor = 0;
    const sheet: Output = {
      uid: offset && uid ? uid + '-' + offset : uid,
      group,
      offset,
      width,
      height,
      layout: l,
      items: [],
    };
    sheets.push(sheet);
    return sheet;
  }
  let sheet = next(0);
  items.forEach((piece, index) => {
    const b = box(piece);
    const compact = l.mode === 'Compact';
    const scale = Math.min(compact ? l.percent / 100 : 1, w / b.width, h / b.height);
    const sw = b.width * scale,
      sh = b.height * scale;
    const length = across ? sw : sh;
    if (compact ? cursor + length > (across ? w : h) + 1e-9 : sheet.items.length === l.cells)
      sheet = next(index);
    const n = sheet.items.length;
    const col = across ? n % cols : Math.floor(n / rows);
    const row = across ? Math.floor(n / cols) : n % rows;
    const x = compact && across ? cursor : (compact ? 0 : col * (w + gap)) + Math.max(0, w - sw) * align;
    const y = compact && !across ? cursor : (compact ? 0 : row * (h + gap)) + Math.max(0, h - sh) * align;
    sheet.items.push({ piece, x: x + margin, y: y + margin, width: sw, height: sh, scale });
    cursor += length + gap;
  });
  return sheets;
}
export const output = (pages: PageGeometry[], groups: Group[]) =>
  groups.flatMap((g, i) => arrange(pages, g, i));
export const separate = (s: Output): Group => ({
  uid: s.uid,
  fixed: s.fixed,
  layout: s.layout,
  items: s.items.map((i) => i.piece),
});
// Split only the flow being addressed. Other Grid/Compact flows retain automatic reflow.
export function splitAt(groups: Group[], sheets: Output[], index: number) {
  const s = sheets[index];
  if (!s) return { groups, index: groups.length };
  const parts = sheets.filter((p) => p.group === s.group);
  return {
    groups: [...groups.slice(0, s.group), ...parts.map(separate), ...groups.slice(s.group + 1)],
    index: s.group + parts.indexOf(s),
  };
}
export function insert(groups: Group[], at: number, ...add: Group[]) {
  return [...groups.slice(0, at), ...add, ...groups.slice(at)];
}
export function place(groups: Group[], g: Group, pieces: Piece[], pages: PageGeometry[]) {
  const items = [...g.items, ...pieces];
  const replacement = { uid: g.uid, items, layout: g.layout ?? layoutFor(pages[g.items[0].page], 'Grid') };
  return groups.map((x) => (x === g ? replacement : x));
}
export function plan(sourceId: string, pages: PageGeometry[], sheets: Output[]): CompositionPlan {
  const regions = new Map<string, CompositionPlan['regions'][number]>();
  function region(p: Piece) {
    if (!regions.has(p.id)) {
      const g = pages[p.page];
      regions.set(p.id, { id: p.id, page: p.page, box: displayRectToPdf(g, rect(g, p.margins)) });
    }
    return p.id;
  }
  const result: CompositionPlan = { disjoint: true, sourceId, regions: [], sheets: [] };
  // Prefer the actual original even when a full-page copy was inserted before it.
  const leaves = new Map<number, Piece>();
  for (const sheet of sheets) {
    if (sheet.layout) continue;
    const piece = sheet.items[0].piece;
    const prior = leaves.get(piece.page);
    if (!prior || piece.originalLeaf || (!same(prior.margins, full) && same(piece.margins, full)))
      leaves.set(piece.page, piece);
  }
  sheets.forEach(({ items, width, height, layout }, i) => {
    const id = sheets[i].uid ?? String(i),
      p = items[0]?.piece;
    if (!layout && p && leaves.get(p.page) === p) {
      leaves.delete(p.page);
      result.sheets.push(
        same(p.margins, full)
          ? { id, kind: 'original', page: p.page }
          : { id, kind: 'crop', region: region(p) },
      );
    } else if (!items.length) result.sheets.push({ id, kind: 'blank', width, height });
    else
      result.sheets.push({
        id,
        kind: 'composed',
        width,
        height,
        placements: items.map(({ piece, x, y, scale }) => ({
          region: region(piece),
          x,
          y,
          scale,
          rotation: piece.rotation ?? 0,
        })),
      });
  });
  result.regions = [...regions.values()];
  return result;
}
