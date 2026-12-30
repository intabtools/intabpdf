import {
  concatTransformationMatrix as matrix,
  degrees,
  drawObject,
  PDFArray,
  PDFName,
  PDFPage,
  PDFPageLeaf,
  popGraphicsState,
  pushGraphicsState,
  type PDFDocument,
  type PDFRef,
} from 'pdf-lib';
import { loadEditablePdf } from '../editablePdf';
import { checkFidelity, checkReferences } from './fidelity';
import { resolvePlan, type CompositionPlan, type Region, type ResolvedPlan } from './plan';

export type CompositionRequest = { buffer: Uint8Array; sourceId: string; plan: CompositionPlan };

export function exportComposition(request: CompositionRequest, signal?: AbortSignal): Promise<Uint8Array> {
  if (!request.buffer?.byteLength) throw new Error('Choose a non-empty PDF to compose.');
  if (!request.plan?.sheets || !request.plan.regions) throw new Error('Provide a composition plan.');
  return composePdf({ id: request.sourceId, bytes: request.buffer }, request.plan, signal);
}

// Match compression's cooperative fallback. A dedicated worker needs no yields.
// Return to the event loop so cancellation and timeout events can actually run.
function fallbackCheckpoint(signal: AbortSignal) {
  let next = performance.now() + 8;
  return async () => {
    signal.throwIfAborted();
    if (performance.now() < next) return;
    if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
    else await new Promise<void>((resolve) => setTimeout(resolve, 0));
    signal.throwIfAborted();
    next = performance.now() + 8;
  };
}

// The native form BBox clips visually. The whole content stream remains
// recoverable and even ordinary text extraction can include hidden text.
async function embed(doc: PDFDocument, page: PDFPage, region: Region): Promise<PDFRef> {
  // pdf-lib normalizes Contents and Resources in place. Isolate the containers
  // while sharing the original fonts, graphics states and image streams.
  const leaf = page.node.clone();
  const contents = leaf.Contents();
  if (contents instanceof PDFArray) leaf.set(PDFName.Contents, contents.clone());
  const resources = leaf.Resources();
  if (resources) leaf.set(PDFName.Resources, resources.clone());
  const form = await doc.embedPage(PDFPage.of(leaf, page.ref, doc), region.box);
  await form.embed();
  return form.ref;
}

async function buildSheets(
  doc: PDFDocument,
  plan: ResolvedPlan,
  checkpoint?: () => Promise<void>,
): Promise<PDFPage[]> {
  const forms = new Map<string, PDFRef>();
  const result: PDFPage[] = [];
  for (const sheet of plan.sheets) {
    if (checkpoint) await checkpoint();
    if ('page' in sheet) {
      result.push(doc.getPage(sheet.page));
      continue;
    }
    const page = PDFPage.create(doc);
    page.setMediaBox(0, 0, sheet.width, sheet.height);
    page.setCropBox(0, 0, sheet.width, sheet.height);
    page.setRotation(degrees(0));
    for (const item of sheet.items) {
      if (checkpoint) await checkpoint();
      const { region, x, y, w, h, scale: s, angle } = item;
      const source = doc.getPage(region.page);
      if (!source.node.Contents()) continue; // valid blank source
      let ref = forms.get(region.id);
      if (!ref) {
        ref = await embed(doc, source, region);
        forms.set(region.id, ref);
      }
      // The form matrix subtracts the native crop origin. Rotate clockwise
      // about that origin, then translate its bounding box onto the sheet.
      const transform =
        angle === 90
          ? matrix(0, -s, s, 0, x, y + h)
          : angle === 180
            ? matrix(-s, 0, 0, -s, x + w, y + h)
            : angle === 270
              ? matrix(0, s, -s, 0, x + w, y)
              : matrix(s, 0, 0, s, x, y);
      const name = page.node.newXObject('Region', ref);
      page.pushOperators(pushGraphicsState(), transform, drawObject(name), popGraphicsState());
    }
    result.push(page);
  }
  return result;
}

/** Native visual composition proof. This does not redact clipped content. */
export async function composePdf(
  source: { id: string; bytes: Uint8Array },
  plan: CompositionPlan,
  signal?: AbortSignal,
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
  checkFidelity(doc, pages, resolved);
  const crops = new Map([...resolved.crops].map(([index, box]) => [pages[index].ref, box]));
  checkReferences(doc, new Set(), crops);
  if (checkpoint) await checkpoint();
  const removed = new Set<PDFRef>();
  if (resolved.structural) {
    const result = await buildSheets(doc, resolved, checkpoint);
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
  }
  for (const [index, { left, bottom, right, top }] of resolved.crops) {
    if (checkpoint) await checkpoint();
    const page = pages[index];
    // Store exact edges, avoiding a subtract/add round trip at offset origins.
    for (const key of [PDFName.MediaBox, PDFName.CropBox]) {
      page.node.set(key, doc.context.obj([left, bottom, right, top]));
    }
  }
  if (removed.size) checkReferences(doc, removed);
  if (checkpoint) await checkpoint();
  const output = await doc.save({ updateFieldAppearances: false });
  if (checkpoint) await checkpoint();
  return output;
}
