// Structure detection, preservation-first remapping, validation, and explicit-consent cleanup for PDF composition.
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
} from 'pdf-lib';
import type { PdfBox } from '../pageGeometry';
import { filterTree } from '../remove-page-data';
import type { ResolvedPlan } from './plan';

const key = PDFName.of;

export type StructuralRemoval =
  | 'tags'
  | 'pieceInfo'
  | 'threads'
  | 'printRange'
  | 'pageMetadata';

export interface PageLabelSpec {
  style?: 'D' | 'R' | 'r' | 'A' | 'a';
  prefix?: string;
  value?: number;
}

export interface ThreadBeadRef {
  page: number;
  rect?: PdfBox;
}

export interface StructureSummary {
  pageLabels: boolean;
  tagged: boolean;
  threads: boolean;
  catalogPieceInfo: boolean;
  printRange: boolean;
  // Validated metadata collected once for shared UI preflight and worker evaluation.
  printRanges: [number, number][] | null;
  threadBeads: ThreadBeadRef[] | 'invalid' | null;
  tagReadingPages: number[] | 'invalid' | null;
  // Optional unknown catalog keys that could depend on page count/order.
  unknownCatalog: string[];
}

const KNOWN_CATALOG_KEYS = new Set([
  'Type',
  'Pages',
  'Version',
  'Extensions',
  'PageLabels',
  'Names',
  'Dests',
  'ViewerPreferences',
  'PageLayout',
  'PageMode',
  'Outlines',
  'Threads',
  'OpenAction',
  'AA',
  'URI',
  'AcroForm',
  'Metadata',
  'StructTreeRoot',
  'MarkInfo',
  'Lang',
  'SpiderInfo',
  'OutputIntents',
  'PieceInfo',
  'OCProperties',
  'Perms',
  'Legal',
  'Requirements',
  'Collection',
  'NeedsRendering',
  'AF',
]);

// Catalog keys that are safe to leave untouched during structural page composition
// (display settings, names/embedded files, bookmarks, language, document XMP, etc.).
const UNSUPPORTED_CATALOG_KEYS = new Set([
  'SpiderInfo',
  'DPartRoot',
  'Collection',
  'Requirements',
  'AA',
]);

function readRectBox(obj: PDFObject | undefined): PdfBox | undefined {
  if (!(obj instanceof PDFArray) || obj.size() !== 4) return undefined;
  const nums = [0, 1, 2, 3].map((i) => obj.lookup(i));
  if (!nums.every((v) => v instanceof PDFNumber && Number.isFinite(v.asNumber()))) return undefined;
  const [x1, y1, x2, y2] = nums.map((v) => (v as PDFNumber).asNumber());
  return {
    left: Math.min(x1, x2),
    bottom: Math.min(y1, y2),
    right: Math.max(x1, x2),
    top: Math.max(y1, y2),
  };
}

function readPrintRanges(doc: PDFDocument): [number, number][] | null {
  const vp = doc.catalog.lookupMaybe(key('ViewerPreferences'), PDFDict);
  if (!vp || !vp.has(key('PrintPageRange'))) return null;
  const raw = vp.lookup(key('PrintPageRange'));
  if (!(raw instanceof PDFArray) || raw.size() === 0 || raw.size() % 2 !== 0) return [];
  const pairs: [number, number][] = [];
  for (let i = 0; i < raw.size(); i += 2) {
    const a = raw.lookup(i);
    const b = raw.lookup(i + 1);
    if (!(a instanceof PDFNumber) || !(b instanceof PDFNumber)) return [];
    const start = a.asNumber();
    const end = b.asNumber();
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) return [];
    pairs.push([start, end]);
  }
  return pairs;
}

