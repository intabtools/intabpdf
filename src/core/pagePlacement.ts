import { degrees, PDFArray, PDFDict, PDFName, PDFRef, type PDFDocument, type PDFPage } from 'pdf-lib';

function edges({ x, y, width, height }: ReturnType<PDFPage['getMediaBox']>) {
  return {
    left: Math.min(x, x + width), right: Math.max(x, x + width),
    bottom: Math.min(y, y + height), top: Math.max(y, y + height),
  };
}

/** Lay out in points from the displayed page's bottom left, then undo /Rotate for drawing. */
export function visiblePage(page: PDFPage) {
  const media = edges(page.getMediaBox());
  const crop = edges(page.getCropBox());
  const left = Math.max(media.left, crop.left);
  const bottom = Math.max(media.bottom, crop.bottom);
  const right = Math.min(media.right, crop.right);
  const top = Math.min(media.top, crop.top);
  if (right <= left || top <= bottom) {
    throw new Error('The PDF page has no visible area.');
  }

  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  if (angle % 90 !== 0) throw new Error('Unsupported PDF page rotation.');
  const sideways = angle === 90 || angle === 270;
  const rotate = degrees(angle);
  const width = sideways ? top - bottom : right - left;
  const height = sideways ? right - left : top - bottom;
  return {
    width,
    height,
    // Leave up to two points clear on each side even on very small pages.
    fitScale(w: number, h: number) {
      const inset = Math.min(2, width / 10, height / 10);
      return Math.min(1, (width - 2 * inset) / w, (height - 2 * inset) / h);
    },
    placement(x: number, y: number) {
      switch (angle) {
        case 90: return { x: right - y, y: bottom + x, rotate };
        case 180: return { x: right - x, y: top - y, rotate };
        case 270: return { x: left + y, y: top - x, rotate };
        default: return { x: left + x, y: bottom + y, rotate };
      }
    },
  };
}

// pdf-lib normalizes a leaf on the first draw. It wraps /Contents in place
// and writes new resource names into existing dictionaries. Detach only the
// mutable containers, keeping the stream references and their order intact.
export function preparePageDrawing(doc: PDFDocument, categories: PDFName[], selected?: ReadonlySet<number>) {
  const pages = doc.getPages();
  const seen = new Set<PDFArray | PDFDict>();
  const shared = new Set<PDFArray | PDFDict>();
  for (const { node } of pages) {
    // A copied page can also share a direct, formerly inherited /Resources.
    for (const value of [node.Contents(), node.Resources()]) {
      if (!(value instanceof PDFArray || value instanceof PDFDict)) continue;
      if (seen.has(value)) shared.add(value);
      seen.add(value);
    }
  }

  for (const [index, { node }] of pages.entries()) {
    if (selected && !selected.has(index)) continue;
    const contents = node.Contents();
    if (contents instanceof PDFArray && shared.has(contents)) {
      node.set(PDFName.Contents, contents.clone());
    }
    const original = node.Resources();
    if (!original) continue;
    // Indirect dictionaries can also be used by forms or patterns.
    const detach = shared.has(original) || node.get(PDFName.Resources) !== original;
    const resources = detach ? original.clone() : original;
    for (const category of categories) {
      const entries = original.lookupMaybe(category, PDFDict);
      if (entries && (detach || original.get(category) instanceof PDFRef)) {
        resources.set(category, entries.clone());
      }
    }
    if (detach) node.set(PDFName.Resources, resources);
  }
}
