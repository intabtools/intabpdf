// Preview and apply the same proposed arrangement. Original page indices never change.
import type { PageGeometry } from '../../../core/pageGeometry';
import { placeOne } from './placement';
import { full, same } from '../crop/model';
import {
  insert,
  layoutFor,
  output,
  place,
  single,
  splitAt,
  type Group,
  type Layout,
  type Output,
  type Piece,
} from './model';

export type PlacementOptions = {
  mode?: Layout['mode'] | 'Separate';
  action?: 'replace' | 'insert' | 'append';
  position?: number;
  only?: boolean;
  across?: boolean;
  cells?: Layout['cells'];
  target?: number;
};

function newSheets(pages: PageGeometry[], items: Piece[], options: PlacementOptions): Group[] {
  if (options.mode === 'Separate') return items.map(single);
  const source = pages[items[0].page];
  // Prefer original-size crops if they pack at least as well as two per sheet.
  if (!options.mode && items.every((p) => !same(p.margins, full))) {
    for (const across of [false, true]) {
      const compact = [{ items, layout: { ...layoutFor(source), across } }];
      if (output(pages, compact).length <= Math.ceil(items.length / 2)) return compact;
    }
  }
  const layout = layoutFor(source, options.mode ?? (items.length > 1 ? 'Grid' : 'Compact'));
  return [{ items, layout: { ...layout, cells: options.cells ?? 2, across: options.across ?? false } }];
}

export function propose(
  pages: PageGeometry[],
  groups: Group[],
  sheets: Output[],
  current: number,
  selected: Piece[],
  options: PlacementOptions,
) {
  if (!selected.length) return;
  if (options.only) {
    groups = [];
    sheets = [];
  }
  const originals = new Set(selected.map((x) => x.page));
  const eligible = sheets.flatMap((s, i) =>
    !s.layout && s.items[0].piece.originalLeaf && originals.has(s.items[0].piece.page) ? [i] : [],
  );
  const target = Math.min(options.target ?? current, sheets.length - 1);
  const action =
    options.action === 'append' && sheets.length
      ? 'append'
      : options.action !== 'insert' && eligible.length
        ? 'replace'
        : 'insert';
  const replace = action === 'replace' ? eligible : [];
  const removed = new Set(replace.map((i) => sheets[i].group));
  const keep = sheets.filter((s) => !removed.has(s.group));
  const position =
    action === 'append' ? target : Math.min(options.position ?? replace[0] ?? keep.length, keep.length);
  let next: Group[];
  if (action === 'append') {
    const parts = splitAt(groups, sheets, position);
    const destination = parts.groups[parts.index];
    if (destination.fixed) {
      next = parts.groups.slice();
      let currentSheet = sheets[position];
      for (const [i, piece] of selected.entries()) {
        const placed = placeOne(pages, currentSheet, piece);
        if (!placed) {
          next.splice(parts.index + 1, 0, ...newSheets(pages, selected.slice(i), {}));
          break;
        }
        next[parts.index] = placed;
        currentSheet = output(pages, [placed])[0];
      }
    } else next = place(parts.groups, destination, selected, pages);
  } else {
    // Preserve unrelated flows, splitting only at the insertion boundary.
    const existing = groups.filter((_, i) => !removed.has(i));
    const boundary = keep[position];
    let slot = boundary ? existing.indexOf(groups[boundary.group]) : existing.length;
    if (boundary?.offset) {
      const affected = groups[boundary.group];
      existing.splice(
        slot,
        1,
        { ...affected, items: affected.items.slice(0, boundary.offset) },
        { ...affected, uid: boundary.uid, items: affected.items.slice(boundary.offset) },
      );
      slot++;
    }
    next = insert(existing, slot, ...newSheets(pages, selected, options));
  }
  const preview = output(pages, next);
  const layout = preview[position].layout;
  const replaced = replace.map((i) => sheets[i].items[0].piece.page + 1);
  return {
    groups: next,
    sheets: preview,
    position,
    action,
    replaced,
    canReplace: !!eligible.length,
    remaining: keep.length,
    mode: layout?.mode ?? ('Separate' as const),
    cells: layout?.cells,
    across: layout?.across,
  };
}
export type Proposal = NonNullable<ReturnType<typeof propose>>;