function readThreadBeads(doc: PDFDocument, pages: PDFPage[]): ThreadBeadRef[] | 'invalid' | null {
  if (!doc.catalog.has(key('Threads'))) return null;
  const threads = doc.catalog.lookup(key('Threads'));
  if (!(threads instanceof PDFArray)) return 'invalid';
  const pageIndexByRef = new Map(pages.map((p, i) => [p.ref, i]));
  const beads: ThreadBeadRef[] = [];
  const seenThreads = new Set<PDFDict>();
  const seenBeads = new Set<PDFDict>();
  for (let i = 0; i < threads.size(); i++) {
    const thread = threads.lookup(i);
    if (!(thread instanceof PDFDict)) return 'invalid';
    if (seenThreads.has(thread)) return 'invalid';
    seenThreads.add(thread);
    const first = thread.lookup(key('F'));
    if (first === undefined) continue;
    if (!(first instanceof PDFDict)) return 'invalid';
    let current: PDFDict | undefined = first;
    let steps = 0;
    while (current) {
      if (seenBeads.has(current)) {
        if (current === first) break;
        return 'invalid';
      }
      if (++steps > 65536) return 'invalid';
      seenBeads.add(current);
      const pageRef = current.get(key('P'));
      if (!(pageRef instanceof PDFRef)) return 'invalid';
      const pageIdx = pageIndexByRef.get(pageRef);
      if (pageIdx === undefined) return 'invalid';
      const rect = current.has(key('R')) ? readRectBox(current.lookup(key('R'))) : undefined;
      if (current.has(key('R')) && !rect) return 'invalid';
      beads.push({ page: pageIdx, rect });
      const nextObj: PDFObject | undefined = current.lookup(key('N'));
      if (!nextObj) break;
      if (!(nextObj instanceof PDFDict)) return 'invalid';
      current = nextObj;
    }
  }
  return beads;
}

