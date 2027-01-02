import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFRef,
  PDFString,
  type PDFPage,
} from 'pdf-lib';
import { pageGeometry, type PdfBox } from '../pageGeometry';
import type { Draw, ResolvedPlan } from './plan';

const key = PDFName.of;
type Target = { item: Draw; page: PDFPage };

// Artwork and annotations must use exactly the same quarter-turn and scale.
// The embedded form already translates its origin, annotation coordinates do not.
export function placementMatrix({
  angle,
  scale: s,
  x,
  y,
  w,
  h,
}: Draw): [number, number, number, number, number, number] {
  switch (angle) {
    case 90:
      return [0, -s, s, 0, x, y + h];
    case 180:
      return [-s, 0, 0, -s, x + w, y + h];
    case 270:
      return [0, s, -s, 0, x + w, y];
    default:
      return [s, 0, 0, s, x, y];
  }
}
function point(item: Draw, x: number, y: number) {
  const [a, b, c, d, e, f] = placementMatrix(item);
  const u = x - item.region.box.left,
    v = y - item.region.box.bottom;
  return [a * u + c * v + e, b * u + d * v + f];
}
function contains(box: PdfBox, x: number, y: number) {
  return x >= box.left && x <= box.right && y >= box.bottom && y <= box.top;
}
function valid(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error('Cannot preserve link annotations. ' + reason);
}
function coordinate(array: PDFArray, i: number) {
  const value = array.lookup(i);
  valid(value instanceof PDFNumber && Number.isFinite(value.asNumber()), 'Expected explicit coordinates.');
  return value.asNumber();
}
function destination(dest: PDFArray, source: PDFPage, targets: Target[]) {
  const type = dest.lookup(1);
  if (type === key('Fit') && dest.size() === 2) {
    const { visible } = pageGeometry(source);
    valid(targets.length === 1, 'A whole-page destination needs one output placement.');
    const { page, item } = targets[0];
    valid(
      contains(item.region.box, visible.left, visible.bottom) &&
        contains(item.region.box, visible.right, visible.top),
      'A whole-page destination was cropped.',
    );
    return page.doc.context.obj([page.ref, 'FitR', item.x, item.y, item.x + item.w, item.y + item.h]);
  }
  valid(type === key('XYZ') && dest.size() === 5, 'Unsupported destination. Keep the target page.');
  const x = coordinate(dest, 2),
    y = coordinate(dest, 3);
  const matches = targets.filter(({ item }) => contains(item.region.box, x, y));
  valid(matches.length === 1, 'A destination needs exactly one placement containing its target.');
  const { item, page } = matches[0];
  const zoom = dest.lookup(4);
  valid(
    zoom === PDFNull || (zoom instanceof PDFNumber && zoom.asNumber() === 0),
    'Fixed destination zoom needs the original target page.',
  );
  return page.doc.context.obj([page.ref, 'XYZ', ...point(item, x, y), zoom]);
}

