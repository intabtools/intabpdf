import {
  decodePDFRawStream, PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber,
  PDFRawStream, PDFRef, PDFStream, PDFString,
  type PDFDocument, type PDFObject, type PDFPage,
} from 'pdf-lib';

const key = PDFName.of;

// Flatten the surviving pairs in sorted order. This also removes stale /Limits
// and empty branches when a destination or structure parent disappears.
function filterTree(root: PDFDict, pairs: 'Names' | 'Nums', keep: (k: PDFObject, v: PDFObject) => boolean) {
  const result = root.context.obj([]);
  const visited = new Set<PDFDict>();
  function visit(node: PDFDict) {
    if (visited.has(node)) throw new Error('Invalid PDF name or number tree.');
    visited.add(node);
    const entries = node.lookupMaybe(key(pairs), PDFArray);
    if (entries) {
      for (let i = 0; i < entries.size(); i += 2) {
        const k = entries.get(i);
        const v = entries.get(i + 1);
        if (!v) throw new Error('Incomplete PDF name or number tree.');
        if (keep(k, v)) {
          result.push(k);
          result.push(v);
        }
      }
    }
    const kids = node.lookupMaybe(key('Kids'), PDFArray);
    if (kids) for (let i = 0; i < kids.size(); i++) visit(kids.lookup(i, PDFDict));
  }
  visit(root);
  root.delete(key('Kids'));
  root.delete(key('Limits'));
  root.set(key(pairs), result);
  return result;
}

// Labels use numeric page indices instead of page references. Restart a
// numbering range at each gap so surviving pages retain their original labels.
function repairPageLabels(doc: PDFDocument, pageCount: number, removed: Set<number>) {
  const labels = doc.catalog.lookupMaybe(key('PageLabels'), PDFDict);
  if (!labels) return;
  const ranges = filterTree(labels, 'Nums', () => true);
  const result = doc.context.obj([]);
  let next = 0;
  let start = -1;
  let outputIndex = 0;
  for (let i = 0; i < pageCount; i++) {
    if (next < ranges.size() && ranges.lookup(next, PDFNumber).asNumber() === i) {
      start = i;
      next += 2;
    }
    if (removed.has(i)) continue;
    if (start >= 0 && (i === start || removed.has(i - 1))) {
      const label = ranges.lookup(next - 1, PDFDict).clone();
      if (label.has(key('S'))) {
        const first = label.lookupMaybe(key('St'), PDFNumber)?.asNumber() ?? 1;
        label.set(key('St'), PDFNumber.of(first + i - start));
      }
      result.push(PDFNumber.of(outputIndex));
      result.push(label);
    }
    outputIndex++;
  }
  labels.set(key('Nums'), result);
}

function cleanDestinations(doc: PDFDocument, removed: Set<PDFRef>) {
  const lostNames = new Set<string>();
  const { catalog, context } = doc;
  function lost(value?: PDFObject): boolean {
    const dest = context.lookup(value);
    if (dest instanceof PDFArray) {
      const page = dest.get(0);
      return page instanceof PDFRef && removed.has(page);
    }
    if (dest instanceof PDFString || dest instanceof PDFHexString || dest instanceof PDFName) {
      return lostNames.has(dest.decodeText());
    }
    return false;
  }
  function lostEntry(value: PDFObject) {
    const entry = context.lookup(value);
    return lost(entry instanceof PDFDict ? entry.get(key('D')) : entry);
  }

  const legacy = catalog.lookupMaybe(key('Dests'), PDFDict);
  if (legacy) for (const [k, v] of legacy.entries()) {
    if (lostEntry(v)) {
      lostNames.add(k.decodeText());
      legacy.delete(k);
    }
  }
  const dests = catalog.lookupMaybe(key('Names'), PDFDict)?.lookupMaybe(key('Dests'), PDFDict);
  if (dests) filterTree(dests, 'Names', (k, v) => {
    if (!lostEntry(v)) return true;
    const name = context.lookup(k);
    if (name instanceof PDFString || name instanceof PDFHexString) lostNames.add(name.decodeText());
    return false;
  });

  function lostAction(value?: PDFObject) {
    const action = context.lookup(value);
    return action instanceof PDFDict && action.lookup(key('S')) === key('GoTo') && lost(action.get(key('D')));
  }
  const open = catalog.get(key('OpenAction'));
  if (lost(open) || lostAction(open)) catalog.delete(key('OpenAction'));
  return (item: PDFDict) => lost(item.get(key('Dest'))) || lostAction(item.get(key('A')));
}