// Validate StructTreeRoot ordering, ParentTree presence/mappings, and page refs.
// Returns the ordered sequence of page indices visited in pre-order reading order,
// or 'invalid' if the tree is malformed, references unknown pages, or cannot be validated safely.
function readTagReadingOrder(doc: PDFDocument, pages: PDFPage[]): number[] | 'invalid' | null {
  const hasRoot = doc.catalog.has(key('StructTreeRoot'));
  const hasMarkInfo = doc.catalog.has(key('MarkInfo'));
  if (!hasRoot && !hasMarkInfo) return null;
  if (!hasRoot) return 'invalid';
  const root = doc.catalog.lookup(key('StructTreeRoot'));
  if (!(root instanceof PDFDict)) return 'invalid';
  const pageIndexByRef = new Map(pages.map((p, i) => [p.ref, i]));
  const annotPageByRef = new Map<PDFRef, PDFRef>();
  for (const page of pages) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (const ref of annots.asArray()) {
      if (ref instanceof PDFRef) annotPageByRef.set(ref, page.ref);
    }
  }
  const pageOrder: number[] = [];
  const visited = new Set<PDFDict | PDFArray>();
  let nodeCount = 0;
  const maxNodes = 250000;

  // Track ParentTree keys if present so missing/broken StructParents mappings fail preservation.
  let parentTreeKeys: Set<number> | undefined;
  if (root.has(key('ParentTree'))) {
    const parentTree = root.lookup(key('ParentTree'));
    if (!(parentTree instanceof PDFDict)) return 'invalid';
    parentTreeKeys = new Set<number>();
    const stack: PDFDict[] = [parentTree];
    const seenTree = new Set<PDFDict>();
    while (stack.length) {
      const node = stack.pop()!;
      if (seenTree.has(node)) return 'invalid';
      seenTree.add(node);
      const nums = node.lookupMaybe(key('Nums'), PDFArray);
      if (nums) {
        if (nums.size() % 2 !== 0) return 'invalid';
        for (let i = 0; i < nums.size(); i += 2) {
          const numObj = nums.lookup(i);
          if (!(numObj instanceof PDFNumber)) return 'invalid';
          const index = numObj.asNumber();
          if (!Number.isSafeInteger(index) || index < 0 || parentTreeKeys.has(index)) return 'invalid';
          parentTreeKeys.add(index);
        }
      }
      const kids = node.lookupMaybe(key('Kids'), PDFArray);
      if (kids) {
        for (let i = 0; i < kids.size(); i++) {
          const kid = kids.lookup(i);
          if (!(kid instanceof PDFDict)) return 'invalid';
          stack.push(kid);
        }
      }
    }
  }

  for (const page of pages) {
    const sp = page.node.lookupMaybe(key('StructParents'), PDFNumber);
    if (sp && !parentTreeKeys?.has(sp.asNumber())) return 'invalid';
    const annots = page.node.Annots();
    if (annots) {
      for (const ref of annots.asArray()) {
        const annot = doc.context.lookup(ref);
        if (annot instanceof PDFDict) {
          const ap = annot.lookupMaybe(key('StructParent'), PDFNumber);
          if (ap && !parentTreeKeys?.has(ap.asNumber())) return 'invalid';
        }
      }
    }
  }

  function recordPage(ref: PDFObject | undefined): number | 'invalid' | undefined {
    if (ref === undefined) return undefined;
    if (!(ref instanceof PDFRef)) return 'invalid';
    const idx = pageIndexByRef.get(ref);
    if (idx === undefined) return 'invalid';
    if (pageOrder[pageOrder.length - 1] !== idx) pageOrder.push(idx);
    return idx;
  }

  function walk(obj: PDFObject | undefined, inheritedPage?: PDFObject, depth = 0): boolean {
    if (depth > 512 || ++nodeCount > maxNodes) return false;
    if (obj === undefined) return true;
    const resolved = doc.context.lookup(obj);
    if (resolved instanceof PDFNumber) {
      // Bare MCID requires an enclosing /Pg reference.
      return recordPage(inheritedPage) !== 'invalid' && inheritedPage !== undefined;
    }
    if (resolved instanceof PDFArray) {
      if (visited.has(resolved)) return false;
      visited.add(resolved);
      for (let i = 0; i < resolved.size(); i++) {
        if (!walk(resolved.get(i), inheritedPage, depth + 1)) return false;
      }
      return true;
    }
    if (!(resolved instanceof PDFDict)) return true;
    if (visited.has(resolved)) return false;
    visited.add(resolved);

    const type = resolved.lookup(key('Type'));
    const effectivePage = resolved.get(key('Pg')) ?? inheritedPage;
    if (resolved.has(key('Pg')) && recordPage(resolved.get(key('Pg'))) === 'invalid') return false;

    if (type === key('MCR')) {
      return recordPage(effectivePage) !== 'invalid' && effectivePage !== undefined;
    }
    if (type === key('OBJR')) {
      let objrPage = effectivePage;
      if (objrPage === undefined && resolved.has(key('Obj'))) {
        const objRef = resolved.get(key('Obj'));
        if (objRef instanceof PDFRef) {
          if (pageIndexByRef.has(objRef)) {
            objrPage = objRef;
          } else {
            objrPage = annotPageByRef.get(objRef);
            if (!objrPage) {
              const targetObj = doc.context.lookup(objRef);
              if (targetObj instanceof PDFDict && targetObj.get(key('P')) instanceof PDFRef) {
                objrPage = targetObj.get(key('P'));
              }
            }
          }
        }
      }
      if (objrPage === undefined || recordPage(objrPage) === 'invalid') return false;
      return true;
    }
    if (resolved.has(key('K'))) {
      return walk(resolved.get(key('K')), effectivePage, depth + 1);
    }
    return true;
  }

  if (root.has(key('K')) && !walk(root.get(key('K')))) return 'invalid';
  return pageOrder;
}

export function summarizeStructures(doc: PDFDocument, pages: PDFPage[]): StructureSummary {
  const { catalog } = doc;
  const unknownCatalog: string[] = [];
  for (const k of catalog.keys()) {
    const name = k.decodeText();
    if (UNSUPPORTED_CATALOG_KEYS.has(name) || !KNOWN_CATALOG_KEYS.has(name)) {
      unknownCatalog.push(name);
    }
  }
  const printRange = Boolean(catalog.lookupMaybe(key('ViewerPreferences'), PDFDict)?.has(key('PrintPageRange')));
  const pageLabels = catalog.has(key('PageLabels'));
  const tagged = catalog.has(key('StructTreeRoot')) || catalog.has(key('MarkInfo'));
  const threads = catalog.has(key('Threads'));
  const catalogPieceInfo = catalog.has(key('PieceInfo'));
  return {
    pageLabels,
    tagged,
    threads,
    catalogPieceInfo,
    printRange,
    printRanges: printRange ? readPrintRanges(doc) : null,
    threadBeads: threads ? readThreadBeads(doc, pages) : null,
    tagReadingPages: tagged ? readTagReadingOrder(doc, pages) : null,
    unknownCatalog,
  };
}

