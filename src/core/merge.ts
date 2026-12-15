// Pure core operation for merging multiple PDF documents into a single document.
import {
  PDFDocument,
  PDFName,
  PDFDict,
  PDFArray,
  PDFRef,
  PDFObject,
  PDFString,
  PDFHexString,
  PDFNumber,
  StandardFonts,
  rgb,
} from 'pdf-lib';
import { preparePageCopy } from './pageCopy';
import { preparePageDrawing, visiblePage } from './pagePlacement';
import { loadEditablePdf } from './editablePdf';
import {
  finalizeMergedEditorData,
  prepareMergeSourceDoc,
  type MergeSourceTrackedPage,
} from './editor/interop';

export interface MergeOptions {
  /**
   * If true, outline bookmarks from source documents will be retained and chained in the merged document.
   * Defaults to true.
   */
  keepBookmarks?: boolean;

  /**
   * If true, adds bottom-center page numbers ("X / Y") on every page by default.
   * Defaults to false.
   */
  addPageNumbers?: boolean;
  /** Optional zero-based output indices. Labels still use the full document's page positions. */
  pageNumberIndices?: number[];
}

// Named destinations belong to the source catalog, which is not copied with
// the pages. Expand local links before copying so input names cannot collide.
function resolveNamedLinks(doc: PDFDocument) {
  const key = PDFName.of;
  const legacy = doc.catalog.lookupMaybe(key('Dests'), PDFDict);
  const root = doc.catalog.lookupMaybe(key('Names'), PDFDict)?.lookupMaybe(key('Dests'), PDFDict);
  if (!legacy && !root) return;
  const names = new Map<string, PDFObject>();
  const pending = root ? [root] : [];
  const seen = new Set<PDFDict>();
  while (pending.length) {
    const node = pending.pop()!;
    if (seen.has(node)) continue;
    seen.add(node);
    const pairs = node.lookupMaybe(key('Names'), PDFArray);
    if (pairs) for (let i = 0; i + 1 < pairs.size(); i += 2) {
      const name = pairs.lookup(i);
      if (name instanceof PDFString || name instanceof PDFHexString) names.set(name.decodeText(), pairs.get(i + 1));
    }
    for (const child of node.lookupMaybe(key('Kids'), PDFArray)?.asArray() ?? []) {
      pending.push(doc.context.lookup(child, PDFDict));
    }
  }
  function expand(dict: PDFDict, field: PDFName) {
    const dest = dict.lookup(field);
    const value = dest instanceof PDFName ? legacy?.get(dest) :
      dest instanceof PDFString || dest instanceof PDFHexString ? names.get(dest.decodeText()) : undefined;
    const entry = doc.context.lookup(value);
    const array = entry instanceof PDFDict ? entry.lookup(key('D')) : entry;
    if (array instanceof PDFArray) dict.set(field, array);
  }
  function expandItem(item: PDFDict) {
    expand(item, key('Dest'));
    const action = item.lookup(key('A'));
    if (action instanceof PDFDict && action.lookup(key('S')) === key('GoTo')) expand(action, key('D'));
  }
  for (const page of doc.getPages()) {
    for (const ref of page.node.Annots()?.asArray() ?? []) {
      const annot = doc.context.lookup(ref);
      if (annot instanceof PDFDict) expandItem(annot);
    }
  }
  return expandItem;
}

interface BookmarkSource {
  doc: PDFDocument;
  pageOffset: number;
  expandNamedDestination?: (item: PDFDict) => void;
}

/**
 * Copies and chains outline bookmarks from source documents into the target merged document.
 */
