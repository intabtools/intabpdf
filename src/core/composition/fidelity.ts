import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFNull,
  PDFPageLeaf,
  PDFRef,
  PDFStream,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
} from 'pdf-lib';
import type { PdfBox } from '../pageGeometry';
import type { CompositionPlan, ResolvedPlan } from './plan';
import {
  evaluateCompositionPolicy,
  missingConsent,
  REMOVAL_DETAILS,
} from './policy';
import {
  summarizeStructures,
  type StructuralRemoval,
  type StructureSummary,
} from './structures';
import { classifyTransparencyGroup } from './transparency';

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
  // Recognized and handled explicitly by pageFeatures / policy rather than generic unknown data.
  'Group',
  'StructParents',
  'Metadata',
  'BleedBox',
  'TrimBox',
  'ArtBox',
]);

// Associated files are not part of the drawing stream. Keep the original
// file specification and embedded stream together, without decoding their data.
function associatedFiles(page: PDFPage) {
  if (!page.node.has(key('AF'))) return 'none';
  const files = page.node.lookup(key('AF'));
  if (!(files instanceof PDFArray)) return 'unsupported';
  if (!files.size()) return 'none';
  for (let i = 0; i < files.size(); i++) {
    const spec = files.lookup(i);
    if (
      !(spec instanceof PDFDict) ||
      spec.lookup(key('Type')) !== key('Filespec') ||
      !(spec.lookup(key('AFRelationship')) instanceof PDFName)
    )
      return 'unsupported';
    const data = spec.lookup(key('EF'));
    if (!(data instanceof PDFDict) || !(data.lookup(key('F')) instanceof PDFStream)) return 'unsupported';
  }
  return 'embedded';
}

function pageFeatures(page: PDFPage) {
  const { node } = page;
  const group = classifyTransparencyGroup(page);
  return {
    files: associatedFiles(page),
    other: node.keys().some((k) => k !== key('AF') && !artworkKeys.has(k.decodeText())),
    privateData: node.has(key('PieceInfo')),
    transparency: group.status === 'unsupported',
    transparencyReason: group.status === 'unsupported' ? group.reason : undefined,
    annotations: !!node.Annots()?.size(),
    tabOrder: node.has(key('Tabs')) && node.lookup(key('Tabs')) !== key('S'),
    structParents: node.has(key('StructParents')),
    pageMetadata: node.has(key('Metadata')),
    printBoxes: ['BleedBox', 'TrimBox', 'ArtBox'].some((k) => node.has(key(k))),
  };
}

function documentFeatures(doc: PDFDocument, pages: PDFPage[]): StructureSummary & {
  certified: boolean;
  form: boolean;
} {
  const { catalog } = doc;
  return {
    certified: catalog.has(key('Perms')),
    form: Boolean(catalog.lookupMaybe(key('AcroForm'), PDFDict)?.has(key('XFA'))),
    ...summarizeStructures(doc, pages),
  };
}