// Compute remapped 1-indexed inclusive PrintPageRange pairs for a resolved plan.
// Returns undefined if any printed source page is omitted or mixed onto a composed sheet.
export function computeRemappedPrintRange(
  ranges: [number, number][] | null,
  pageCount: number,
  resolved: {
    sheets: ({ page: number } | { items: { region: { page: number } }[] })[];
  },
): [number, number][] | undefined {
  if (!ranges) return [];
  if (!ranges.length) return undefined;
  const printedSource = new Set<number>();
  for (const [start, end] of ranges) {
    if (start < 1 || end < start || end > pageCount) return undefined;
    for (let p = start - 1; p < end; p++) printedSource.add(p);
  }
  const retainedOutputBySource = new Map<number, number>();
  const outputIndices: number[] = [];
  for (const [outIdx, sheet] of resolved.sheets.entries()) {
    if ('page' in sheet) {
      retainedOutputBySource.set(sheet.page, outIdx);
      if (printedSource.has(sheet.page)) outputIndices.push(outIdx);
    } else if (sheet.items.length > 0) {
      // A composed sheet is only unambiguous when none of its source pages are in PrintPageRange
      // or we refuse automatic remapping to avoid silently widening/dropping printed pages.
      if (sheet.items.some((item) => printedSource.has(item.region.page))) return undefined;
    }
  }
  // Every source page in the original print range must stay retained as a standalone sheet.
  for (const src of printedSource) {
    if (!retainedOutputBySource.has(src)) return undefined;
  }
  outputIndices.sort((a, b) => a - b);
  const result: [number, number][] = [];
  for (const idx of outputIndices) {
    const oneBased = idx + 1;
    const prev = result[result.length - 1];
    if (prev && oneBased === prev[1] + 1) prev[1] = oneBased;
    else result.push([oneBased, oneBased]);
  }
  return result.length ? result : undefined;
}

export function canPreserveThreads(
  beads: ThreadBeadRef[] | 'invalid' | null,
  retained: ReadonlySet<number>,
  crops: ReadonlyMap<number, PdfBox>,
): boolean {
  if (beads === null) return true;
  if (beads === 'invalid') return false;
  for (const bead of beads) {
    if (!retained.has(bead.page)) return false;
    const crop = crops.get(bead.page);
    if (crop && bead.rect) {
      if (
        bead.rect.left < crop.left ||
        bead.rect.right > crop.right ||
        bead.rect.bottom < crop.bottom ||
        bead.rect.top > crop.top
      ) {
        return false;
      }
    }
  }
  return true;
}

// Preserving original page references does NOT guarantee valid logical reading order
// after reordering. Require every source page to stay retained (no omit/embed) and
// preserve the exact relative reading-order relationship of all referenced pages.
// This allows harmless operations like blank-page insertion even when a valid source
// document (e.g. Microsoft Word 365) already contains cross-page back-references.
export function canPreserveStructTree(
  tagReadingPages: number[] | 'invalid' | null,
  sourcePageCount: number,
  structural: boolean,
  sheets: ({ page: number } | { items: unknown[] })[],
  retained: ReadonlySet<number>,
  embedded: ReadonlySet<number>,
): boolean {
  if (tagReadingPages === null) return true;
  if (tagReadingPages === 'invalid') return false;
  if (!structural) return true;
  if (embedded.size > 0 || retained.size !== sourcePageCount) return false;
  const outputPos = new Map<number, number>();
  sheets.forEach((s, outIdx) => {
    if ('page' in s) outputPos.set(s.page, outIdx);
  });
  // Verify referenced pages stay in the same relative order as in the source document.
  const uniqueSorted = [...new Set(tagReadingPages)].sort((a, b) => a - b);
  let lastOut = -1;
  for (const srcPage of uniqueSorted) {
    const out = outputPos.get(srcPage);
    if (out === undefined || out <= lastOut) return false;
    lastOut = out;
  }
  // Verify every transition in the structure tree keeps its original directional sign.
  for (let i = 1; i < tagReadingPages.length; i++) {
    const prevSrc = tagReadingPages[i - 1];
    const currSrc = tagReadingPages[i];
    const prevOut = outputPos.get(prevSrc);
    const currOut = outputPos.get(currSrc);
    if (prevOut === undefined || currOut === undefined) return false;
    if (Math.sign(currOut - prevOut) !== Math.sign(currSrc - prevSrc)) return false;
  }
  return true;
}

