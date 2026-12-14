import {
  PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFObjectCopier, PDFPage, PDFPageLeaf,
  PDFRef, PDFString, type PDFDocument, type PDFObject,
} from 'pdf-lib';
import { checkPartialField, pruneRemovedPageData } from './remove-page-data';

const key = PDFName.of;
const acroForm = key('AcroForm');
const fields = key('Fields');
const kids = key('Kids');

function unsupported(reason: string): never {
  throw new Error(`Cannot safely preserve this interactive PDF form (${reason}). No output was created.`);
}

function fieldName(field: PDFDict) {
  const name = field.lookup(key('T'));
  if (name instanceof PDFString || name instanceof PDFHexString) return name.decodeText();
  return unsupported('missing field name');
}

// Match widgets by identity, including fields that are themselves annotations.
// /P is optional. The containing page is authoritative even on older copies.
export function inspectForm(doc: PDFDocument, removingPages = false, repairPointers = true) {
  // PDFDocument.getForm() deletes XFA, including the data in hybrid forms.
  const form = doc.catalog.lookup(acroForm);
  if (form instanceof PDFDict && form.has(key('XFA'))) unsupported('XFA');
  const owners = new Map<PDFRef, PDFRef>();
  for (const page of doc.getPages()) {
    for (const ref of page.node.Annots()?.asArray() ?? []) {
      const annot = doc.context.lookup(ref);
      if (!(annot instanceof PDFDict) || annot.lookup(key('Subtype')) !== key('Widget')) continue;
      if (!(ref instanceof PDFRef) || owners.has(ref)) unsupported('ambiguous widget ownership');
      owners.set(ref, page.ref);
      if (repairPointers) annot.set(key('P'), page.ref);
    }
  }

  if (!form && !owners.size) return;
  if (!(form instanceof PDFDict)) unsupported('missing AcroForm field tree');
  if (form.lookupMaybe(key('CO'), PDFArray)?.size()) unsupported('calculated fields');
  const roots = form.lookup(fields);
  if (!(roots instanceof PDFArray)) unsupported('missing field list');

  const seen = new Set<PDFRef>();
  const branches: { field: PDFDict; ref: PDFRef; children: PDFArray }[] = [];
  let unplaced = false;
  function visit(list: PDFArray, parent?: PDFRef, inherited?: PDFObject) {
    const names = new Set<string>();
    for (const ref of list.asArray()) {
      const field = doc.context.lookup(ref);
      if (!(ref instanceof PDFRef) || !(field instanceof PDFDict) || seen.has(ref)) {
        unsupported('invalid or repeated field reference');
      }
      seen.add(ref);
      if (field.get(PDFName.Parent) !== parent) unsupported('inconsistent field hierarchy');
      if (field.has(key('AA')) || field.has(key('A'))) unsupported('field actions or scripts');
      const widget = owners.has(ref);
      if (field.has(key('T')) || !widget || !parent) {
        const name = fieldName(field);
        if (!name || name.includes('.') || names.has(name)) unsupported('ambiguous or duplicate field name');
        names.add(name);
      }
      const type = field.lookup(key('FT')) ?? inherited;
      if (type === key('Sig')) unsupported('digital signature field');
      if (type && type !== key('Tx') && type !== key('Btn') && type !== key('Ch')) {
        unsupported('unknown field type');
      }
      const children = field.lookupMaybe(kids, PDFArray);
      if (children?.size()) {
        if (widget) unsupported('widget with nested fields');
        visit(children, ref, type);
        branches.push({ field, ref, children });
      } else {
        if (!type || (!widget && field.lookup(key('Subtype')) === key('Widget'))) {
          unsupported('detached widget or missing field type');
        }
        if (!widget) unplaced = true;
      }
    }
  }
  visit(roots);
  for (const ref of owners.keys()) if (!seen.has(ref)) unsupported('widget missing from field tree');
  if (!roots.size()) return;
  if (unplaced && removingPages) unsupported('cannot assign fields without widgets to a page');

  // Split must trim /Kids before copying. A single widget's /Parent can
  // otherwise pull every sibling and its entire page into the output.
  return function select(pages: Set<PDFRef>, restore: Map<PDFDict, PDFObject>) {
    if (pages.size === doc.getPageCount()) return form;
    if (unplaced) unsupported('cannot assign fields without widgets to a split page');
    const kept = new Set<PDFObject>();
    for (const [ref, owner] of owners) if (pages.has(owner)) kept.add(ref);
    // Children precede parents, so a branch survives exactly when a child does.
    for (const { field, ref, children } of branches) {
      const selected = children.asArray().filter(child => kept.has(child));
      if (!selected.length) continue;
      kept.add(ref);
      if (selected.length === children.size()) continue;
      checkPartialField(field);
      restore.set(field, field.get(kids)!);
      field.set(kids, doc.context.obj(selected));
    }
    const selected = roots.asArray().filter(ref => kept.has(ref));
    if (!selected.length) return;
    const part = form.clone();
    part.set(fields, doc.context.obj(selected));
    return part;
  };
}