function transferBookmarks(
  mergedDoc: PDFDocument,
  sourceDocs: BookmarkSource[]
): void {
  const mergedOutlinesDict = mergedDoc.context.obj({ Type: 'Outlines' });
  const mergedOutlinesRef = mergedDoc.context.register(mergedOutlinesDict);
  mergedDoc.catalog.set(PDFName.of('Outlines'), mergedOutlinesRef);

  let rootFirstRef: PDFRef | null = null;
  let rootPrevRef: PDFRef | null = null;
  let rootCount = 0;

  for (const { doc: srcDoc, pageOffset, expandNamedDestination } of sourceDocs) {
    const outlinesRef = srcDoc.catalog.get(PDFName.of('Outlines'));
    if (!outlinesRef) continue;

    const outlinesDict = srcDoc.context.lookup(outlinesRef);
    if (!(outlinesDict instanceof PDFDict)) continue;

    const srcPageMap = new Map<string, number>();
    srcDoc.getPages().forEach((p, idx) => {
      srcPageMap.set(p.ref.toString(), idx);
    });

    function copyItem(itemRef: PDFRef, parentRef: PDFRef): PDFRef | null {
      const item = srcDoc.context.lookup(itemRef);
      if (!(item instanceof PDFDict)) return null;

      const title = item.lookup(PDFName.Title);
      if (!title) return null;

      expandNamedDestination?.(item);
      const action = item.lookup(PDFName.of('A'));
      const dest = item.lookup(PDFName.of('Dest')) ??
        (action instanceof PDFDict && action.lookup(PDFName.of('S')) === PDFName.of('GoTo')
          ? action.lookup(PDFName.of('D')) : undefined);
      const origRef = dest instanceof PDFArray ? dest.get(0) : undefined;
      const origIdx = origRef instanceof PDFRef ? srcPageMap.get(origRef.toString()) : undefined;
      const targetPageRef = origIdx === undefined ? undefined : mergedDoc.getPage(pageOffset + origIdx).ref;

      const newItemDict = mergedDoc.context.obj({
        Title: title,
        Parent: parentRef,
      });

      if (targetPageRef) {
        newItemDict.set(
          PDFName.of('Dest'),
          mergedDoc.context.obj([targetPageRef, PDFName.of('Fit')])
        );
      }

      const newItemRef = mergedDoc.context.register(newItemDict);

      // Copy child items if present
      const firstChildRef = item.get(PDFName.of('First'));
      if (firstChildRef instanceof PDFRef) {
        let childRef: PDFRef | null = firstChildRef;
        let firstNewChild: PDFRef | null = null;
        let prevNewChild: PDFRef | null = null;
        let childCount = 0;

        while (childRef) {
          const childItem: PDFObject | undefined = srcDoc.context.lookup(childRef);
          if (!(childItem instanceof PDFDict)) break;

          const newChildRef = copyItem(childRef, newItemRef);
          if (newChildRef) {
            if (!firstNewChild) firstNewChild = newChildRef;
            if (prevNewChild) {
              const prevDict = mergedDoc.context.lookup(prevNewChild);
              if (prevDict instanceof PDFDict) {
                prevDict.set(PDFName.of('Next'), newChildRef);
              }
              const currDict = mergedDoc.context.lookup(newChildRef);
              if (currDict instanceof PDFDict) {
                currDict.set(PDFName.of('Prev'), prevNewChild);
              }
            }
            prevNewChild = newChildRef;
            childCount++;
          }

          const nextChild: PDFObject | undefined = childItem.get(PDFName.of('Next'));
          childRef = nextChild instanceof PDFRef ? nextChild : null;
        }

        if (firstNewChild && prevNewChild) {
          newItemDict.set(PDFName.of('First'), firstNewChild);
          newItemDict.set(PDFName.of('Last'), prevNewChild);
          newItemDict.set(PDFName.of('Count'), PDFNumber.of(childCount));
        }
      }

      return newItemRef;
    };

    const initialFirst = outlinesDict.get(PDFName.of('First'));
    let currentItemRef: PDFRef | null = initialFirst instanceof PDFRef ? initialFirst : null;
    while (currentItemRef) {
      const item = srcDoc.context.lookup(currentItemRef);
      if (!(item instanceof PDFDict)) break;

      const copiedItemRef = copyItem(currentItemRef, mergedOutlinesRef);
      if (copiedItemRef) {
        if (!rootFirstRef) {
          rootFirstRef = copiedItemRef;
        }
        if (rootPrevRef) {
          const prevDict = mergedDoc.context.lookup(rootPrevRef);
          if (prevDict instanceof PDFDict) {
            prevDict.set(PDFName.of('Next'), copiedItemRef);
          }
          const currDict = mergedDoc.context.lookup(copiedItemRef);
          if (currDict instanceof PDFDict) {
            currDict.set(PDFName.of('Prev'), rootPrevRef);
          }
        }
        rootPrevRef = copiedItemRef;
        rootCount++;
      }

      const nextItem = item.get(PDFName.of('Next'));
      currentItemRef = nextItem instanceof PDFRef ? nextItem : null;
    }
  }

  if (rootFirstRef && rootPrevRef) {
    mergedOutlinesDict.set(PDFName.of('First'), rootFirstRef);
    mergedOutlinesDict.set(PDFName.of('Last'), rootPrevRef);
    mergedOutlinesDict.set(PDFName.of('Count'), PDFNumber.of(rootCount));
  } else {
    // If no bookmarks were transferred, remove unused Outlines catalog entry
    mergedDoc.catalog.delete(PDFName.of('Outlines'));
  }
}