// Read the exact label specification for every source page in 0..pageCount-1.
export function readPageLabels(doc: PDFDocument, pageCount: number): PageLabelSpec[] {
  const labels = doc.catalog.lookupMaybe(key('PageLabels'), PDFDict);
  if (!labels) return [];
  // Clone before flattening so source objects are not mutated unless we replace /Nums.
  const copy = labels.clone();
  const ranges = filterTree(copy, 'Nums', () => true);
  if (ranges.size() % 2 !== 0) throw new Error('Invalid PageLabels number tree.');
  const entries: { start: number; style?: PageLabelSpec['style']; prefix?: string; st: number }[] = [];
  for (let i = 0; i < ranges.size(); i += 2) {
    const startObj = ranges.lookup(i);
    const dictObj = ranges.lookup(i + 1);
    if (!(startObj instanceof PDFNumber) || !(dictObj instanceof PDFDict)) {
      throw new Error('Invalid PageLabels range entry.');
    }
    const start = startObj.asNumber();
    if (!Number.isInteger(start) || start < 0) throw new Error('Invalid PageLabels page index.');
    if (entries.length && start <= entries[entries.length - 1].start) {
      throw new Error('Invalid PageLabels ordering.');
    }
    let style: PageLabelSpec['style'];
    if (dictObj.has(key('S'))) {
      const s = dictObj.lookup(key('S'));
      if (!(s instanceof PDFName)) throw new Error('Invalid PageLabels style.');
      const t = s.decodeText();
      if (t !== 'D' && t !== 'R' && t !== 'r' && t !== 'A' && t !== 'a') {
        throw new Error('Unsupported PageLabels style.');
      }
      style = t;
    }
    let prefix: string | undefined;
    if (dictObj.has(key('P'))) {
      const p = dictObj.lookup(key('P'));
      if (!(p instanceof PDFString) && !(p instanceof PDFHexString)) {
        throw new Error('Invalid PageLabels prefix.');
      }
      prefix = p.decodeText();
    }
    let st = 1;
    if (dictObj.has(key('St'))) {
      const stObj = dictObj.lookup(key('St'));
      if (!(stObj instanceof PDFNumber) || !Number.isInteger(stObj.asNumber()) || stObj.asNumber() < 1) {
        throw new Error('Invalid PageLabels starting value.');
      }
      st = stObj.asNumber();
    }
    entries.push({ start, style, prefix, st });
  }
  const perPage: PageLabelSpec[] = [];
  let cursor = -1;
  for (let page = 0; page < pageCount; page++) {
    while (cursor + 1 < entries.length && entries[cursor + 1].start <= page) cursor++;
    if (cursor < 0) {
      perPage.push({});
      continue;
    }
    const entry = entries[cursor];
    perPage.push({
      style: entry.style,
      prefix: entry.prefix,
      value: entry.style ? entry.st + (page - entry.start) : undefined,
    });
  }
  return perPage;
}