// AcroForm default resources share one namespace. Do not silently substitute
// another input's font when a viewer regenerates a field after editing.
function mergeResources(target: PDFDict, incoming: PDFDict) {
  const resources = incoming.lookupMaybe(key('DR'), PDFDict);
  if (!resources) return;
  const merged = target.lookupMaybe(key('DR'), PDFDict)?.clone() ?? target.context.obj({});
  for (const [category, ref] of resources.entries()) {
    const entries = resources.context.lookup(ref);
    const existing = merged.lookup(category);
    if (!existing) merged.set(category, ref);
    else if (entries instanceof PDFDict && existing instanceof PDFDict) {
      const combined = existing.clone();
      for (const [name, value] of entries.entries()) {
        const prior = existing.lookup(name);
        if (!prior) combined.set(name, value);
        else if (prior.toString() !== entries.lookup(name)?.toString()) unsupported('conflicting form resources');
      }
      merged.set(category, combined);
    } else if (existing.toString() !== entries?.toString()) unsupported('conflicting form resources');
  }
  target.set(key('DR'), merged);
}

function appendForm(doc: PDFDocument, incoming: PDFDict) {
  const target = doc.catalog.lookupMaybe(acroForm, PDFDict);
  if (!target) {
    doc.catalog.set(acroForm, doc.context.register(incoming));
    return;
  }
  const needsAppearances = (form: PDFDict) => form.lookup(key('NeedAppearances'))?.toString() === 'true';
  if (needsAppearances(target) !== needsAppearances(incoming)) unsupported('incompatible appearance settings');
  mergeResources(target, incoming);
  const current = target.lookup(fields, PDFArray);
  const roots = incoming.lookup(fields, PDFArray).asArray();
  const getName = (ref: PDFObject) => fieldName(doc.context.lookup(ref, PDFDict));
  const used = new Set(current.asArray().map(getName));
  const reserved = new Set(roots.map(getName));
  for (const ref of roots) {
    const field = doc.context.lookup(ref, PDFDict);
    const name = fieldName(field);
    if (used.has(name)) {
      let i = 2;
      while (used.has(name + '_' + i) || reserved.has(name + '_' + i)) i++;
      field.set(key('T'), PDFHexString.fromText(name + '_' + i));
    }
    used.add(fieldName(field));
    // Preserve this input's defaults instead of inheriting the first form's.
    const da = incoming.get(key('DA'));
    if (da && !field.has(key('DA'))) field.set(key('DA'), da);
    if (!field.has(key('Q'))) field.set(key('Q'), incoming.get(key('Q')) ?? PDFNumber.of(0));
    current.push(ref);
  }
}

// One reference map per input/output pair binds page destinations, widgets,
// appearance streams and the catalog's field tree to the same copied objects.
export function preparePageCopy(source: PDFDocument) {
  const pages = source.getPages();
  const select = inspectForm(source);
  return (target: PDFDocument, indices: number[], signal?: AbortSignal) => {
    const copier = PDFObjectCopier.for(source.context, target.context);
    const restore = new Map<PDFDict, PDFObject>();
    try {
      const form = select?.(new Set(indices.map(i => pages[i].ref)), restore);
      for (const index of indices) {
        signal?.throwIfAborted();
        const ref = copier.copy(pages[index].ref);
        const leaf = target.context.lookup(ref);
        if (!(leaf instanceof PDFPageLeaf)) throw new Error('Invalid PDF page reference.');
        target.addPage(PDFPage.of(leaf, ref, target));
      }
      if (form) appendForm(target, copier.copy(form));
      if (select && indices.length < pages.length) {
        // Links can still lead to detached pages and their private widgets.
        pruneRemovedPageData(target, target.getPages(), new Set());
      }
    } finally {
      // Each split range starts from the same private source document.
      for (const [field, original] of restore) field.set(kids, original);
    }
  };
}
