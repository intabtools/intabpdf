import {
  concatTransformationMatrix as matrix,
  degrees,
  drawObject,
  PDFName,
  PDFPage,
  PDFPageLeaf,
  PDFStream,
  popGraphicsState,
  pushGraphicsState,
  type PDFDocument,
  type PDFRef,
} from 'pdf-lib';
import { loadEditablePdf } from '../editablePdf';
import { placementMatrix, placeLinks } from './links';
import { contentReader } from './content';
import { checkFidelity, checkReferences, isReachable } from './fidelity';
import { resolvePlan, type CompositionPlan, type Region, type ResolvedPlan } from './plan';
import {
  applyPrintRangeRemap,
  applyStructuralRemovals,
  remapPageLabels,
  stripFormStructParents,
  sweepUnreachableObjects,
  type StructuralRemoval,
} from './structures';
import { applyPageTransparencyGroup } from './transparency';

export type CompositionRequest = {
  buffer: Uint8Array;
  sourceId: string;
  plan: CompositionPlan;
  excludeFilesOnOmittedPages?: number[];
  removeStructures?: StructuralRemoval[];
  consentKey?: string;
};

export function exportComposition(request: CompositionRequest, signal?: AbortSignal): Promise<Uint8Array> {
  if (!request.buffer?.byteLength) throw new Error('Choose a non-empty PDF to compose.');
  if (!request.plan?.sheets || !request.plan.regions) throw new Error('Provide a composition plan.');
  return composePdf(
    { id: request.sourceId, bytes: request.buffer },
    request.plan,
    signal,
    request.excludeFilesOnOmittedPages,
    request.removeStructures,
    request.consentKey,
  );
}

// Match compression's cooperative fallback. A dedicated worker needs no yields.
// Return to the event loop so cancellation and timeout events can actually run.
function fallbackCheckpoint(signal: AbortSignal) {
  let yields = 0;
  let next = performance.now() + 8;
  return async () => {
    signal.throwIfAborted();
    if (performance.now() < next) return;
    // Prioritized scheduler continuations can starve timeout and abort timers.
    if (globalThis.scheduler?.yield && ++yields % 4 !== 0) await globalThis.scheduler.yield();
    else await new Promise<void>((resolve) => setTimeout(resolve, 0));
    signal.throwIfAborted();
    next = performance.now() + 8;
  };
}

// Only the isolated placement stream is filtered. Original data may remain
// recoverable. Visual cropping is never secure redaction.
async function embed(
  doc: PDFDocument,
  page: PDFPage,
  region: Region,
  regionContents: ReturnType<typeof contentReader>,
): Promise<PDFRef> {
  // pdf-lib normalizes Contents and Resources in place. Isolate the containers
  // while sharing the original fonts, graphics states and image streams.
  const leaf = page.node.clone();
  try {
    // A blank page can still need an empty form to carry its associated files.
    leaf.set(
      PDFName.Contents,
      page.node.Contents() ? await regionContents(page, region.box) : doc.context.stream(''),
    );
  } catch (error) {
    if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) throw error;
    throw new Error(
      `Cannot compose page ${region.page + 1}. ${error instanceof Error ? error.message : 'Unsupported content.'} Keep it as a standalone page.`,
      { cause: error },
    );
  }
  const resources = leaf.Resources();
  if (resources) leaf.set(PDFName.Resources, resources.clone());
  const form = await doc.embedPage(PDFPage.of(leaf, page.ref, doc), region.box);
  await form.embed();
  const formStream = doc.context.lookup(form.ref, PDFStream);
  // Preserve page-level transparency group semantics on the Form XObject (isolated /I true).
  applyPageTransparencyGroup(formStream, page);
  // Associate each file with its own source artwork, not the entire combined
  // page. Identically named attachments from different scans stay distinct.
  const af = PDFName.of('AF');
  const files = page.node.get(af);
  if (files) formStream.dict.set(af, files);
  return form.ref;
}