// Reconnect both directions of the sibling list. Keep a heading with surviving
// children, but never redirect an obsolete bookmark to a different page.
function repairOutlines(root: PDFDict, lost: (item: PDFDict) => boolean) {
  const seen = new Set<PDFDict>();
  function repair(parent: PDFDict): number {
    let next = parent.get(key('First'));
    let previous: PDFObject | undefined;
    let count = 0;
    parent.delete(key('First'));
    parent.delete(key('Last'));
    while (next) {
      const ref = next;
      const item = root.context.lookup(ref, PDFDict);
      if (seen.has(item)) throw new Error('Invalid circular PDF bookmarks.');
      seen.add(item);
      next = item.get(key('Next'));
      const children = repair(item);
      if (lost(item)) {
        if (!item.has(key('First'))) continue;
        item.delete(key('Dest'));
        item.delete(key('A'));
      }
      item.delete(key('Next'));
      item.delete(key('Prev'));
      if (previous) {
        root.context.lookup(previous, PDFDict).set(key('Next'), ref);
        item.set(key('Prev'), previous);
      } else {
        parent.set(key('First'), ref);
      }
      previous = ref;
      count += 1 + children;
    }
    if (previous) parent.set(key('Last'), previous);
    const closed = (parent.lookupMaybe(key('Count'), PDFNumber)?.asNumber() ?? 0) < 0;
    if (count) parent.set(key('Count'), PDFNumber.of(closed ? -count : count));
    else parent.delete(key('Count'));
    return closed ? 0 : count;
  }
  repair(root);
}

// Only Do invokes an XObject. Names inside strings, comments, or other
// operators must not keep a deleted image with the same name alive.
function* invokedObjects(text: string) {
  const token = /\s+|%[^\r\n]*|\/[^\s()[\]<>/%]*|[^\s()[\]<>/%]+|./gy;
  let operand: string | undefined;
  for (let match; (match = token.exec(text)); ) {
    const value = match[0];
    if (value.startsWith('%') || /^\s/.test(value)) continue;
    if (value === '(') {
      let depth = 1;
      while (depth && token.lastIndex < text.length) {
        const ch = text[token.lastIndex++];
        if (ch === '\\') token.lastIndex++;
        else if (ch === '(') depth++;
        else if (ch === ')') depth--;
      }
      if (depth) throw new Error('Invalid PDF string in page content.');
    }
    if (value === 'BI') {
      // Inline binary data has no reliable token boundary without decoding it.
      throw new Error('Cannot safely remove pages with both inline images and shared image resources.');
    }
    if (value === 'Do' && operand) yield key(operand);
    operand = value.startsWith('/') ? value.slice(1) : undefined;
  }
}

function streamObjects(stream: PDFRawStream, fallback?: PDFDict) {
  const resources = stream.dict.lookupMaybe(PDFName.Resources, PDFDict);
  return resources ? resources.lookupMaybe(PDFName.XObject, PDFDict) : fallback;
}

