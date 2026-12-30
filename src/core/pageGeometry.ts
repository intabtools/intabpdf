// Native PDF edges use unrotated user space. Display rectangles use physical
// points from the visible top left, before zoom or device pixel scaling.
import { PDFArray, PDFName, PDFNumber, type PDFPage } from 'pdf-lib';

export type PdfBox = Readonly<{ left: number; bottom: number; right: number; top: number }>;
export type DisplayRect = Readonly<{ x: number; y: number; width: number; height: number }>;
export type PageGeometry = Readonly<{
  media: PdfBox;
  crop: PdfBox;
  visible: PdfBox;
  rotation: 0 | 90 | 180 | 270;
  unit: number;
  width: number;
  height: number;
}>;

function checkBox(box: PdfBox): void {
  const { left, bottom, right, top } = box;
  if (
    ![left, bottom, right, top, right - left, top - bottom].every(Number.isFinite) ||
    right <= left ||
    top <= bottom
  ) {
    throw new Error('Invalid or empty PDF rectangle.');
  }
}

function readBox(array: PDFArray): PdfBox {
  if (array.size() !== 4) throw new Error('Invalid PDF page box.');
  const [x1, y1, x2, y2] = array.asArray().map((_, i) => array.lookup(i, PDFNumber).asNumber());
  // A PDF rectangle can specify either pair of diagonally opposite corners.
  const box = {
    left: Math.min(x1, x2),
    bottom: Math.min(y1, y2),
    right: Math.max(x1, x2),
    top: Math.max(y1, y2),
  };
  checkBox(box);
  return box;
}

/** Read inherited page attributes without normalizing or drawing on the source. */
export function pageGeometry(page: PDFPage): PageGeometry {
  const { node } = page;
  const media = readBox(node.MediaBox());
  const cropRef = node.getInheritableAttribute(PDFName.CropBox);
  const crop = cropRef ? readBox(node.context.lookup(cropRef, PDFArray)) : media;
  const visible = {
    left: Math.max(media.left, crop.left),
    bottom: Math.max(media.bottom, crop.bottom),
    right: Math.min(media.right, crop.right),
    top: Math.min(media.top, crop.top),
  };
  // Never fall back to showing more content for a disjoint crop.
  checkBox(visible);

  const rotateRef = node.getInheritableAttribute(PDFName.Rotate);
  const angle = rotateRef ? node.context.lookup(rotateRef, PDFNumber).asNumber() : 0;
  const rotation = ((angle % 360) + 360) % 360;
  if (
    !Number.isSafeInteger(angle) ||
    (rotation !== 0 && rotation !== 90 && rotation !== 180 && rotation !== 270)
  ) {
    throw new Error('Unsupported PDF page rotation.');
  }
  const unitRef = node.get(PDFName.of('UserUnit'));
  const unit = unitRef ? node.context.lookup(unitRef, PDFNumber).asNumber() : 1;
  if (!Number.isFinite(unit) || unit <= 0 || unit > 75000) throw new Error('Invalid PDF UserUnit.');
  const w = (visible.right - visible.left) * unit;
  const h = (visible.top - visible.bottom) * unit;
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    throw new Error('Invalid physical page size.');
  }
  const sideways = rotation === 90 || rotation === 270;
  return { media, crop, visible, rotation, unit, width: sideways ? h : w, height: sideways ? w : h };
}

type Point = { x: number; y: number };

export function pdfToDisplay(g: PageGeometry, x: number, y: number): Point {
  const { left, bottom, right, top } = g.visible;
  const u = g.unit;
  switch (g.rotation) {
    case 0:
      return { x: (x - left) * u, y: (top - y) * u };
    case 90:
      return { x: (y - bottom) * u, y: (x - left) * u };
    case 180:
      return { x: (right - x) * u, y: (y - bottom) * u };
    case 270:
      return { x: (top - y) * u, y: (right - x) * u };
  }
}

export function displayToPdf(g: PageGeometry, x: number, y: number): Point {
  const { left, bottom, right, top } = g.visible;
  // Preserve exact native endpoints even when multiplying and dividing by
  // a fractional UserUnit would move an edge by a floating-point step.
  function along(distance: number, extent: number, start: number, end: number): number {
    if (distance === extent) return end;
    return start + Math.sign(end - start) * (distance / g.unit);
  }
  switch (g.rotation) {
    case 0:
      return { x: along(x, g.width, left, right), y: along(y, g.height, top, bottom) };
    case 90:
      return { x: along(y, g.height, left, right), y: along(x, g.width, bottom, top) };
    case 180:
      return { x: along(x, g.width, right, left), y: along(y, g.height, bottom, top) };
    case 270:
      return { x: along(y, g.height, right, left), y: along(x, g.width, top, bottom) };
  }
}

function bounds(points: Point[]): PdfBox {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const box = {
    left: Math.min(...xs),
    bottom: Math.min(...ys),
    right: Math.max(...xs),
    top: Math.max(...ys),
  };
  checkBox(box);
  return box;
}

/** The returned width and height are also the physical sheet size for a tight crop. */
export function pdfBoxToDisplay(g: PageGeometry, box: PdfBox): DisplayRect {
  checkBox(box);
  const { left, bottom, right, top } = box;
  const v = g.visible;
  if (left < v.left || bottom < v.bottom || right > v.right || top > v.top) {
    throw new Error('Crop extends outside the visible page.');
  }
  const b = bounds([
    pdfToDisplay(g, left, bottom),
    pdfToDisplay(g, left, top),
    pdfToDisplay(g, right, bottom),
    pdfToDisplay(g, right, top),
  ]);
  return { x: b.left, y: b.bottom, width: b.right - b.left, height: b.top - b.bottom };
}

export function displayRectToPdf(g: PageGeometry, rect: DisplayRect): PdfBox {
  const { x, y, width, height } = rect;
  const endX = width === g.width - x ? g.width : x + width;
  const endY = height === g.height - y ? g.height : y + height;
  if (x < 0 || y < 0 || width <= 0 || height <= 0 || endX > g.width || endY > g.height) {
    throw new Error('Invalid crop on the visible page.');
  }
  const b = bounds([
    displayToPdf(g, x, y),
    displayToPdf(g, x, endY),
    displayToPdf(g, endX, y),
    displayToPdf(g, endX, endY),
  ]);
  // Division by a fractional UserUnit can round a boundary past the original edge.
  const v = g.visible;
  const box = {
    left: Math.max(v.left, b.left),
    bottom: Math.max(v.bottom, b.bottom),
    right: Math.min(v.right, b.right),
    top: Math.min(v.top, b.top),
  };
  checkBox(box);
  return box;
}