// Store flags for the interactive preview. The exporter independently
// rechecks the original objects, links, destinations and content streams.
export function compositionFeatures(doc: PDFDocument) {
  const pages = doc.getPages();
  return { ...documentFeatures(doc, pages), pages: pages.map(pageFeatures) };
}
export type CompositionFeatures = ReturnType<typeof compositionFeatures>;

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
// Enforces the exact same shared policy evaluated by UI preflight.
export function checkFidelity(
  doc: PDFDocument,
  pages: PDFPage[],
  plan: ResolvedPlan,
  rawPlan: CompositionPlan,
  excludeFiles: ReadonlySet<number> = new Set(),
  grantedRemovals: ReadonlySet<StructuralRemoval> = new Set(),
  expectedConsentKey?: string,
): { removals: Set<StructuralRemoval> } {
  const features = { ...documentFeatures(doc, pages), pages: pages.map(pageFeatures) };
  const policy = evaluateCompositionPolicy(features, rawPlan);
  if (policy.issue) {
    switch (policy.code) {
      case 'certified':
        throw new Error('Cannot change a certified PDF.');
      case 'xfa':
        throw new Error('Cannot safely compose XFA forms.');
      case 'privateData':
        throw new Error('Cannot transform a page with editable or private page data.');
      case 'transparency': {
        const detail =
          policy.page !== undefined ? features.pages[policy.page]?.transparencyReason : undefined;
        throw new Error(
          detail
            ? `Cannot preserve a page transparency group when embedding. ${detail}`
            : 'Cannot preserve a page transparency group when embedding.',
        );
      }
      case 'tabOrder':
        throw new Error('Unsupported page tab order.');
      case 'annotations':
        throw new Error('Cannot preserve annotations, links or form fields in a composed or omitted page.');
      case 'unsupportedFiles':
        throw new Error(`Cannot preserve associated files on page ${(policy.page ?? 0) + 1}.`);
      case 'other':
        throw new Error('Cannot safely discard additional page information.');
      default:
        throw new Error(policy.issue);
    }
  }
  const missing = missingConsent(policy.removals, [...grantedRemovals]);
  if (missing.length) {
    const names = missing.map((item) => REMOVAL_DETAILS[item].label.toLowerCase()).join(', ');
    throw new Error(`Explicit consent required to remove ${names}.`);
  }
  for (const idx of policy.omitted) {
    if (!excludeFiles.has(idx)) {
      throw new Error(`Cannot preserve associated files on page ${idx + 1}.`);
    }
  }
  // A list of removals alone cannot establish consent for this arrangement.
  const requiresConsent = policy.removals.length > 0 || policy.omitted.length > 0;
  if ((requiresConsent || expectedConsentKey !== undefined) && expectedConsentKey !== policy.consentKey) {
    throw new Error('Document consent does not match the current arrangement.');
  }

  for (const [index, page] of pages.entries()) {
    const node = page.node;
    const crop = plan.crops.get(index);
    const removed = !plan.retained.has(index);
    const embed = plan.embedded.has(index);
    if (!removed && !embed && !crop) continue;
    const pf = features.pages[index];
    if (pf.privateData) throw new Error('Cannot transform a page with editable or private page data.');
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
    if ((removed || embed) && pf.tabOrder) throw new Error('Unsupported page tab order.');
    if (embed && pf.transparency)
      throw new Error('Cannot preserve a page transparency group when embedding.');
    if (
      removed &&
      pf.files !== 'none' &&
      (pf.files === 'unsupported' || (!embed && !excludeFiles.has(index)))
    )
      throw new Error(`Cannot preserve associated files on page ${index + 1}.`);
    if (removed && pf.other) {
      throw new Error('Cannot safely discard additional page information.');
    }
  }

  return { removals: new Set(policy.removals) };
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
  droppingTags = false,
): { associations: Set<PDFDict>; tagFiles: Set<PDFObject> } {
  const associations = new Set<PDFDict>();
  const tagFiles = new Set<PDFObject>();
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
      // Page associations are handled by checkFidelity and embed. When tags are
      // explicitly removed, StructElem /AF wrappers disappear, so verify their
      // actual Filespec/EmbeddedFile targets remain reachable elsewhere (e.g. Names.EmbeddedFiles).
      if (!(obj instanceof PDFPageLeaf) && obj.has(key('AF'))) {
        if (droppingTags && obj.lookup(key('Type')) === key('StructElem')) {
          const af = obj.lookup(key('AF'));
          if (af instanceof PDFArray) {
            for (const item of af.asArray()) tagFiles.add(item);
          } else if (af) {
            tagFiles.add(af);
          }
        } else {
          associations.add(obj);
        }
      }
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
  return { associations, tagFiles };
}

export function isReachable(doc: PDFDocument, target: PDFObject): boolean {
  const seen = new Set<PDFObject>();
  const pending: PDFObject[] = Object.values(doc.context.trailerInfo);
  while (pending.length) {
    const obj = pending.pop()!;
    if (obj === target) return true;
    if (seen.has(obj)) continue;
    seen.add(obj);
    if (obj instanceof PDFRef) {
      const value = doc.context.lookup(obj);
      if (value) pending.push(value);
    } else if (obj instanceof PDFStream) pending.push(obj.dict);
    else if (obj instanceof PDFArray) {
      for (const item of obj.asArray()) pending.push(item);
    } else if (obj instanceof PDFDict) {
      for (const [, value] of obj.entries()) pending.push(value);
    }
  }
  return false;
}