/**
 * Draws page numbers ("X / Y") at the bottom center of each page in the merged document,
 * respecting the page's orientation/rotation.
 */
async function addPageNumbersToDocument(
  mergedDoc: PDFDocument,
  indices?: number[],
  signal?: AbortSignal
): Promise<void> {
  const totalPages = mergedDoc.getPageCount();
  const selected = indices && new Set(indices);
  if (indices?.some(i => !Number.isInteger(i) || i < 0 || i >= totalPages)) {
    throw new Error('Invalid page index for numbering.');
  }
  if (selected?.size === 0) return;
  preparePageDrawing(mergedDoc, [PDFName.Font], selected);
  const font = await mergedDoc.embedFont(StandardFonts.Helvetica);
  const fontSize = 10;
  const textColor = rgb(0.25, 0.25, 0.25);
  const margin = 20;

  for (let i = 0; i < totalPages; i++) {
    if (signal?.aborted) {
      throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
    }
    if (selected && !selected.has(i)) continue;
    const page = mergedDoc.getPage(i);
    const view = visiblePage(page);
    const text = `${i + 1} / ${totalPages}`;
    const textWidth = font.widthOfTextAtSize(text, fontSize);
    const scale = view.fitScale(textWidth, fontSize);
    const x = (view.width - textWidth * scale) / 2;
    // On short pages center the line vertically, with space below the baseline.
    const size = fontSize * scale;
    const y = Math.min(margin, (view.height - size) / 2 + size * 0.2);
    page.drawText(text, {
      ...view.placement(x, y),
      size,
      font,
      color: textColor,
    });
  }
  await font.embed();
}

/**
 * Merge multiple PDF buffers sequentially into a single PDF document.
 */
export async function mergePdfs(
  pdfBuffers: Uint8Array[],
  options: MergeOptions = {},
  signal?: AbortSignal
): Promise<Uint8Array> {
  if (pdfBuffers.length === 0) {
    throw new Error('No PDF files provided to merge.');
  }
  if (signal?.aborted) {
    throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
  }

  const mergedDoc = await PDFDocument.create();
  const loadedSources: BookmarkSource[] = [];
  const editorTrackedPages: MergeSourceTrackedPage[] = [];
  let currentOffset = 0;

  for (const [index, buffer] of pdfBuffers.entries()) {
    if (signal?.aborted) {
      throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
    }
    // Yield to event loop between documents for paint & cancel responsiveness
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (signal?.aborted) {
      throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
    }

    try {
      const srcDoc = await loadEditablePdf(buffer);
      signal?.throwIfAborted();
      const sourceTracked = await prepareMergeSourceDoc(srcDoc, index, currentOffset);
      const expandNamedDestination = resolveNamedLinks(srcDoc);
      const copyPages = preparePageCopy(srcDoc);
      copyPages(mergedDoc, srcDoc.getPageIndices(), signal);
      editorTrackedPages.push(...sourceTracked);
      loadedSources.push({ doc: srcDoc, pageOffset: currentOffset, expandNamedDestination });
      currentOffset += srcDoc.getPageCount();
    } catch (error) {
      signal?.throwIfAborted();
      const reason = error instanceof Error ? error.message : 'Failed to read PDF.';
      throw new Error(`File ${index + 1} — ${reason}`, { cause: error });
    }
  }

  if (signal?.aborted) {
    throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
  }

  // Preserve outlines/bookmarks if requested (defaults to true)
  if (options.keepBookmarks !== false) {
    transferBookmarks(mergedDoc, loadedSources);
  }

  // Add page numbers if requested
  if (options.addPageNumbers) {
    await addPageNumbersToDocument(mergedDoc, options.pageNumberIndices, signal);
  }

  await finalizeMergedEditorData(mergedDoc, editorTrackedPages);

  if (signal?.aborted) {
    throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
  }

  return await mergedDoc.save();
}
