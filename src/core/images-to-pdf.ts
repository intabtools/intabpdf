// Pure core operation for converting one or more images into a single valid PDF document.
// Zero DOM or browser dependencies: accepts typed byte arrays (Uint8Array) and returns transformed byte arrays.
import {
  PDFDocument,
  type PDFImage,
  PDFRef,
  drawImage,
  type PDFPage,
  StandardFonts,
  clip,
  degrees,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
} from 'pdf-lib';

import {
  FOOTER_RESERVE_POINTS, MARGIN_POINTS, imageCells, imagePages, paperDimensions, type PAPER_SIZES,
  type ImageLayout, type MarginPreset,
} from './image-layout';

export type ImageFormat = 'jpeg' | 'png' | 'webp' | 'unknown';
export type PageSize = keyof typeof PAPER_SIZES | 'fit';
export type PageSizing = 'fit' | 'a4'; // Preserved for backward compatibility
export type PageOrientation = 'portrait' | 'landscape' | 'auto';
export type ImageFit = 'contain' | 'cover';
export type PageBackground = 'white' | 'black';
export { A4_HEIGHT, A4_WIDTH, FOOTER_RESERVE_POINTS, MARGIN_POINTS, type MarginPreset } from './image-layout';

export interface InputImage {
  name: string;
  bytes: Uint8Array;
  rotation?: number; // Clockwise rotation in degrees: 0, 90, 180, 270
}

export interface ImagesToPdfOptions extends ImageLayout {
  pageSize?: PageSize;
  pageSizing?: PageSizing; // Backward compatibility alias
  orientation?: PageOrientation;
  imageFit?: ImageFit;
  backgroundColor?: PageBackground;
  margin?: MarginPreset;
  addPageNumbers?: boolean;
}

/**
 * Inspects leading magic bytes to identify the image container format.
 */
export function detectImageFormat(bytes: Uint8Array): ImageFormat {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }
  return 'unknown';
}

/**
 * Converts an ordered list of image files into a single multi-page PDF document.
 * Pure byte-oriented core operation: accepts JPEG and PNG byte arrays.
 */
