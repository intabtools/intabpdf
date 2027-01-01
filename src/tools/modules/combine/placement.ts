import type { PageGeometry } from '../../../core/pageGeometry';
import { clamp } from '../crop/model';
import {
  layoutFor,
  natural,
  original,
  output,
  positioned,
  splitAt,
  type Group,
  type Item,
  type Output,
  type Piece,
  type Position,
} from './model';

// Stamp new pages and instances at the transaction boundary. Sharing a source
// rectangle never implies sharing selection, position or crop edits.
export function identify(groups: Group[], allocate: () => string) {
  const ids = new Set<string>();
  const unique = (id?: string) => {
    const next = id && !ids.has(id) ? id : allocate();
    ids.add(next);
    return next;
  };
  return groups.map((g) => {
    const uid = unique(g.uid);
    const items = g.items.map((p) => {
      const instance = unique(p.instance);
      return instance === p.instance ? p : { ...p, instance };
    });
    return uid === g.uid && items.every((p, i) => p === g.items[i]) ? g : { ...g, uid, items };
  });
}

export function originalIndex(sheets: Output[], page: number) {
  return sheets.findIndex(
    (s) => !s.layout && s.items[0].piece.originalLeaf && s.items[0].piece.page === page,
  );
}
export function restoreAt(sheets: Output[], page: number) {
  const i = sheets.findIndex(
    (s) => !s.layout && s.items[0].piece.originalLeaf && s.items[0].piece.page > page,
  );
  return i < 0 ? sheets.length : i;
}
export function restorePage(groups: Group[], sheets: Output[], page: number) {
  if (originalIndex(sheets, page) >= 0) return groups;
  const split = splitAt(groups, sheets, restoreAt(sheets, page));
  const next = split.groups.slice();
  next.splice(split.index, 0, { items: [{ ...original(page), originalLeaf: true }], layout: null });
  return next;
}
export function replaceSheet(groups: Group[], sheets: Output[], index: number, g: Group, remove?: number) {
  const split = splitAt(groups, sheets, index);
  const next = split.groups.slice();
  next[split.index] = { ...g, uid: sheets[index].uid };
  if (remove !== undefined && remove !== index) {
    const target = groups[sheets[remove].group];
    if (!target.layout && target.items[0].originalLeaf) return next.filter((v) => v !== target);
  }
  return next;
}
export function fixedSheet(s: Output, items: Item[]): Group {
  return {
    uid: s.uid,
    layout: s.layout ?? layoutFor(s),
    items: items.map((i) => i.piece),
    fixed: items.map(({ x, y, scale }) => ({ x, y, scale })),
  };
}

const eps = 1e-8;
export function fits(s: Output, a: Item, ignore = -1) {
  const { margin: m = 0, gap = 0 } = s.layout ?? {};
  return (
    [a.x, a.y, a.width, a.height, a.scale].every(Number.isFinite) &&
    a.scale > 0 &&
    a.x >= m &&
    a.y >= m &&
    a.x + a.width <= s.width - m + eps &&
    a.y + a.height <= s.height - m + eps &&
    s.items.every(
      (b, i) =>
        i === ignore ||
        a.x + a.width + gap <= b.x + eps ||
        b.x + b.width + gap <= a.x + eps ||
        a.y + a.height + gap <= b.y + eps ||
        b.y + b.height + gap <= a.y + eps,
    )
  );
}

// Find a gap without moving a single existing item. Candidate edges come from
// the sheet and occupied rectangles. Try the next centered row first.
export function vacancy(s: Output, a: Item, ignore = -1) {
  const { margin: m = 0, gap = 0 } = s.layout ?? {};
  const others = s.items.filter((_, i) => i !== ignore);
  const center = (s.width - a.width) / 2;
  const right = s.width - m - a.width;
  const xs = new Set([center, m, right]);
  const ys = new Set<number>();
  for (const b of others) {
    xs.add(b.x + b.width + gap);
    xs.add(b.x - a.width - gap);
    ys.add(b.y + b.height + gap);
  }
  ys.add(m);
  for (const y of ys) {
    if (y + a.height > s.height - m + eps) continue;
    for (const x of xs) {
      const next = { ...a, x, y };
      if (fits(s, next, ignore)) return next;
    }
  }
}

