import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFNull,
  PDFRef,
  PDFStream,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
} from 'pdf-lib';
import type { PdfBox } from '../pageGeometry';
import type { ResolvedPlan } from './plan';

const key = PDFName.of;
const artworkKeys = new Set([
  'Type',
  'Parent',
  'MediaBox',
  'CropBox',
  'Rotate',
  'UserUnit',
  'Contents',
  'Resources',
  'Annots',
  'Tabs',
]);

function inside(rect: PDFArray, box: PdfBox): boolean {
  if (rect.size() !== 4) return false;
  const [x, y, x2, y2] = rect.asArray().map((_, i) => rect.lookup(i, PDFNumber).asNumber());
  return (
    Math.min(x, x2) >= box.left &&
    Math.max(x, x2) <= box.right &&
    Math.min(y, y2) >= box.bottom &&
    Math.max(y, y2) <= box.top
  );
}

// Retained leaves keep their annotations and object identity. A Form XObject
// contains artwork only, so it cannot substitute for a live page annotation.
export function checkFidelity(doc: PDFDocument, pages: PDFPage[], plan: ResolvedPlan): void {
  const { catalog } = doc;
  if (catalog.has(key('Perms'))) throw new Error('Cannot change a certified PDF.');
  if (catalog.lookupMaybe(key('AcroForm'), PDFDict)?.has(key('XFA')))
    throw new Error('Cannot safely compose XFA forms.');
  if (
    plan.structural &&
    ['PageLabels', 'StructTreeRoot', 'Threads', 'PieceInfo'].some((k) => catalog.has(key(k)))
  ) {
    throw new Error('Cannot remap page labels, structure, threads or document editing data.');
  }
  for (const [index, page] of pages.entries()) {
    const node = page.node;
    const crop = plan.crops.get(index);
    const removed = !plan.retained.has(index);
    const embed = plan.embedded.has(index);
    if (!removed && !embed && !crop) continue;
    if (node.has(key('PieceInfo')))
      throw new Error('Cannot transform a page with editable or private page data.');
    const annotations = node.Annots()?.asArray() ?? [];
    if (annotations.length && removed && !embed) {
      throw new Error('Cannot preserve annotations, links or form fields in a composed or omitted page.');
    }
    if (crop) {
      for (const ref of annotations) {
        const annot = doc.context.lookup(ref, PDFDict);
        if (!inside(annot.lookup(key('Rect'), PDFArray), crop))
          throw new Error('Crop would hide an annotation, link or form field.');
      }
      for (const k of ['BleedBox', 'TrimBox', 'ArtBox']) {
        const box = node.lookupMaybe(key(k), PDFArray);
        if (box && !inside(box, crop)) throw new Error('Crop conflicts with existing print boxes.');
      }
    }
    if ((removed || embed) && node.has(key('Tabs')) && node.lookup(key('Tabs')) !== key('S'))
      throw new Error('Unsupported page tab order.');
    if (embed && node.has(key('Group')))
      throw new Error('Cannot preserve a page transparency group when embedding.');
    if (removed && node.keys().some((k) => !artworkKeys.has(k.decodeText()))) {
      throw new Error('Cannot safely discard additional page information.');
    }
  }
}

// Coordinates in an explicit destination stay in native user space. A Fit
// destination follows the page, but a positional target can fall outside a crop.
function checkDestination(array: PDFArray, crops: Map<PDFRef, PdfBox>): void {
  if (array.size() < 2) return;
  const target = array.get(0);
  if (!(target instanceof PDFRef)) return;
  const box = crops.get(target);
  if (!box) return;
  const type = array.lookup(1);
  if (!(type instanceof PDFName)) return;
  function within(index: number, min: number, max: number): boolean {
    const value = array.lookup(index);
    return (
      value === PDFNull || (value instanceof PDFNumber && value.asNumber() >= min && value.asNumber() <= max)
    );
  }
  const x = (i: number) => within(i, box.left, box.right);
  const y = (i: number) => within(i, box.bottom, box.top);
  switch (type.decodeText()) {
    case 'XYZ':
      if (x(2) && y(3)) return;
      break;
    case 'FitH':
    case 'FitBH':
      if (y(2)) return;
      break;
    case 'FitV':
    case 'FitBV':
      if (x(2)) return;
      break;
    case 'FitR':
      if (x(2) && y(3) && x(4) && y(5)) return;
      break;
    default:
      return;
  }
  throw new Error('Crop would hide a destination on this page.');
}

// pdf-lib writes even detached objects. Traverse the actual result, including
// outlines, named destinations, forms and stream dictionaries. Never silently
// delete a reference to an omitted page or leave its dictionary in the file.
export function checkReferences(
  doc: PDFDocument,
  removed: Set<PDFRef>,
  crops = new Map<PDFRef, PdfBox>(),
): void {
  const seen = new Set<PDFObject>();
  const pending: PDFObject[] = Object.values(doc.context.trailerInfo);
  while (pending.length) {
    const obj = pending.pop()!;
    if (seen.has(obj)) continue;
    seen.add(obj);
    if (obj instanceof PDFRef) {
      if (removed.has(obj))
        throw new Error('A destination or document reference still needs a replaced page.');
      const value = doc.context.lookup(obj);
      if (!value) throw new Error('Invalid PDF object reference.');
      pending.push(value);
    } else if (obj instanceof PDFStream) pending.push(obj.dict);
    else if (obj instanceof PDFArray) {
      if (crops.size) checkDestination(obj, crops);
      for (const item of obj.asArray()) pending.push(item);
    } else if (obj instanceof PDFDict) {
      if (
        obj.has(key('ByteRange')) ||
        obj.lookup(key('Type')) === key('Sig') ||
        obj.lookup(key('FT')) === key('Sig')
      ) {
        throw new Error('Editing would invalidate a digital signature or signature field.');
      }
      for (const [, value] of obj.entries()) pending.push(value);
    }
  }
  if (removed.size) {
    for (const [ref] of doc.context.enumerateIndirectObjects()) if (!seen.has(ref)) doc.context.delete(ref);
  }
}