// The page and its annotation appearances can each have their own resources.
function* pageStreams(page: PDFPage, excluded?: Set<PDFObject>) {
  const objects = page.node.Resources()?.lookupMaybe(PDFName.XObject, PDFDict);
  if (objects) yield { objects, contents: page.node.Contents() };
  const { context } = page.doc;
  for (const ref of page.node.Annots()?.asArray() ?? []) {
    if (excluded?.has(ref)) continue;
    const appearances = context.lookup(ref, PDFDict).lookupMaybe(key('AP'), PDFDict);
    for (const value of appearances?.values() ?? []) {
      const state = context.lookup(value);
      for (const entry of state instanceof PDFDict ? state.values() : [state]) {
        const stream = context.lookup(entry);
        if (!(stream instanceof PDFRawStream)) continue;
        const nested = streamObjects(stream, objects);
        if (nested) yield { objects: nested, contents: stream };
      }
    }
  }
}

// Distinct forms can share images even when their page dictionaries do not
// overlap. Follow resource references here, then check actual Do uses below.
function* resourceObjects(objects: PDFDict, seen = new Set<PDFDict>()): Generator<PDFObject> {
  if (seen.has(objects)) return;
  seen.add(objects);
  for (const value of objects.values()) {
    yield value;
    const child = objects.context.lookup(value);
    if (child instanceof PDFRawStream && child.dict.lookup(key('Subtype')) === key('Form')) {
      const nested = streamObjects(child);
      if (nested) yield* resourceObjects(nested, seen);
    }
  }
}

// A shared /Resources dictionary can still list an image painted only by
// deleted pages. Resolve usage from the surviving content before tracing refs.
function pruneSharedImages(kept: PDFPage[], removed: PDFPage[], excluded: Set<PDFObject>) {
  const candidates = new Set<PDFObject>();
  const seen = new Set<PDFDict>();
  for (const page of removed) {
    for (const { objects } of pageStreams(page)) {
      for (const value of resourceObjects(objects, seen)) candidates.add(value);
    }
  }
  if (!candidates.size) return;

  // Promote inherited resources before dropping ancestor entries. A /Pages
  // node can retain a dictionary that all of its remaining children override.
  const ancestors = new Set<PDFDict>();
  for (const { node } of kept) {
    const resources = node.getInheritableAttribute(PDFName.Resources);
    if (resources) node.set(PDFName.Resources, resources);
    node.Parent()?.ascend(parent => ancestors.add(parent));
  }
  for (const parent of ancestors) parent.delete(PDFName.Resources);

  const uses = new Map<PDFDict, Set<PDFName>>();
  const decoder = new TextDecoder('latin1');
  function scan(objects: PDFDict, contents: PDFStream | PDFArray | undefined) {
    if (!uses.has(objects)) uses.set(objects, new Set());
    const used = uses.get(objects)!;
    const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
    const text = streams.map(entry => {
      if (!entry) return '';
      const stream = objects.context.lookup(entry);
      if (!(stream instanceof PDFRawStream)) throw new Error('Invalid PDF content stream.');
      return decoder.decode(decodePDFRawStream(stream).decode());
    }).join(' ').replaceAll('\0', ' ');

    for (const name of invokedObjects(text)) {
      if (used.has(name) || !objects.has(name)) continue;
      used.add(name);
      const child = objects.lookup(name);
      if (child instanceof PDFRawStream && child.dict.lookup(key('Subtype')) === key('Form')) {
        const nested = streamObjects(child, objects);
        if (nested) scan(nested, child);
      }
    }
  }
  for (const page of kept) {
    for (const { objects, contents } of pageStreams(page, excluded)) {
      for (const value of resourceObjects(objects)) {
        if (!candidates.has(value)) continue;
        scan(objects, contents);
        break;
      }
    }
  }
  for (const [objects, used] of uses) {
    for (const [k, value] of objects.entries()) {
      if (candidates.has(value) && !used.has(k)) objects.delete(k);
    }
  }
}