// Remap PageLabels across reorder, blank insertion, omission, and composed sheets.
// Retained/cropped pages preserve their exact original style, custom prefix, and value.
// Blank and composed sheets receive an unstyled break so neighboring retained labels never shift.
export function remapPageLabels(doc: PDFDocument, pageCount: number, resolved: ResolvedPlan): void {
  if (!resolved.structural) return;
  const labels = doc.catalog.lookupMaybe(key('PageLabels'), PDFDict);
  if (!labels) return;
  const original = readPageLabels(doc, pageCount);
  const outputSpecs: PageLabelSpec[] = resolved.sheets.map((sheet) =>
    'page' in sheet ? (original[sheet.page] ?? {}) : {},
  );
  const nums = doc.context.obj([]);
  let active: PageLabelSpec | undefined;
  let activeStart = 0;
  const sameBase = (a: PageLabelSpec, b: PageLabelSpec) =>
    a.style === b.style && a.prefix === b.prefix;
  const continues = (spec: PageLabelSpec, idx: number) => {
    if (!active || !sameBase(active, spec)) return false;
    if (!spec.style) return true;
    return active.value !== undefined && spec.value === active.value + (idx - activeStart);
  };
  for (const [idx, spec] of outputSpecs.entries()) {
    if (active && continues(spec, idx)) continue;
    const dict = doc.context.obj({});
    if (spec.style) {
      dict.set(key('S'), PDFName.of(spec.style));
      if (spec.value !== undefined && spec.value !== 1) dict.set(key('St'), PDFNumber.of(spec.value));
    }
    if (spec.prefix !== undefined) {
      // Hex strings also preserve literal parentheses and backslashes.
      dict.set(key('P'), PDFHexString.fromText(spec.prefix));
    }
    nums.push(PDFNumber.of(idx));
    nums.push(dict);
    active = spec;
    activeStart = idx;
  }
  labels.delete(key('Kids'));
  labels.delete(key('Limits'));
  labels.set(key('Nums'), nums);
}