export async function imagesToPdf(
  images: InputImage[],
  options?: ImagesToPdfOptions,
  signal?: AbortSignal
): Promise<Uint8Array> {
  if (!images || images.length === 0) {
    throw new Error('At least one image file is required.');
  }
  if (signal?.aborted) {
    throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
  }

  // Resolve options with backward compatibility
  const pageSize: PageSize = options?.pageSize ?? options?.pageSizing ?? 'a4';
  const orientation: PageOrientation = options?.orientation ?? 'portrait';
  const imageFit: ImageFit = options?.imageFit ?? 'contain';
  const backgroundColor: PageBackground = options?.backgroundColor ?? 'white';
  const marginPreset: MarginPreset = options?.margin ?? 'none';
  const addPageNumbers = Boolean(options?.addPageNumbers);

  const baseMargin = MARGIN_POINTS[marginPreset] ?? 0;
  const marginTop = baseMargin;
  const marginLeft = baseMargin;
  const marginRight = baseMargin;
  // Reserve bottom space for page numbers so text never overlaps the image content
  const marginBottom = addPageNumbers
    ? Math.max(baseMargin, FOOTER_RESERVE_POINTS)
    : baseMargin;

  const layout = pageSize !== 'fit' ? options ?? {} : {};
  const pages = imagePages(images.length, layout);
  const doc = await PDFDocument.create();

  // Decode and embed all images, calculating effective dimensions
  interface EmbeddedItem {
    embedded: Awaited<ReturnType<typeof doc.embedJpg>> | Awaited<ReturnType<typeof doc.embedPng>>;
    rot: number;
    effWidth: number;
    effHeight: number;
  }

  const embeddedList: EmbeddedItem[] = [];

  for (let i = 0; i < images.length; i++) {
    if (signal?.aborted) {
      throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
    }
    // Yield to event loop between images
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (signal?.aborted) {
      throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
    }

    const item = images[i];
    if (!item.bytes || item.bytes.byteLength === 0) {
      throw new Error(`Image "${item.name}" has empty data.`);
    }

    const format = detectImageFormat(item.bytes);
    if (format === 'webp') {
      throw new Error(
        `WebP image "${item.name}" must be converted to PNG or JPEG before core PDF embedding.`
      );
    }
    if (format === 'unknown') {
      throw new Error(
        `Unsupported or unreadable image format for "${item.name}". Please provide JPEG or PNG images.`
      );
    }

    let embedded;
    try {
      if (format === 'jpeg') {
        embedded = await doc.embedJpg(item.bytes);
      } else {
        embedded = await doc.embedPng(item.bytes);
      }
    } catch (embedErr) {
      throw new Error(
        `Failed to decode image data for "${item.name}". The file may be corrupt or invalid.`,
        { cause: embedErr }
      );
    }

    const rot = (((item.rotation || 0) % 360) + 360) % 360;
    const isRotated90or270 = rot === 90 || rot === 270;
    const effWidth = isRotated90or270 ? embedded.height : embedded.width;
    const effHeight = isRotated90or270 ? embedded.width : embedded.height;

    embeddedList.push({
      embedded,
      rot,
      effWidth,
      effHeight,
    });
  }

  // Auto uses a document-wide majority, with a portrait tie-breaker.
  const landscape = orientation === 'auto'
    ? embeddedList.filter(item => item.effWidth > item.effHeight).length > embeddedList.length / 2
    : orientation === 'landscape';
  const paper = pageSize === 'fit' ? null : paperDimensions(pageSize, landscape);

  for (const { start, count } of pages) {
    if (signal?.aborted) throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
    const first = embeddedList[start];
    const width = paper?.width ?? first.effWidth + marginLeft + marginRight;
    const height = paper?.height ?? first.effHeight + marginTop + marginBottom;
    const page = doc.addPage([width, height]);
    if (backgroundColor === 'black') {
      page.drawRectangle({ x: 0, y: 0, width, height, color: rgb(0, 0, 0) });
    }

    const cells = imageCells(width, height, count, baseMargin, addPageNumbers, layout);
    for (const [index, cell] of cells.entries()) {
      const item = embeddedList[start + index];
      if (!item) break;
      const { embedded, rot, effWidth, effHeight } = item;
      const scale = (imageFit === 'cover' ? Math.max : Math.min)(
        cell.width / effWidth, cell.height / effHeight,
      );
      const bw = effWidth * scale;
      const bh = effHeight * scale;
      const bottom = height - cell.y - cell.height;
      if (imageFit === 'cover') {
        page.pushOperators(pushGraphicsState(), rectangle(cell.x, bottom, cell.width, cell.height), clip(), endPath());
      }
      drawFittedImage(page, embedded, rot, cell.x + (cell.width - bw) / 2, bottom + (cell.height - bh) / 2, bw, bh);
      if (imageFit === 'cover') page.pushOperators(popGraphicsState());
    }
  }

  // Draw page numbering if enabled
  if (addPageNumbers) {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const fontSize = 10;
    const textColor =
      backgroundColor === 'black' ? rgb(0.85, 0.85, 0.85) : rgb(0.3, 0.3, 0.3);
    const totalPages = pages.length;

    for (let i = 0; i < totalPages; i++) {
      if (signal?.aborted) {
        throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
      }
      const page = doc.getPage(i);
      const { width: pWidth } = page.getSize();
      const text = `${i + 1} / ${totalPages}`;
      const textWidth = font.widthOfTextAtSize(text, fontSize);
      const textX = (pWidth - textWidth) / 2;
      const textY = Math.max((marginBottom - fontSize) / 2, 8);

      page.drawText(text, {
        x: textX,
        y: textY,
        size: fontSize,
        font,
        color: textColor,
      });
    }
  }

  if (signal?.aborted) {
    throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
  }

  return await doc.save({ useObjectStreams: true });
}

/** Place an image in a PDF rectangle, rotating clockwise about the fitted bounds. */
export function drawFittedImage(
  page: PDFPage,
  embedded: PDFImage | PDFRef,
  rot: number,
  bx: number,
  by: number,
  bw: number,
  bh: number
): void {
  const draw = (options: {
    x: number;
    y: number;
    width: number;
    height: number;
    rotate: ReturnType<typeof degrees>;
  }) => {
    if (embedded instanceof PDFRef) {
      const key = page.node.newXObject('Image', embedded);
      page.pushOperators(...drawImage(key, { ...options, xSkew: degrees(0), ySkew: degrees(0) }));
    } else {
      page.drawImage(embedded, options);
    }
  };
  // Native PDF rotation placement
  if (rot === 0) {
    draw({
      x: bx,
      y: by,
      width: bw,
      height: bh,
      rotate: degrees(0),
    });
  } else if (rot === 90) {
    draw({
      x: bx,
      y: by + bh,
      width: bh,
      height: bw,
      rotate: degrees(270),
    });
  } else if (rot === 180) {
    draw({
      x: bx + bw,
      y: by + bh,
      width: bw,
      height: bh,
      rotate: degrees(180),
    });
  } else if (rot === 270) {
    draw({
      x: bx + bw,
      y: by,
      width: bh,
      height: bw,
      rotate: degrees(90),
    });
  }
}