async function buildSheets(
  doc: PDFDocument,
  plan: ResolvedPlan,
  checkpoint?: () => Promise<void>,
): Promise<{ pages: PDFPage[]; formRefs: PDFRef[] }> {
  const regionContents = contentReader(checkpoint);
  const forms = new Map<string, PDFRef>();
  const result: PDFPage[] = [];
  for (const sheet of plan.sheets) {
    if (checkpoint) await checkpoint();
    if ('page' in sheet) {
      result.push(doc.getPage(sheet.page));
      continue;
    }
    const page = PDFPage.create(doc);
    // Composed sheets define fresh MediaBox/CropBox bounds [0, 0, w, h].
    // Source-page BleedBox, TrimBox and ArtBox are intentionally not copied onto
    // multi-up or replaced sheets because their coordinates no longer match the
    // combined sheet geometry; retained/in-place cropped original pages keep theirs.
    page.setMediaBox(0, 0, sheet.width, sheet.height);
    page.setCropBox(0, 0, sheet.width, sheet.height);
    page.setRotation(degrees(0));
    for (const item of sheet.items) {
      if (checkpoint) await checkpoint();
      const { region } = item;
      const source = doc.getPage(region.page);
      const tabs = source.node.lookup(PDFName.of('Tabs'));
      if (tabs) page.node.set(PDFName.of('Tabs'), tabs);
      if (!source.node.Contents() && !source.node.has(PDFName.of('AF'))) continue;
      let ref = forms.get(region.id);
      if (!ref) {
        ref = await embed(doc, source, region, regionContents);
        forms.set(region.id, ref);
      }
      const transform = matrix(...placementMatrix(item));
      const name = page.node.newXObject('Region', ref);
      page.pushOperators(pushGraphicsState(), transform, drawObject(name), popGraphicsState());
    }
    result.push(page);
  }
  return { pages: result, formRefs: [...forms.values()] };
}

/** Native visual composition proof. This does not redact clipped content. */
export async function composePdf(
  source: { id: string; bytes: Uint8Array },
  plan: CompositionPlan,
  signal?: AbortSignal,
  excludeFilesOnOmittedPages?: number[],
  removeStructures?: StructuralRemoval[],
  consentKey?: string,
): Promise<Uint8Array> {
  signal?.throwIfAborted();
  const checkpoint = signal && fallbackCheckpoint(signal);
  if (!source.id || source.id !== plan.sourceId) throw new Error('Composition source does not match.');
  const doc = await loadEditablePdf(source.bytes);
  if (checkpoint) await checkpoint();
  const pages = doc.getPages();
  const resolved = resolvePlan(pages, plan);
  if (checkpoint) await checkpoint();
  if (!resolved.structural && !resolved.crops.size) return source.bytes.slice();
  const { removals } = checkFidelity(
    doc,
    pages,
    resolved,
    plan,
    new Set(excludeFilesOnOmittedPages),
    new Set(removeStructures),
    consentKey,
  );
  const crops = new Map([...resolved.crops].map(([index, box]) => [pages[index].ref, box]));
  const { associations, tagFiles } = checkReferences(doc, new Set(), crops, removals.has('tags'));
  if (checkpoint) await checkpoint();
  const removed = new Set<PDFRef>();
  let formRefs: PDFRef[] = [];
  if (resolved.structural) {
    const built = await buildSheets(doc, resolved, checkpoint);
    const result = built.pages;
    formRefs = built.formRefs;
    await placeLinks(pages, resolved, result, checkpoint, removals.has('tags'));
    for (const [index, page] of pages.entries()) {
      if (!resolved.retained.has(index)) {
        removed.add(page.ref);
        continue;
      }
      // Preserve inherited attributes before reparenting the original leaf.
      for (const entry of PDFPageLeaf.InheritableEntries) {
        const key = PDFName.of(entry);
        const value = page.node.getInheritableAttribute(key);
        if (value) page.node.set(key, value);
      }
    }
    for (let i = pages.length - 1; i >= 0; i--) {
      if (checkpoint) await checkpoint();
      doc.removePage(i);
    }
    for (const page of result) {
      if (checkpoint) await checkpoint();
      doc.addPage(page);
    }
    remapPageLabels(doc, pages.length, resolved);
    applyPrintRangeRemap(doc, pages.length, resolved, removals.has('printRange'));
  }
  if (removals.size) {
    applyStructuralRemovals(doc, pages, removals);
    if (removals.has('tags') && formRefs.length) stripFormStructParents(doc, formRefs);
  }
  for (const [index, { left, bottom, right, top }] of resolved.crops) {
    if (checkpoint) await checkpoint();
    const page = pages[index];
    // Store exact edges, avoiding a subtract/add round trip at offset origins.
    for (const key of [PDFName.MediaBox, PDFName.CropBox]) {
      page.node.set(key, doc.context.obj([left, bottom, right, top]));
    }
  }
  if (removed.size || removals.size) {
    const remaining = checkReferences(doc, removed);
    for (const owner of associations) {
      if (!remaining.associations.has(owner))
        throw new Error('Cannot discard artwork with associated files.');
    }
    for (const file of tagFiles) {
      if (!isReachable(doc, file))
        throw new Error('Cannot discard artwork with associated files.');
    }
    sweepUnreachableObjects(doc);
  }
  if (checkpoint) await checkpoint();
  const output = await doc.save({ updateFieldAppearances: false });
  if (checkpoint) await checkpoint();
  return output;
}