const linkKeys = new Set([
  'Type',
  'Subtype',
  'Rect',
  'P',
  'F',
  'A',
  'Dest',
  'H',
  'Border',
  'BS',
  'C',
  'Contents',
  'M',
]);
function validateLink(link: PDFDict, source: PDFPage, allowStructParent: boolean) {
  valid(
    link.lookup(key('Subtype')) === key('Link') &&
      link.keys().every((k) => {
        const name = k.decodeText();
        return linkKeys.has(name) || (allowStructParent && name === 'StructParent');
      }),
    'Only simple links can move. Keep pages with fields, appearances or other annotations.',
  );
  valid(!link.has(key('P')) || link.get(key('P')) === source.ref, 'Inconsistent source page.');
  const flags = link.lookupMaybe(key('F'), PDFNumber)?.asNumber() ?? 0;
  valid(flags === 0 || flags === 4, 'Unsupported visibility or rotation flags.');
  const border = link.lookupMaybe(key('Border'), PDFArray);
  valid(
    !border || (border.size() === 3 && [0, 1, 2].every((i) => coordinate(border, i) === 0)),
    'Unsupported link border.',
  );
  const bs = link.lookupMaybe(key('BS'), PDFDict);
  if (bs) {
    const width = bs.lookupMaybe(key('W'), PDFNumber)?.asNumber();
    valid(
      width === 0 && bs.keys().every((k) => ['Type', 'W', 'S'].includes(k.decodeText())),
      'Unsupported link border style.',
    );
  }
  const action = link.lookupMaybe(key('A'), PDFDict);
  valid(!!action !== link.has(key('Dest')), 'Expected one link action.');
  if (!action) return;
  const type = action.lookup(key('S'));
  const uri = type === key('URI');
  valid(
    (uri || type === key('GoTo')) &&
      action.keys().every((k) => ['Type', 'S', uri ? 'URI' : 'D'].includes(k.decodeText())),
    'Unsupported action or action chain.',
  );
  if (uri) {
    const value = action.lookup(key('URI'));
    valid(value instanceof PDFString || value instanceof PDFHexString, 'Invalid URI.');
    const url = value.decodeText();
    if (/^mailto:/i.test(url)) {
      valid(
        /^mailto:[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/i.test(url),
        'Invalid mailto address.',
      );
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error('Cannot preserve link annotations. Invalid HTTP or HTTPS address.');
    }
    valid(
      /^https?:\/\//i.test(url) &&
        /^[!-~]+$/.test(url) &&
        !url.includes('\\') &&
        parsed?.hostname &&
        !parsed.username &&
        !parsed.password,
      'Use an absolute HTTP or HTTPS address without credentials.',
    );
  }
}

// Replace only the owner's destination. Another link, bookmark or document
// action may still need the old array or action dictionary.
function setDestination(owner: PDFDict, action: PDFDict | undefined, mapped: PDFArray) {
  if (action) {
    const replacement = action.clone();
    replacement.set(key('D'), mapped);
    owner.set(key('A'), replacement);
  } else owner.set(key('Dest'), mapped);
}

export async function placeLinks(
  pages: PDFPage[],
  plan: ResolvedPlan,
  output: PDFPage[],
  checkpoint?: () => Promise<void>,
  allowStructParent = false,
) {
  const outlines = pages[0].doc.catalog.lookup(key('Outlines'));
  const first = outlines instanceof PDFDict && outlines.lookup(key('First'));
  if (!first && !pages.some((p) => p.node.Annots()?.size())) return;
  const targets = new Map<PDFPage, Target[]>();
  const byRef = new Map(pages.map((p) => [p.ref, p]));
  for (const [index, sheet] of plan.sheets.entries()) {
    if ('page' in sheet) continue;
    for (const item of sheet.items) {
      const source = pages[item.region.page];
      const list = targets.get(source) ?? [];
      list.push({ item, page: output[index] });
      targets.set(source, list);
    }
  }
  const retained = new Set([...plan.retained].map((i) => pages[i]));
  // Follow only the outline tree. Named destinations and unsupported actions
  // stay untouched and must still pass the final reference check.
  const pending = first instanceof PDFDict ? [first] : [];
  const visited = new Set<PDFDict>();
  while (pending.length) {
    if (checkpoint) await checkpoint();
    const bookmark = pending.pop()!;
    if (visited.has(bookmark)) continue;
    visited.add(bookmark);
    for (const k of ['First', 'Next']) {
      const child = bookmark.lookup(key(k));
      if (child instanceof PDFDict) pending.push(child);
    }
    const action = bookmark.lookup(key('A'));
    if (
      action &&
      (!(action instanceof PDFDict) ||
        action.lookup(key('S')) !== key('GoTo') ||
        action.has(key('Next')) ||
        bookmark.has(key('Dest')))
    )
      continue;
    const dest = action ? action.lookup(key('D')) : bookmark.lookup(key('Dest'));
    if (!(dest instanceof PDFArray)) continue;
    const target = byRef.get(dest.get(0) as PDFRef);
    if (target && !retained.has(target))
      setDestination(bookmark, action, destination(dest, target, targets.get(target) ?? []));
  }
  let steps = 0;
  for (const source of pages) {
    const placements = targets.get(source) ?? [];
    const keep = retained.has(source);
    for (const ref of source.node.Annots()?.asArray() ?? []) {
      if (checkpoint) await checkpoint();
      const link = source.doc.context.lookup(ref, PDFDict);
      const isLink = link.lookup(key('Subtype')) === key('Link');
      const action = isLink ? link.lookupMaybe(key('A'), PDFDict) : undefined;
      const dest = action ? action.lookup(key('D')) : link.lookup(key('Dest'));
      const target = dest instanceof PDFArray ? byRef.get(dest.get(0) as PDFRef) : undefined;
      const remap = isLink && target && !retained.has(target);
      if (!placements.length && !remap && keep) continue;
      const rect = link.lookup(key('Rect'), PDFArray);
      valid(rect.size() === 4, 'Invalid link rectangle.');
      // Either pair of opposite corners can define a PDF rectangle.
      const [x1, y1, x2, y2] = [0, 1, 2, 3].map((i) => coordinate(rect, i));
      const x = Math.min(x1, x2),
        y = Math.min(y1, y2);
      const u = Math.max(x1, x2),
        v = Math.max(y1, y2);
      valid(x < u && y < v, 'Invalid link rectangle.');
      const copies: Target[] = [];
      for (const placement of placements) {
        if (checkpoint && ++steps % 256 === 0) await checkpoint();
        const box = placement.item.region.box;
        if (x >= box.right || u <= box.left || y >= box.top || v <= box.bottom) continue;
        valid(
          contains(box, x, y) && contains(box, u, v),
          'Crop crosses an annotation. Move the edge into whitespace.',
        );
        copies.push(placement);
      }
      valid(
        keep || copies.length,
        'An annotation would be omitted. Keep the source page or include the entire annotation.',
      );
      if (!copies.length && !remap) continue;
      validateLink(link, source, allowStructParent);
      if (action?.lookup(key('S')) !== key('URI')) {
        valid(dest instanceof PDFArray && target, 'Use an explicit internal page destination.');
        if (remap) setDestination(link, action, destination(dest, target, targets.get(target) ?? []));
      }
      for (const { item, page } of copies) {
        if (checkpoint && ++steps % 256 === 0) await checkpoint();
        const [a, b] = point(item, x, y),
          [c, d] = point(item, u, v);
        const copy = link.clone();
        if (allowStructParent) copy.delete(key('StructParent'));
        copy.set(key('P'), page.ref);
        copy.set(
          key('Rect'),
          page.doc.context.obj([Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)]),
        );
        page.node.addAnnot(page.doc.context.register(copy));
      }
    }
  }
}