// In a free arrangement keep the old anchor wherever possible. A crop on
// untouched paper starts a new compact flow with the original paper size.
export function placeOne(
  pages: PageGeometry[],
  s: Output,
  p: Piece,
  at?: number,
  drop?: { x: number; y: number },
) {
  const old = at === undefined ? undefined : s.items[at];
  const piece = { ...p, instance: old?.piece.instance ?? p.instance, originalLeaf: false };
  const all = s.items.map((i) => i.piece);
  if (at === undefined) all.push(piece);
  else all[at] = piece;
  const layout = s.layout ?? layoutFor(s);
  if (!s.fixed && !drop && (!s.layout || s.layout.mode === 'Compact')) {
    const auto = { items: all, layout };
    const [first, ...rest] = output(pages, [auto]);
    if (
      !rest.length &&
      first.items[at ?? all.length - 1].scale === 1 &&
      first.items.every(
        (a, i) =>
          i === at ||
          i === s.items.length ||
          (a.scale === s.items[i].scale && a.x === s.items[i].x && a.y === s.items[i].y),
      )
    )
      return auto;
    // Two tall cutouts may fit across the sheet only if the first one
    // moves off center. Automatic sheets may reflow at the same scale.
    if (!old && s.items.every((a) => a.scale === 1)) {
      const across = { items: all, layout: { ...layout, across: !layout.across } };
      const trial = output(pages, [across]);
      if (trial.length === 1 && trial[0].items.every((a) => a.scale === 1)) return across;
    }
  }
  const item = positioned(pages, piece, { x: old?.x ?? 0, y: old?.y ?? 0, scale: old?.scale ?? 1 });
  if (drop) {
    item.x = Math.max(0, Math.min(drop.x - item.width / 2, s.width - item.width));
    item.y = Math.max(0, Math.min(drop.y - item.height / 2, s.height - item.height));
  }
  const valid = (old || drop) && fits(s, item, at) ? item : vacancy(s, item, at);
  if (valid) {
    const items = s.items.slice();
    items[at ?? items.length] = valid;
    return fixedSheet(s, items);
  }
}

export function fitTogether(pages: PageGeometry[], s: Output, items: Piece[]) {
  const l = s.layout ?? layoutFor(s);
  const sizes = items.map((p) => natural(pages, p));
  const span = sizes.reduce((h, b) => h + b.height, 0);
  const available = s.height - l.margin * 2 - l.gap * (items.length - 1);
  const scale = sizes.reduce(
    (k, b) => Math.min(k, (s.width - l.margin * 2) / b.width),
    Math.min(1, available / span),
  );
  if (scale < 0.01) return;
  const layout = { ...l, mode: 'Compact' as const, percent: scale * 100, across: false };
  return { layout, items };
}

export function swap(s: Output, i: number, j: number) {
  const items = s.items.slice();
  if (!items[i] || !items[j]) return;
  const a = items[i],
    b = items[j];
  // Exchange the two outer edges and preserve the gap between unequal pieces.
  const m = s.layout?.margin ?? 0;
  const vertical = a.y + a.height <= b.y + eps || b.y + b.height <= a.y + eps;
  const move = (src: Item, dest: Item) => {
    const x = vertical
      ? dest.x + (dest.width - src.width) / 2
      : dest.x + (dest.x > src.x ? dest.width - src.width : 0);
    const y = vertical
      ? dest.y + (dest.y > src.y ? dest.height - src.height : 0)
      : dest.y + (dest.height - src.height) / 2;
    return { ...src, x: clamp(x, m, s.width - m - src.width), y: clamp(y, m, s.height - m - src.height) };
  };
  items[i] = move(b, a);
  items[j] = move(a, b);
  const next = { ...s, items };
  if (fits(next, items[i], i) && fits(next, items[j], j)) return fixedSheet(s, items);
}

export function dragItem(s: Output, i: number, dx: number, dy: number, corner: string, snap: number): Item {
  const a = s.items[i];
  const m = s.layout?.margin ?? 0;
  if (!corner) {
    const axis = (n: number, min: number, max: number) => {
      const c = (min + max) / 2;
      return Math.abs(n - c) < snap ? c : n < min + snap ? min : n > max - snap ? max : n;
    };
    return {
      ...a,
      x: axis(a.x + dx, m, s.width - m - a.width),
      y: axis(a.y + dy, m, s.height - m - a.height),
    };
  }
  const west = corner.includes('w'),
    north = corner.includes('n');
  const right = a.x + a.width,
    bottom = a.y + a.height;
  const change =
    1 +
    ((west ? -dx : dx) * a.width + (north ? -dy : dy) * a.height) / (a.width * a.width + a.height * a.height);
  const limit = Math.min(
    (west ? right - m : s.width - m - a.x) / a.width,
    (north ? bottom - m : s.height - m - a.y) / a.height,
  );
  const k = clamp(change, Math.min(1, 0.01 / a.scale), limit);
  const width = k * a.width,
    height = k * a.height;
  return {
    ...a,
    x: west ? Math.max(m, right - width) : a.x,
    y: north ? Math.max(m, bottom - height) : a.y,
    width,
    height,
    scale: a.scale * k,
  };
}

export function rescale(a: Item, pos: Position): Item {
  return { ...a, ...pos, width: (a.width * pos.scale) / a.scale, height: (a.height * pos.scale) / a.scale };
}