export function pruneRemovedPageData(doc: PDFDocument, pages: PDFPage[], indices: Set<number>) {
  const kept = pages.filter((_, index) => !indices.has(index));
  const removed = pages.filter((_, index) => indices.has(index));
  repairPageLabels(doc, pages.length, indices);
  const { context, catalog } = doc;
  const removedRefs = new Set(removed.map(page => page.ref));
  if (catalog.lookupMaybe(key('AcroForm'), PDFDict)?.has(key('XFA'))) {
    // XFA can carry a second, independent representation of deleted form data.
    throw new Error('Cannot safely remove pages from a PDF containing an XFA form.');
  }
  const excluded = new Set<PDFObject>(removedRefs);
  const parentIndices = new Set<number>();
  const lost = cleanDestinations(doc, removedRefs);
  const outlines = catalog.lookupMaybe(key('Outlines'), PDFDict);
  if (outlines) repairOutlines(outlines, lost);

  // Widgets are also reachable through AcroForm. Remove a parent field only
  // when its last widget or child field went away.
  function exclude(ref: PDFObject) {
    if (excluded.has(ref)) return;
    excluded.add(ref);
    const item = context.lookup(ref, PDFDict);
    const index = item.lookupMaybe(key('StructParent'), PDFNumber);
    if (index) parentIndices.add(index.asNumber());
    const parent = item.get(PDFName.Parent);
    if (!parent) return;
    const kids = context.lookup(parent, PDFDict).lookupMaybe(key('Kids'), PDFArray);
    if (kids?.asArray().every(kid => excluded.has(kid))) exclude(parent);
  }
  for (const page of removed) {
    const index = page.node.lookupMaybe(key('StructParents'), PDFNumber);
    if (index) parentIndices.add(index.asNumber());
    for (const ref of page.node.Annots()?.asArray() ?? []) exclude(ref);
  }
  for (const page of kept) {
    for (const ref of page.node.Annots()?.asArray() ?? []) {
      const annot = context.lookup(ref, PDFDict);
      if (annot.lookup(key('Subtype')) === key('Link') && lost(annot)) exclude(ref);
    }
  }
  pruneSharedImages(kept, removed, excluded);
  const parents = catalog.lookupMaybe(key('StructTreeRoot'), PDFDict)?.lookupMaybe(key('ParentTree'), PDFDict);
  if (parents && parentIndices.size) filterTree(parents, 'Nums', k =>
    !parentIndices.has(context.lookup(k, PDFNumber).asNumber()));

  // Document summaries, XMP and application editing history can describe the
  // old page set. Keep the live catalog, form tree and shared rendering data.
  delete context.trailerInfo.Info;
  catalog.delete(key('Metadata'));
  catalog.delete(key('PieceInfo'));

  sweepDocument(doc, removedRefs, excluded);
}

function sweepDocument(doc: PDFDocument, removedRefs: Set<PDFRef>, excluded: Set<PDFObject>) {
  const { context } = doc;
  const reachable = new Set<PDFRef>();
  const pending: PDFObject[] = Object.values(context.trailerInfo);
  function discard(value: PDFObject) {
    if (excluded.has(value)) return true;
    const obj = context.lookup(value);
    if (!(obj instanceof PDFDict)) return false;
    const page = obj.get(key('Pg')) ?? obj.get(key('P'));
    return page instanceof PDFRef && removedRefs.has(page);
  }
  while (pending.length) {
    const obj = pending.pop()!;
    if (obj instanceof PDFRef) {
      if (reachable.has(obj)) continue;
      reachable.add(obj);
      const target = context.lookup(obj);
      if (target) pending.push(target);
    } else if (obj instanceof PDFArray) {
      for (let i = obj.size() - 1; i >= 0; i--) {
        if (discard(obj.get(i))) obj.remove(i);
        else pending.push(obj.get(i));
      }
    } else if (obj instanceof PDFStream) {
      pending.push(obj.dict);
    } else if (obj instanceof PDFDict) {
      for (const [k, value] of obj.entries()) {
        if (discard(value)) obj.delete(k);
        else pending.push(value);
      }
    }
  }
  // pdf-lib serializes every registered object, even unreachable ones.
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!reachable.has(ref)) context.delete(ref);
  }
}
