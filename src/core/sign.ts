// Pure core operation for stamping a visual signature and optional date onto a PDF document.
// Zero DOM or browser dependencies: accepts typed byte arrays (Uint8Array) and returns transformed byte array.
import { PDFDict, PDFName, StandardFonts, rgb } from 'pdf-lib';
import { preparePageDrawing, visiblePage } from './pagePlacement';
import { loadEditablePdf } from './editablePdf';

export type SignaturePosition = 'bottom-right' | 'bottom-left' | 'bottom-center' | 'top-right' | 'top-left';

export interface SignOptions {
  pageIndex?: number; // 0-based page index (defaults to last page)
  position?: SignaturePosition;
  // Optional pair in points from the visible page's bottom left, after rotation.
  x?: number;
  y?: number;
  width?: number; // Width of signature in PDF points (default 140)
  height?: number; // Height of signature in PDF points (default 50)
  addDate?: boolean;
  dateText?: string; // Optional custom date string, defaults to YYYY-MM-DD
}

/**
 * Stamps a visual signature image and optional date onto a specific page of a PDF document.
 * Note: This produces a visual signature stamp, not a cryptographic PKI digital certificate.
 */
export async function signPdf(
  buffer: Uint8Array,
  signatureImageBytes: Uint8Array,
  options: SignOptions = {},
  signal?: AbortSignal
): Promise<Uint8Array> {
  if (signal?.aborted) {
    throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
  }

  if (!buffer || buffer.byteLength === 0) {
    throw new Error('Sign operation requires a valid PDF buffer.');
  }

  if (!signatureImageBytes || signatureImageBytes.byteLength === 0) {
    throw new Error('Sign operation requires a valid signature image.');
  }

  const doc = await loadEditablePdf(buffer);
  const pageCount = doc.getPageCount();

  signal?.throwIfAborted();
  if (doc.catalog.has(PDFName.of('Perms')) || doc.context.enumerateIndirectObjects().some(([, obj]) =>
    obj instanceof PDFDict && obj.has(PDFName.of('ByteRange')) && obj.has(PDFName.of('Contents')))) {
    throw new Error('A visual stamp could invalidate this document’s digital signature or certification.');
  }

  const targetPageIndex =
    options.pageIndex !== undefined && options.pageIndex >= 0 && options.pageIndex < pageCount
      ? options.pageIndex
      : pageCount - 1; // Default to the last page

  const page = doc.getPage(targetPageIndex);
  const view = visiblePage(page);

  // Embed signature image (detect PNG vs JPEG)
  const isPng =
    signatureImageBytes.length >= 8 &&
    signatureImageBytes[0] === 0x89 &&
    signatureImageBytes[1] === 0x50 &&
    signatureImageBytes[2] === 0x4e &&
    signatureImageBytes[3] === 0x47;

  const embeddedImage = isPng
    ? await doc.embedPng(signatureImageBytes)
    : await doc.embedJpg(signatureImageBytes);

  const width = options.width ?? 140;
  const height = options.height ?? 50;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Signature dimensions must be positive and finite.');
  }
  const font = options.addDate ? await doc.embedFont(StandardFonts.Helvetica) : undefined;
  const label = `Signed: ${options.dateText ?? new Date().toISOString().slice(0, 10)}`;
  const labelWidth = font?.widthOfTextAtSize(label, 8) ?? 0;
  const dateSpace = font ? 12 : 0; // 10 pt baseline offset plus descenders

  // Keep the image and date together, shrinking proportionally only on small pages.
  const scale = view.fitScale(Math.max(width, labelWidth), height + dateSpace);
  const sigWidth = width * scale;
  const sigHeight = height * scale;
  const freeX = view.width - sigWidth;
  const freeY = view.height - sigHeight;
  const marginX = Math.min(36, freeX / 2);
  const centeredY = (freeY + dateSpace * scale) / 2;
  const position = options.position ?? 'bottom-right';
  let x = position.endsWith('left') ? marginX : freeX - marginX;
  if (position === 'bottom-center') x = freeX / 2;
  let y = position.startsWith('top') ? Math.max(freeY - 36, centeredY) : Math.min(36, centeredY);
  if (options.x !== undefined && options.y !== undefined) {
    x = Math.max(0, Math.min(options.x, freeX));
    y = Math.max(dateSpace * scale, Math.min(options.y, freeY));
  }

  signal?.throwIfAborted();
  const categories = font ? [PDFName.XObject, PDFName.Font] : [PDFName.XObject];
  preparePageDrawing(doc, categories, new Set([targetPageIndex]));
  page.drawImage(embeddedImage, {
    ...view.placement(x, y),
    width: sigWidth,
    height: sigHeight,
  });

  if (font) {
    const dateX = Math.min(x, view.width - labelWidth * scale);
    page.drawText(label, {
      ...view.placement(dateX, y - 10 * scale),
      size: 8 * scale,
      font,
      color: rgb(0.3, 0.3, 0.3),
    });
  }

  if (signal?.aborted) {
    throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
  }

  const bytes = await doc.save({ useObjectStreams: true });
  signal?.throwIfAborted();
  const saved = await loadEditablePdf(bytes);
  const images = saved.getPage(targetPageIndex).node.Resources()?.lookupMaybe(PDFName.XObject, PDFDict);
  if (saved.getPageCount() !== pageCount || !images?.values().includes(embeddedImage.ref)) {
    throw new Error('The signed PDF failed validation.');
  }
  return bytes;
}