// Strip PDF/UA conformance declarations from catalog XMP metadata when accessibility tags
// are explicitly removed, leaving unrelated XMP metadata intact. Handles both direct
// /FlateDecode and legal single-element [/FlateDecode] arrays as well as alternate XML
// prefixes bound to the PDF/UA identification namespace. Fails explicitly if the metadata
// stream cannot be decoded safely.
function stripPdfUaConformance(doc: PDFDocument): void {
  const meta = doc.catalog.lookup(key('Metadata'));
  if (!meta) return;
  if (!(meta instanceof PDFRawStream)) {
    throw new Error('Cannot safely update document metadata after removing accessibility tags.');
  }
  const filter = meta.dict.lookup(key('Filter'));
  const isFlate =
    !filter ||
    filter === key('FlateDecode') ||
    (filter instanceof PDFArray && filter.size() === 1 && filter.lookup(0) === key('FlateDecode'));
  if (!isFlate) {
    throw new Error('Cannot safely update compressed document metadata after removing accessibility tags.');
  }
  let raw: string;
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(decodePDFRawStream(meta).decode());
  } catch {
    throw new Error('Cannot safely decode document metadata after removing accessibility tags.');
  }
  const namespace = 'http://www.aiim.org/pdfua/ns/id/';
  if (!raw.includes(namespace)) return;
  const unsafe = () =>
    new Error('Cannot safely remove accessibility conformance declarations from document metadata.');

  // The worker has no DOM parser. Accept only unambiguous prefixes and simple
  // properties. Refuse markup that could conceal tags or change their meaning.
  if (/<!/.test(raw)) throw unsafe();
  const attributes = /\s+([\w.-]+):([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  const tags = /<[\w.-]+(?::[\w.-]+)?(?:[^"'<>]|"[^"]*"|'[^']*')*>/g;
  const bindings = new Map<string, string>();
  for (const [tag] of raw.matchAll(tags)) {
    for (const [, name, prefix, double, single] of tag.matchAll(attributes)) {
      if (name !== 'xmlns') continue;
      const uri = double ?? single;
      const previous = bindings.get(prefix);
      if (previous !== undefined && previous !== uri && (uri === namespace || previous === namespace)) {
        throw unsafe();
      }
      bindings.set(prefix, uri);
    }
  }
  let cleaned = raw.replace(tags, (tag) =>
    tag.replace(attributes, (attribute, name, prop) => {
      const prefix = name === 'xmlns' ? prop : name;
      return bindings.get(prefix) === namespace ? '' : attribute;
    }),
  );
  for (const [prefix, uri] of bindings) {
    if (uri !== namespace) continue;
    const name = prefix.replaceAll('.', '\\.');
    // Match one leaf at a time so an empty element cannot swallow its siblings.
    const property = new RegExp(`<${name}:([\\w.-]+)\\s*(?:/>|>[^<]*</${name}:\\1\\s*>)`, 'g');
    cleaned = cleaned.replace(property, '');
    if (cleaned.includes(prefix + ':')) throw unsafe();
  }
  if (cleaned.includes(namespace)) throw unsafe();
  const updated = doc.context.stream(new TextEncoder().encode(cleaned), { Type: 'Metadata', Subtype: 'XML' });
  doc.catalog.set(key('Metadata'), doc.context.register(updated));
}

export function applyPrintRangeRemap(
  doc: PDFDocument,
  pageCount: number,
  resolved: ResolvedPlan,
  allowClear: boolean,
): void {
  const vp = doc.catalog.lookupMaybe(key('ViewerPreferences'), PDFDict);
  if (!vp || !vp.has(key('PrintPageRange'))) return;
  if (!resolved.structural) return;
  const ranges = readPrintRanges(doc);
  const mapped = computeRemappedPrintRange(ranges, pageCount, resolved);
  if (mapped && mapped.length) {
    const arr = doc.context.obj([]);
    for (const [start, end] of mapped) {
      arr.push(PDFNumber.of(start));
      arr.push(PDFNumber.of(end));
    }
    vp.set(key('PrintPageRange'), arr);
    return;
  }
  if (!allowClear) {
    throw new Error('Cannot preserve the default print range after changing the page sequence.');
  }
  vp.delete(key('PrintPageRange'));
  if (!vp.keys().length) doc.catalog.delete(key('ViewerPreferences'));
}

export function applyStructuralRemovals(
  doc: PDFDocument,
  pages: PDFPage[],
  removals: ReadonlySet<StructuralRemoval>,
): void {
  const { catalog } = doc;
  if (removals.has('tags')) {
    catalog.delete(key('StructTreeRoot'));
    catalog.delete(key('MarkInfo'));
    for (const page of pages) {
      page.node.delete(key('StructParents'));
      const annots = page.node.Annots();
      if (!annots) continue;
      for (const ref of annots.asArray()) {
        const annot = doc.context.lookup(ref);
        if (annot instanceof PDFDict) annot.delete(key('StructParent'));
      }
    }
    stripPdfUaConformance(doc);
  }
  if (removals.has('pieceInfo')) {
    catalog.delete(key('PieceInfo'));
  }
  if (removals.has('threads')) {
    catalog.delete(key('Threads'));
  }
  if (removals.has('printRange')) {
    const vp = catalog.lookupMaybe(key('ViewerPreferences'), PDFDict);
    if (vp) {
      vp.delete(key('PrintPageRange'));
      if (!vp.keys().length) catalog.delete(key('ViewerPreferences'));
    }
  }
}

// Also clean StructParents on any newly constructed Form XObjects when tags are stripped.
export function stripFormStructParents(doc: PDFDocument, formRefs: Iterable<PDFRef>): void {
  for (const ref of formRefs) {
    const stream = doc.context.lookup(ref);
    if (stream instanceof PDFStream) stream.dict.delete(key('StructParents'));
  }
}

// Verify actual serialization cleanup by removing every indirect object unreachable from trailer.
export function sweepUnreachableObjects(doc: PDFDocument): number {
  const seen = new Set<PDFObject>();
  const pending: PDFObject[] = Object.values(doc.context.trailerInfo);
  while (pending.length) {
    const obj = pending.pop()!;
    if (seen.has(obj)) continue;
    seen.add(obj);
    if (obj instanceof PDFRef) {
      const value = doc.context.lookup(obj);
      if (value) pending.push(value);
    } else if (obj instanceof PDFStream) {
      pending.push(obj.dict);
    } else if (obj instanceof PDFArray) {
      for (const item of obj.asArray()) pending.push(item);
    } else if (obj instanceof PDFDict) {
      for (const [, value] of obj.entries()) pending.push(value);
    }
  }
  let removed = 0;
  for (const [ref] of doc.context.enumerateIndirectObjects()) {
    if (!seen.has(ref)) {
      doc.context.delete(ref);
      removed++;
    }
  }
  return removed;
}
